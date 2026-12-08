// Runs a Bun process's entry from its compiled graph, each package in its own
// SES compartment. A preload calls it before Bun loads the entry, and Bun's
// own load of the entry is left empty. See
// docs/architecture/RUNTIME-SANDBOX.md.

import "ses";

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, relative } from "node:path";
import { pathToFileURL } from "node:url";

import type { CompiledModule, Graph, GraphModule } from "./graph";
import { graphSchema } from "./graph";

/**
 * Runs `entry` sandboxed if the graph at `graphPath`, compiled under `tree`,
 * holds it, and leaves Bun to load it as it is otherwise: processes the
 * sandbox doesn't cover, such as an Electron app's own Bun children or
 * `bun -e`, inherit the preload.
 */
export const runSandboxed = (
  graphPath: string,
  tree: string,
  entry: string | undefined,
) => {
  // Bun resolves to real paths, which are under the root's real path.
  const root = realpathSync(tree);
  const graph = graphSchema.parse(JSON.parse(readFileSync(graphPath, "utf8")));
  const entryFile =
    entry !== undefined && existsSync(entry) ? realpathSync(entry) : undefined;
  if (
    entryFile !== undefined &&
    graph.entries.includes(relative(root, entryFile))
  ) {
    leaveToTheSandbox(entryFile);
    const hostGlobals = captureHostGlobals();
    showSourceAsWritten();
    // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
    lockdown(LOCKDOWN_OPTIONS);
    new Sandbox(graph, root, hostGlobals, entryFile)
      .importEntry(entryFile)
      .catch((error: unknown) => {
        // biome-ignore lint/suspicious/noConsole: the process's last words, as Bun's own for an entry that throws
        console.error(error);
        process.exit(1);
      });
  }
};

/**
 * Keeps intrinsics as close to Bun's as SES allows: stacks and the console
 * unchanged, `eval` inside a compartment allowed (it reaches only that
 * compartment's globals), assignments that override a frozen prototype's
 * member allowed, and locale methods (`toLocaleString`, `localeCompare`) and
 * `RegExp.prototype.compile` as they are.
 */
const LOCKDOWN_OPTIONS = {
  consoleTaming: "unsafe",
  errorTaming: "unsafe",
  evalTaming: "unsafe-eval",
  localeTaming: "unsafe",
  overrideTaming: "severe",
  regExpTaming: "unsafe",
  reporting: "none",
  stackFiltering: "verbose",
} as const;

/** The globals Bun adds to the language's, which a compartment starts without. */
const captureHostGlobals = (): Record<string, unknown> => {
  const own = new Set([
    // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
    ...Object.getOwnPropertyNames(new Compartment().globalThis),
    ...SES_GLOBALS,
  ]);
  return Object.fromEntries(
    Object.getOwnPropertyNames(globalThis)
      .filter((name) => !own.has(name))
      .map((name) => [name, Reflect.get(globalThis, name)]),
  );
};

/**
 * Makes a function's source text read as Bun gives it, with `import.meta` and
 * `import(` where a compiled module has SES's stand-ins for them: code such as
 * Vite's copies a function's text into a bundle or a worker, where the
 * stand-ins name nothing. Runs before lockdown freezes `Function.prototype`.
 */
const showSourceAsWritten = () => {
  const original = Function.prototype.toString;
  Object.defineProperty(Function.prototype, "toString", {
    configurable: true,
    // A method, so it has the name and no prototype, as the original.
    value: {
      toString(this: unknown) {
        return Reflect.apply(original, this, [])
          .replaceAll(`${HIDDEN}___meta`, "import.meta")
          .replaceAll(`${HIDDEN}import(`, "import(");
      },
    }.toString,
    writable: true,
  });
};

/** What `@endo/module-source` starts the names it adds to a module with. */
const HIDDEN = "$h\u034f_";

/** What `ses` adds to the global object for the code that starts compartments. */
const SES_GLOBALS = ["assert", "harden", "lockdown"];

