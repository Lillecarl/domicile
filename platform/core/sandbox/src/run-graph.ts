// Runs a Bun process's entry from its compiled graph, each package in its own
// SES compartment. A preload calls it before Bun loads the entry, and Bun's
// own load of the entry is left empty. See
// docs/architecture/RUNTIME-SANDBOX.md.

import "ses";
import type { Stats } from "node:fs";
import {
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
  realpathSync,
  writeSync,
} from "node:fs";
import { builtinModules, createRequire, isBuiltin } from "node:module";
import { dirname, extname, isAbsolute, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { HARMLESS_BUILTINS } from "./builtin-modules";
import { DATA_EXTENSIONS, parseData } from "./data";
import type { Check, Host, HttpAgents } from "./endowments";
import {
  Endowments,
  GLOBAL_OBJECT_NAMES,
  guarded,
  sealClasses,
  sealConstructors,
  startOnce,
} from "./endowments";
import type { Allows } from "./grants";
import { allowsOf } from "./grants";
import type { CompiledModule, Graph, GraphModule } from "./graph";
import { graphSchema } from "./graph";
import type { Reporter } from "./report";
import { makeReporter } from "./report";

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
    sealConstructors(hostGlobals);
    const agents = captureAgents();
    startOnce(
      (
        nativeRequire("child_process") as {
          ChildProcess: { prototype: object };
        }
      ).ChildProcess,
    );
    sealBuiltinClasses();
    // biome-ignore lint/style/noProcessEnv: read once, before any package runs, so a PATH one sets can't swap the programs another starts
    const hostPath = process.env.PATH;
    const report = makeReporter(
      // biome-ignore lint/style/noProcessEnv: read once, before lockdown, for tests and CI
      // biome-ignore lint/suspicious/noUndeclaredEnvVars: no task's input: tests and CI set it to collect reports
      process.env.DOMICILE_SANDBOX_REPORT,
      writesAll(ownStderr()),
    );
    showSourceAsWritten();
    keepPoolSizeAssignable();
    // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
    lockdown(LOCKDOWN_OPTIONS);
    new Sandbox(
      graph,
      root,
      {
        agents,
        // biome-ignore lint/style/noProcessEnv: the real environment, which the endowments check each compartment's uses of
        env: process.env,
        globals: hostGlobals,
        path: hostPath,
      },
      entryFile,
      report,
    )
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

/**
 * Stderr as the sandbox's own descriptor, opened before any package runs:
 * a package that closes descriptor 2 (or opens another file on it) can't
 * take the reports with it. A new open of a pipe or terminal blocks, so a
 * full pipe waits rather than failing. Descriptor 2 itself where `/proc` can't
 * open it (a socket, or no `/proc`).
 */
const ownStderr = (): number => {
  try {
    return openSync("/proc/self/fd/2", "a");
  } catch {
    return 2;
  }
};

/** How long a report waits for a full stderr before it goes to the file only. */
const STDERR_PATIENCE_MS = 1000;

/**
 * Writes all of `text` to `fd`, waiting out a full pipe for a while, and only
 * while `fd` is still the file it was: a package that closes it and opens
 * another file gets nothing written there. What it calls is taken when it
 * is made, before any package runs.
 */
const writesAll = (fd: number) => {
  // A millisecond's wait, which no package can replace (Atomics is frozen).
  const cell = new Int32Array(new SharedArrayBuffer(4));
  const sleep = () => Atomics.wait(cell, 0, 0, 1);
  const identity = (stats: Stats) => `${stats.dev}:${stats.ino}`;
  const was = identity(fstatSync(fd));
  const encoder = new TextEncoder();
  const { encode } = encoder;
  const now = Date.now;
  return (text: string): void => {
    if (identity(fstatSync(fd)) !== was) {
      throw new Error("sandbox: stderr is another file now");
    }
    const bytes = Reflect.apply(encode, encoder, [text]) as Uint8Array;
    const until = now() + STDERR_PATIENCE_MS;
    let written = 0;
    while (written < bytes.length) {
      try {
        written += writeSync(fd, bytes, written);
      } catch (error) {
        if ((error as { code?: unknown }).code !== "EAGAIN" || now() > until) {
          throw error;
        }
        sleep();
      }
    }
  };
};

/** The globals Bun adds to the language's, which a compartment starts without. */
const captureHostGlobals = (): Record<string, unknown> => {
  const own = new Set([
    // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
    ...Object.getOwnPropertyNames(new Compartment().globalThis),
    ...SES_GLOBALS,
    ...SANDBOX_GLOBALS,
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

/**
 * Keeps `Buffer.poolSize` assignable once lockdown freezes `Buffer`, which SES
 * hardens as a host intrinsic: VSCodium's main sets it. Bun allocates without
 * a pool; its one reader, a streams helper, uses it only as a copy threshold.
 * Kept as a number, so the gate can tell the getter returns data.
 * Runs before lockdown.
 */
const keepPoolSizeAssignable = () => {
  let poolSize = Number(Buffer.poolSize);
  Object.defineProperty(Buffer, "poolSize", {
    configurable: true,
    enumerable: true,
    get: () => +poolSize,
    set: (value: unknown) => {
      poolSize = Number(value);
    },
  });
};

/** What `@endo/module-source` starts the names it adds to a module with. */
const HIDDEN = "$h\u034f_";

/** What `ses` adds to the global object for the code that starts compartments. */
const SES_GLOBALS = ["assert", "harden", "lockdown", "repairIntrinsics"];

/**
 * What the sandbox's own modules add to the global object: zod's config,
 * which the graph's schema made. A compartment's zod makes its own.
 */
const SANDBOX_GLOBALS = ["__zod_globalConfig"];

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

/**
 * Node's require, for what a compartment loads natively and the built-in
 * modules sealed before any package runs.
 */
const nativeRequire = createRequire(import.meta.url);

/**
 * `http`'s and `https`'s agents, before any package runs and before their
 * classes are sealed.
 */
const captureAgents = (): Record<string, HttpAgents> =>
  Object.fromEntries(
    ["http", "https"].map((name) => [
      `${name}:`,
      {
        Agent: (nativeRequire(name) as HttpAgents).Agent,
        globalAgent: (nativeRequire(name) as HttpAgents).globalAgent,
      },
    ]),
  );

/**
 * Seals the classes of each built-in module a policy names (`vm.Script`,
 * `child_process.ChildProcess`, `net.Socket`), before any package runs, so an
 * instance or a prototype can't lead back to one unchecked.
 */
const sealBuiltinClasses = () => {
  const harmless = new Set(HARMLESS_BUILTINS);
  for (const name of builtinModules) {
    // The `_` ones (`_tls_wrap`) are deprecated, and export the classes of
    // the modules they belong to (`tls`), sealed there.
    if (!(harmless.has(name.replace(/^node:/u, "")) || name.startsWith("_"))) {
      let exported: unknown;
      try {
        exported = nativeRequire(name);
      } catch {
        // One this Bun can't load, which no package can either.
        continue;
      }
      if (isObjectLike(exported)) {
        sealClasses(Object.values(exported));
      }
    }
  }
};

/** `Bun.resolveSync`, as it was before any package ran and could replace it. */
const resolveSync = Bun.resolveSync;

/** A module's place in the sandbox: its file, or a built-in's name. */
type Specifier = string;

/** A compartment, with its checks of what its code uses. */
type Place = {
  readonly allows: Allows;
  readonly check: Check;
  readonly compartment: Compartment;
  readonly endowments: Endowments;
};

/**
 * The compartments of one graph: one per dependency, and one per file of the
 * tree's own packages, whose policies grant each file its own uses.
 */
class Sandbox {
  /** The file the process runs, the one module whose `import.meta.main` is true. */
  readonly #entryFile: Specifier;
  readonly #places = new Map<string, Place>();
  readonly #placeOfCompartment = new WeakMap<Compartment, Place>();
  readonly #report: Reporter;
  /** Each CommonJS module's `module`, whose `exports` a `require` reads when it runs. */
  readonly #commonJsModules = new Map<Specifier, { exports: unknown }>();
  readonly #requiredModules = new Map<Specifier, object>();
  readonly #graph: Graph;
  readonly #host: Omit<Host, "builtin">;
  readonly #nativeRequire = nativeRequire;
  readonly #root: string;

  constructor(
    graph: Graph,
    root: string,
    host: Omit<Host, "builtin">,
    entryFile: Specifier,
    report: Reporter,
  ) {
    this.#host = host;
    this.#entryFile = entryFile;
    this.#report = report;
    this.#graph = graph;
    this.#root = root;
  }

  importEntry(entryFile: string) {
    return this.#compartmentOf(entryFile).import(entryFile);
  }

  #moduleOf(file: Specifier): GraphModule | undefined {
    return isAbsolute(file)
      ? this.#graph.modules[relative(this.#root, file)]
      : undefined;
  }

  /** The compartment of the graph's module `file`. */
  #compartmentOf(file: Specifier): Compartment {
    const graphModule = this.#moduleOf(file);
    if (graphModule === undefined) {
      throw new Error("sandbox: a module outside the graph has no compartment");
    } else {
      const graphPackage = this.#graph.packages[graphModule.package];
      if (graphPackage === undefined) {
        throw new Error(`sandbox: ${file} has no package in the graph`);
      }
      // A dependency's files share one compartment, named as its policy
      // grants are; each file of the tree's own has its own.
      const key = graphPackage.dependency
        ? graphModule.package
        : relative(this.#root, file);
      const place =
        this.#places.get(key) ??
        this.#makePlace(
          key,
          graphPackage.dependency ? graphPackage.name : key,
          allowsOf(
            graphPackage,
            relative(join(this.#root, graphModule.package), file),
          ),
        );
      return place.compartment;
    }
  }

  /** A compartment, by `key`, for code `who` names in a report. */
  #makePlace(key: string, who: string, allows: Allows): Place {
    const report = this.#report;
    const check: Check = (use) => {
      if (!allows(use)) {
        report({ ...use, who });
      }
    };
    const endowments = new Endowments(check, allows, {
      builtin: (name) => this.#native(compartment, name),
      ...this.#host,
    });
    // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
    const compartment: Compartment = new Compartment({
      __options__: true,
      globals: {
        ...endowments.globals(),
        // The start compartment's, which tell the time and draw random
        // numbers; a new compartment's throw.
        Date: globalThis.Date,
        Math: globalThis.Math,
      },
      importHook: async (specifier: Specifier) => {
        if (this.#moduleOf(specifier) === undefined && isAbsolute(specifier)) {
          // Bun's own `import`, for a module the graph doesn't hold, such as
          // one with top-level await: it runs outside every compartment.
          check({ kind: "eval", name: specifier });
          return { source: esModuleSource(await import(specifier)) };
        } else {
          return this.#descriptorFor(compartment, specifier);
        }
      },
      importNowHook: (specifier: Specifier) =>
        this.#descriptorFor(compartment, specifier),
      name: key,
      resolveHook: (specifier: string, referrer: Specifier) =>
        this.#resolve(specifier, referrer),
    });
    ownGlobalObject(compartment);
    checkEvaluators(compartment, check);
    const place = { allows, check, compartment, endowments };
    this.#places.set(key, place);
    this.#placeOfCompartment.set(compartment, place);
    return place;
  }

  #placeOf(compartment: Compartment): Place {
    const place = this.#placeOfCompartment.get(compartment);
    if (place === undefined) {
      throw new Error("sandbox: a compartment the sandbox didn't make");
    } else {
      return place;
    }
  }

  /**
   * What a module the graph doesn't hold is to `compartment`: a built-in, as
   * its endowments make it, or a file Bun loads outside every compartment,
   * such as an Electron app's main, which runs code no review read.
   */
  #native(compartment: Compartment, specifier: Specifier): unknown {
    const { check, endowments } = this.#placeOf(compartment);
    const extension = extname(specifier);
    if (isAbsolute(specifier) && DATA_EXTENSIONS.has(extension)) {
      // Data, as Bun reads it, such as a native binding's package.json.
      return parseData(extension, readFileSync(specifier, "utf8"));
    } else if (isAbsolute(specifier) || !isBuiltin(specifier)) {
      // A file outside the graph, or code a specifier holds (`data:`,
      // `blob:`): Bun runs it outside every compartment.
      check({ kind: "eval", name: specifier });
      return this.#nativeRequire(specifier);
    } else {
      return endowments.builtin(
        specifier,
        this.#nativeRequire(specifier),
        // A directory, by its trailing slash, resolves from inside it.
        (from) =>
          this.#requireFor(
            compartment,
            from.endsWith("/") ? join(from, "index.js") : from,
          ),
      );
    }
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
      return resolveSync(specifier, dirname(referrer));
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
      return { source: namespaceSource(this.#native(compartment, specifier)) };
    } else {
      const owner = this.#compartmentOf(specifier);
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
        // Native code, which no compartment holds.
        this.#placeOf(compartment).check({ kind: "eval", name: file });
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
      if (graphModule === undefined) {
        return this.#native(compartment, resolved);
      } else if (graphModule.compiled.kind === "addon") {
        this.#placeOf(compartment).check({ kind: "eval", name: resolved });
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

/**
 * Names the compartment's own global object wherever the host's names its
 * own (`global`, `self`), so none reaches the host's.
 */
const ownGlobalObject = (compartment: Compartment) => {
  const own = compartment.globalThis;
  for (const name of GLOBAL_OBJECT_NAMES) {
    if (name !== "globalThis") {
      Object.defineProperty(own, name, {
        configurable: true,
        value: own,
        writable: true,
      });
    }
  }
};

/**
 * Checks each use of `compartment`'s own evaluators, which run a string as
 * code in it: `eval`, `Function` and `Compartment`. A function's
 * `constructor` is the shared `Function`, which lockdown makes throw.
 */
const checkEvaluators = (compartment: Compartment, check: Check) => {
  const own = compartment.globalThis as Record<string, unknown>;
  for (const name of ["Compartment", "Function", "eval"] as const) {
    Object.defineProperty(own, name, {
      configurable: true,
      value: guarded(own[name], check, { kind: "eval", name }),
      writable: true,
    });
  }
};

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
