// Compiles every module a Bun process's entries reach, as Bun resolves them,
// into one graph for the loader.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { z } from "zod";
import type { PackageType } from "./compile-module.ts";
import { compileModule, WHOLE_NAMESPACE } from "./compile-module.ts";

import type { Graph, GraphModule, GraphPackage } from "./graph.ts";
import { graphFileOf } from "./graph.ts";
import { dependencyGrantsSchema, grantsSchema } from "./graph-schema.ts";
import { exportNames, modulesRun } from "./shake.ts";

/**
 * Writes the graph of each of `entries`, paths relative to `tree`, to its own
 * file in `graphs`.
 */
export const writeGraphs = (
  tree: string,
  entries: readonly string[],
  graphs: string,
) => {
  // Made even with no entries: the loader refuses to run without it.
  mkdirSync(graphs, { recursive: true });
  // Entries share most modules: compile each once.
  const compiled = new Map<string, GraphModule>();
  for (const entry of entries) {
    const file = graphFileOf(graphs, entry);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(compileGraph(tree, [entry], compiled)));
  }
};

/**
 * The graph of `entries`, paths relative to `tree`. Throws for a module
 * outside `tree`, which the graph couldn't carry. `compiled` keeps each
 * module compiled, for another call on the same tree.
 */
export const compileGraph = (
  tree: string,
  entries: readonly string[],
  compiled = new Map<string, GraphModule>(),
): Graph => {
  // Bun resolves to real paths, which are under the root's real path.
  const root = realpathSync(tree);
  const modules = new Map<string, GraphModule>();
  const pending = [...entries];
  for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
    if (!modules.has(path)) {
      const graphModule = compiled.get(path) ?? compileGraphModule(root, path);
      compiled.set(path, graphModule);
      modules.set(path, graphModule);
      pending.push(...Object.values(graphModule.resolved));
    }
  }
  const shaken = shake(root, entries, modules);
  return {
    entries: [...entries],
    modules: Object.fromEntries(
      [...shaken].map(([path, graphModule]) => [
        path,
        withImportedNames(graphModule, path, shaken),
      ]),
    ),
    packages: packagesOf(
      root,
      [...new Set([...shaken.values()].map(({ package: p }) => p))],
      grantorsOf(entries, shaken),
    ),
  };
};

/**
 * `modules` tree-shaken: each module a process won't run stands in, its
 * exports throwing when used, when its importers link it or its names are
 * known; otherwise it stays as it is. What tree-shaking read is left out.
 */
const shake = (
  root: string,
  entries: readonly string[],
  modules: ReadonlyMap<string, GraphModule>,
): Map<string, GraphModule> => {
  const sideEffects = new Map<string, boolean>();
  const sideEffectFree = (path: string) => {
    const directory = modules.get(path)?.package;
    if (directory === undefined) {
      return false;
    }
    if (!sideEffects.has(directory)) {
      const manifest = JSON.parse(
        readFileSync(join(root, directory, "package.json"), "utf8"),
      ) as { readonly sideEffects?: unknown };
      // Only a plain `false`: a list of files with side effects runs them all.
      sideEffects.set(directory, manifest.sideEffects !== false);
    }
    return sideEffects.get(directory) === false;
  };
  const run = modulesRun(entries, modules, sideEffectFree);
  const exportsOf = exportNames(modules);
  return new Map(
    [...modules].map(([path, graphModule]): [string, GraphModule] => {
      const { compiled } = graphModule;
      const names = run.has(path) ? undefined : exportsOf(path);
      if (names !== undefined) {
        return [
          path,
          {
            builtins: {},
            compiled: { exports: [...names].sort(), kind: "dropped" },
            missing: [],
            package: graphModule.package,
            resolved: {},
          },
        ];
      } else if (compiled.kind === "esm") {
        const { uses: _, ...kept } = compiled;
        return [path, { ...graphModule, compiled: kept }];
      } else {
        return [path, graphModule];
      }
    }),
  );
};

/** Whether the package at `directory` is a dependency: under a `node_modules`. */
const isDependency = (directory: string) =>
  directory.split("/").includes("node_modules");

/**
 * The tree's own packages `entries` reach through the tree's own modules
 * alone: the ones whose `dependencies` grants count. A package a dependency
 * alone imports (even by an `import()` that never runs) grants nothing, so a
 * dependency can't pull in a package that grants it more.
 */