/** Leaves Bun's own load of the entry empty, since the sandbox runs it. */
const leaveToTheSandbox = (entryFile: string) => {
  const filter = new RegExp(`^${RegExp.escape(entryFile)}$`);
  Bun.plugin({
    name: "domicile-sandbox",
    setup: (build) => {
      build.onLoad({ filter }, () => ({ contents: "", loader: "js" }));
    },
  });
};

/** A module's place in the sandbox: its file, or a built-in's name. */
type Specifier = string;

/** The compartments of one graph, one per package. */
class Sandbox {
  /** The file the process runs, the one module whose `import.meta.main` is true. */
  readonly #entryFile: Specifier;
  readonly #compartments = new Map<string, Compartment>();
  /** Each CommonJS module's `module`, whose `exports` a `require` reads when it runs. */
  readonly #commonJsModules = new Map<Specifier, { exports: unknown }>();
  readonly #requiredModules = new Map<Specifier, object>();
  readonly #graph: Graph;
  readonly #hostGlobals: Record<string, unknown>;
  readonly #nativeRequire = createRequire(import.meta.url);
  readonly #root: string;

  constructor(
    graph: Graph,
    root: string,
    hostGlobals: Record<string, unknown>,
    entryFile: Specifier,
  ) {
    this.#entryFile = entryFile;
    this.#graph = graph;
    this.#hostGlobals = hostGlobals;
    this.#root = root;
  }

  importEntry(entryFile: string) {
    return this.#compartmentOf(this.#moduleOf(entryFile)).import(entryFile);
  }

