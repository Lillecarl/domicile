// Compiles every module a Bun process's entries reach, as Bun resolves them,
// into one graph for the loader.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import type { PackageType } from "./compile-module";
import { compileModule, WHOLE_NAMESPACE } from "./compile-module";
import type { Graph, GraphModule } from "./graph";

/**
 * The graph of `entries`, paths relative to `tree`. Throws for a module
 * outside `tree`, which the graph couldn't carry.
 */
export const compileGraph = (
  tree: string,
  entries: readonly string[],
): Graph => {
  // Bun resolves to real paths, which are under the root's real path.
  const root = realpathSync(tree);
  const modules = new Map<string, GraphModule>();
  const pending = [...entries];
  for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
    if (!modules.has(path)) {
      const graphModule = compileGraphModule(root, path);
      modules.set(path, graphModule);
      pending.push(...Object.values(graphModule.resolved));
    }
  }
  return {
    entries: [...entries],
    modules: Object.fromEntries(
      [...modules].map(([path, graphModule]) => [
        path,
        withImportedNames(graphModule, path, modules),
      ]),
    ),
  };
};

const compileGraphModule = (root: string, path: string): GraphModule => {
  const file = join(root, path);
  const packageDirectory = packageOf(root, file);
  const compiled = compileModule(
    file,
    readFileSync(file, "utf8"),
    packageTypeOf(join(root, packageDirectory)),
  );
  const specifiers = importsOf(compiled);
  const resolutions = specifiers.map((specifier) => ({
    resolution: resolve(specifier, dirname(file)),
    specifier,
  }));
  return {
    builtins: Object.fromEntries(
      resolutions.flatMap(({ resolution, specifier }) =>
        resolution.kind === "builtin" ? [[specifier, resolution.name]] : [],
      ),
    ),
    compiled,
    missing: resolutions.flatMap(({ resolution, specifier }) =>
      resolution.kind === "missing" ? [specifier] : [],
    ),
    package: packageDirectory,
    resolved: Object.fromEntries(
      resolutions.flatMap(({ resolution, specifier }) =>
        resolution.kind === "file"
          ? [[specifier, inside(root, resolution.path, path)]]
          : [],
      ),
    ),
  };
};

/** What a specifier resolves to, as Bun resolves it. */
type Resolution =
  | { readonly kind: "builtin"; readonly name: string }
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "missing" };

const resolve = (specifier: string, directory: string): Resolution => {
  try {
    const resolved = Bun.resolveSync(specifier, directory);
    return isAbsolute(resolved)
      ? { kind: "file", path: resolved }
      : { kind: "builtin", name: resolved };
  } catch (error) {
    // Bun fails an import it can't resolve only when the module runs it, as
    // an optional `require` in a `try` expects.
    if (isResolveError(error)) {
      return { kind: "missing" };
    } else {
      throw error;
    }
  }
};

const isResolveError = (error: unknown) =>
  error instanceof Error && error.name === "ResolveMessage";

/** `file`'s path relative to `root`, which it must be under. */
const inside = (root: string, file: string, importer: string) => {
  const path = relative(root, file);
  if (path.startsWith("..") || isAbsolute(path)) {
    throw new Error(`${importer} imports ${file}, which is outside ${root}`);
  } else {
    return path;
  }
};

/** The directory, relative to `root`, of the nearest `package.json` above `file`. */
const packageOf = (root: string, file: string): string => {
  const directory = dirname(file);
  if (existsSync(join(directory, "package.json"))) {
    return relative(root, directory);
  } else if (directory === root || directory === dirname(directory)) {
    throw new Error(`${file} is in no package under ${root}`);
  } else {
    return packageOf(root, directory);
  }
};

const packageTypeOf = (directory: string): PackageType => {
  const manifest = JSON.parse(
    readFileSync(join(directory, "package.json"), "utf8"),
  ) as { readonly type?: unknown };
  return manifest.type === "module" ? "module" : "commonjs";
};

/** Every specifier a compiled module imports, statically or by a written-out `import()`. */
const importsOf = (compiled: GraphModule["compiled"]): string[] => {
  switch (compiled.kind) {
    case "esm":
      return [...new Set([...compiled.record.imports, ...compiled.dynamic])];
    case "cjs":
      return [...new Set([...compiled.imports, ...compiled.dynamic])];
    case "json":
    case "addon":
      return [];
  }
};

/**
 * `graphModule`, a CommonJS module, exporting every name an ES module imports
 * from it: Bun reads them off `module.exports` as the importer runs, and a
 * compartment links them before either runs.
 */
const withImportedNames = (
  graphModule: GraphModule,
  path: string,
  modules: ReadonlyMap<string, GraphModule>,
): GraphModule => {
  const { compiled: own } = graphModule;
  if (own.kind === "cjs") {
    const imported = [...modules.values()].flatMap(({ compiled, resolved }) =>
      compiled.kind === "esm"
        ? Object.entries(resolved).flatMap(([specifier, target]) =>
            target === path ? (compiled.named[specifier] ?? []) : [],
          )
        : [],
    );
    if (imported.includes(WHOLE_NAMESPACE)) {
      throw new Error(
        `${path}: a module uses this CommonJS module's namespace whole (not as ns.name), whose names the sandbox can't list ahead: import its default instead`,
      );
    }
    return {
      ...graphModule,
      compiled: {
        ...own,
        exports: [...new Set([...own.exports, ...imported])],
      },
    };
  } else {
    return graphModule;
  }
};