const grantorsOf = (
  entries: readonly string[],
  modules: ReadonlyMap<string, GraphModule>,
): ReadonlySet<string> => {
  const grantors = new Set<string>();
  const seen = new Set<string>();
  const pending = [...entries];
  for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
    const graphModule = modules.get(path);
    if (
      !seen.has(path) &&
      graphModule !== undefined &&
      !isDependency(graphModule.package)
    ) {
      seen.add(path);
      grantors.add(graphModule.package);
      pending.push(...Object.values(graphModule.resolved));
    }
  }
  return grantors;
};

/**
 * Each of `directories`' packages. One of the tree's own has its policy's
 * grants. A dependency, anywhere under a `node_modules` folder, has what
 * `grantors`, tree packages among them, grant it by its name
 * (`dependencyName`), in their policies' `dependencies`, and nothing it says
 * itself, so it can't grant itself what no review read.
 */
const packagesOf = (
  root: string,
  directories: readonly string[],
  grantors: ReadonlySet<string>,
): Record<string, GraphPackage> => {
  const policies = directories
    .filter((directory) => !isDependency(directory))
    .map((directory) => {
      const manifest = JSON.parse(
        readFileSync(join(root, directory, "package.json"), "utf8"),
      ) as { readonly policy?: unknown };
      return [directory, manifest.policy ?? {}] as const;
    });
  const dependencyGrants = policies.flatMap(([directory, policy]) =>
    grantors.has(directory)
      ? Object.entries(DEPENDENCIES.parse(policy).dependencies ?? {})
      : [],
  );
  const grantsOf = (name: string) => {
    const grants = dependencyGrants.flatMap(([granted, grants]) =>
      granted === name ? [grants] : [],
    );
    const names = (key: "env" | "programs") =>
      [
        ...new Set(grants.flatMap((each) => Object.keys(each[key] ?? {}))),
      ].sort();
    return {
      env: names("env"),
      eval: grants.some((each) => each.eval !== undefined),
      network: grants.some((each) => each.network !== undefined),
      programs: names("programs"),
    };
  };
  return Object.fromEntries(
    [
      ...policies.map(([directory, policy]): [string, GraphPackage] => [
        directory,
        { dependency: false, grants: grantsSchema.parse(policy) },
      ]),
      ...directories
        .filter(isDependency)
        .map((directory): [string, GraphPackage] => {
          const name = dependencyName(directory);
          return [
            directory,
            name === undefined
              ? { dependency: true, grants: NO_GRANTS, name: directory }
              : { dependency: true, grants: grantsOf(name), name },
          ];
        }),
    ].sort(([a], [b]) => (a < b ? -1 : 1)),
  );
};

/** A dependency's grants when it has none. */
const NO_GRANTS = { env: [], eval: false, network: false, programs: [] };

/** What a policy grants its dependencies, by name. */
const DEPENDENCIES = z.object({
  dependencies: z.record(z.string(), dependencyGrantsSchema).optional(),
});

/**
 * The name of the dependency at `directory`, from where Bun's install put it:
 * `node_modules/.bun/<name>@<version>/node_modules/<name>`, the store folder
 * Bun names a registry package (a version, and a hash of its peers), then
 * any folder of it. A tarball's, a git or a file dependency's store folder
 * takes its name from the package's own `package.json`, so it has none. `undefined` for any
 * other place, such as a package a dependency carries in a `node_modules` of
 * its own, or one an npm alias installed under another package's name, so
 * neither can take that package's grants.
 */
export const dependencyName = (directory: string): string | undefined => {
  const [, above = "", store = "", name = "", below = ""] =
    /^(.*?)node_modules\/\.bun\/([^/]+)\/node_modules\/(@[^/]+\/[^/]+|[^@/][^/]*)(\/.*)?$/u.exec(
      directory,
    ) ?? [];
  const nested = (path: string) => `/${path}/`.includes("/node_modules/");
  return name !== "" &&
    !nested(above) &&
    !nested(below) &&
    store.startsWith(`${name.replace("/", "+")}@`) &&
    REGISTRY_VERSION.test(store.slice(name.length + 1))
    ? name
    : undefined;
};

/** A registry package's version in Bun's store, and the hash of its peers. */
const REGISTRY_VERSION =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9a-f]{16})?$/u;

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
    case "dropped":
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