  #moduleOf(file: Specifier): GraphModule | undefined {
    return isAbsolute(file)
      ? this.#graph.modules[relative(this.#root, file)]
      : undefined;
  }

  #compartmentOf(graphModule: GraphModule | undefined): Compartment {
    if (graphModule === undefined) {
      throw new Error("sandbox: a module outside the graph has no compartment");
    } else {
      const existing = this.#compartments.get(graphModule.package);
      return existing ?? this.#makeCompartment(graphModule.package);
    }
  }

  #makeCompartment(packageDirectory: string): Compartment {
    // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
    const compartment: Compartment = new Compartment({
      __options__: true,
      globals: {
        ...this.#hostGlobals,
        // The start compartment's, which tell the time and draw random
        // numbers; a new compartment's throw.
        Date: globalThis.Date,
        Math: globalThis.Math,
      },
      importHook: async (specifier: Specifier) =>
        this.#moduleOf(specifier) === undefined
          ? // Bun's own `import`, for a module with top-level await.
            { source: esModuleSource(await import(specifier)) }
          : this.#descriptorFor(compartment, specifier),
      importNowHook: (specifier: Specifier) =>
        this.#descriptorFor(compartment, specifier),
      name: packageDirectory,
      resolveHook: (specifier: string, referrer: Specifier) =>
        this.#resolve(specifier, referrer),
    });
    this.#compartments.set(packageDirectory, compartment);
    return compartment;
  }

  /** Where `specifier`, imported by `referrer`, leads: the graph's answer, or Bun's for a specifier built at run time. */
  #resolve(specifier: string, referrer: Specifier): Specifier {
    const graphModule = this.#moduleOf(referrer);
    const resolved = graphModule?.resolved[specifier];
    const builtin = graphModule?.builtins[specifier];
    if (resolved !== undefined) {
      return join(this.#root, resolved);
    } else if (builtin !== undefined) {
      return builtin;
    } else if (graphModule?.missing.includes(specifier) === true) {
      throw notFound(specifier, referrer);
    } else {
      return Bun.resolveSync(specifier, dirname(referrer));
    }
  }

  /** How `compartment` gets the module `specifier`. */
  #descriptorFor(
    compartment: Compartment,
    specifier: Specifier,
  ): ModuleDescriptor {
    const graphModule = this.#moduleOf(specifier);
    if (graphModule === undefined) {
      // A built-in, or a module the graph doesn't hold: one an import built
      // at run time names, such as an Electron app's main. Bun loads it.
      return { source: namespaceSource(this.#nativeRequire(specifier)) };
    } else {
      const owner = this.#compartmentOf(graphModule);
      return owner === compartment
        ? this.#ownDescriptor(compartment, specifier, graphModule.compiled)
        : { compartment: owner, namespace: specifier };
    }
  }

  #ownDescriptor(
    compartment: Compartment,
    file: Specifier,
    compiled: CompiledModule,
  ): ModuleDescriptor {
    switch (compiled.kind) {
      case "esm":
        return {
          importMeta: this.#importMeta(compartment, file),
          source: compiled.record,
          specifier: file,
        };
      case "cjs":
        return { source: this.#commonJsSource(file, compiled) };
      case "json":
        return { source: dataSource(compiled.value) };
      case "addon":
        return { source: namespaceSource(this.#nativeRequire(file)) };
    }
  }

  /** A CommonJS module as SES runs one: its wrapper called in its compartment, then its `module.exports` read for its named exports. */
  #commonJsSource(
    file: Specifier,
    compiled: Extract<CompiledModule, { kind: "cjs" }>,
  ): VirtualModuleSource {
    return {
      execute: (exports: Record<string, unknown>, compartment: Compartment) => {
        const module = { exports: {} as unknown, filename: file, id: file };
        this.#commonJsModules.set(file, module);
        const wrapper = compartment.evaluate(compiled.functor) as (
          this: unknown,
          ...args: unknown[]
        ) => void;
        wrapper.call(
          module.exports,
          this.#requireFor(compartment, file),
          module.exports,
          module,
          file,
          dirname(file),
          // `import()`, which the functor takes when the module calls it.
          (specifier: string) =>
            compartment
              .import(this.#resolve(specifier, file))
              .then(({ namespace }) => namespace),
        );
        assignNamespace(exports, compiled.exports, module.exports);
      },
      exports: [...new Set([...compiled.exports, "default"])],
      imports: compiled.imports.filter(
        (specifier) => !this.#moduleOf(file)?.missing.includes(specifier),
      ),
      reexports: compiled.reexports,
    };
  }

  /**
   * What `require` of an ES module gives, as Bun gives it: its namespace,
   * marked `__esModule` so compiled CommonJS reads its default as `default`.
   */
  #requiredModule(file: Specifier, namespace: object): object {
    const existing = this.#requiredModules.get(file);
    if (existing === undefined) {
      // The namespace itself can't take a member: it is frozen.
      const required = Object.freeze(
        Object.defineProperties(
          Object.create(null) as object,
          Object.fromEntries([
            ...namespaceKeys(file, namespace).map((key) => [
              key,
              {
                enumerable: true,
                get: () => Reflect.get(namespace, key),
              },
            ]),
            ["__esModule", { value: true }],
            [Symbol.toStringTag, { value: "Module" }],
          ]),
        ),
      );
      this.#requiredModules.set(file, required);
      return required;
    } else {
      return existing;
    }
  }

  /** `require` for the module `referrer`, through its compartment. */
  #requireFor(compartment: Compartment, referrer: Specifier) {
    const require = (specifier: string): unknown => {
      const resolved = this.#resolve(specifier, referrer);
      const graphModule = this.#moduleOf(resolved);
      if (graphModule === undefined || graphModule.compiled.kind === "addon") {
        return this.#nativeRequire(resolved);
      } else {
        const namespace = compartment.importNow(resolved) as {
          readonly default?: unknown;
        };
        switch (graphModule.compiled.kind) {
          case "json":
            return namespace.default;
          case "cjs":
            return this.#commonJsModules.get(resolved)?.exports;
          case "esm":
            return this.#requiredModule(resolved, namespace);
        }
      }
    };
    require.resolve = (specifier: string) => this.#resolve(specifier, referrer);
    return require;
  }

  /** What `import.meta` holds in a module, as Bun gives it. */
  #importMeta(compartment: Compartment, file: Specifier) {
    return {
      dir: dirname(file),
      dirname: dirname(file),
      file: file.slice(dirname(file).length + 1),
      filename: file,
      main: file === this.#entryFile,
      path: file,
      require: this.#requireFor(compartment, file),
      resolve: (specifier: string) => {
        const resolved = this.#resolve(specifier, file);
        // A built-in resolves to its own name.
        return isAbsolute(resolved) ? pathToFileURL(resolved).href : resolved;
      },
      resolveSync: (specifier: string) => this.#resolve(specifier, file),
      url: pathToFileURL(file).href,
    };
  }
}

/** A module SES links: one it compiles, or one already made elsewhere. */
type ModuleDescriptor =
  | {
      readonly importMeta?: object;
      readonly source: object;
      readonly specifier?: Specifier;
    }
  | { readonly compartment: Compartment; readonly namespace: Specifier };

/** A module SES runs by calling `execute`, as it does a module Bun made. */
type VirtualModuleSource = {
  readonly execute: (
    exports: Record<string, unknown>,
    compartment: Compartment,
  ) => void;
  readonly exports: readonly string[];
  readonly imports: readonly string[];
  readonly reexports: readonly string[];
};

/** A source whose exports are `namespace`'s members, and its default `namespace` itself unless it has its own. */
const namespaceSource = (namespace: unknown): VirtualModuleSource => {
  const names = exportableNames(namespace);
  return {
    execute: (exports) => {
      assignNamespace(exports, names, namespace);
    },
    exports: [...names, "default"],
    imports: [],
    reexports: [],
  };
};

const isObjectLike = (value: unknown): value is Record<string, unknown> =>
  (typeof value === "object" && value !== null) || typeof value === "function";

/** The names `namespace`, the ES module `file`'s, exports: it must have started. */
const namespaceKeys = (file: Specifier, namespace: object): string[] => {
  try {
    return Object.keys(namespace);
  } catch (error) {
    throw new Error(
      `require of ${file}, an ES module that hasn't run yet (an import cycle): import it instead`,
      { cause: error },
    );
  }
};

/** A data file's source: its value as the default export, and its members by name. */
const dataSource = (value: unknown): VirtualModuleSource => {
  const names = exportableNames(value);
  return {
    execute: (exports) => {
      const members = isObjectLike(value) ? value : {};
      for (const name of names) {
        exports[name] = members[name];
      }
      exports.default = value;
    },
    exports: [...names, "default"],
    imports: [],
    reexports: [],
  };
};

/** A source whose exports are those of the ES module namespace `namespace`. */
const esModuleSource = (
  namespace: Record<string, unknown>,
): VirtualModuleSource => {
  const names = exportableNames(namespace);
  return {
    execute: (exports) => {
      for (const name of names) {
        exports[name] = namespace[name];
      }
      exports.default = namespace.default;
    },
    exports: [...names, "default"],
    imports: [],
    reexports: [],
  };
};

/** Each member of `value` an `import { … }` can name. */
const exportableNames = (value: unknown): string[] =>
  isObjectLike(value)
    ? Object.getOwnPropertyNames(value).filter(
        (name) => name !== "default" && IDENTIFIER.test(name),
      )
    : [];

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/**
 * Sets a module's exports from `value`: each of `names`, and `default` as
 * Bun gives it (`value.default` for a module compiled from ES module syntax,
 * else `value`).
 */
const assignNamespace = (
  exports: Record<string, unknown>,
  names: readonly string[],
  value: unknown,
) => {
  const members = isObjectLike(value) ? value : {};
  for (const name of names) {
    if (name !== "default") {
      exports[name] = members[name];
    }
  }
  exports.default =
    members.__esModule === true && "default" in members
      ? members.default
      : value;
};

const notFound = (specifier: string, referrer: Specifier) =>
  Object.assign(
    new Error(`Cannot find module '${specifier}' from '${referrer}'`),
    { code: "MODULE_NOT_FOUND" },
  );
