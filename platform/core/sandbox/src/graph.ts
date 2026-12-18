// The compiled module graph of a Bun process's entries: what the build step
// writes and the loader runs. Paths are relative to the graph's root, so the
// graph moves with the tree it was compiled from.
//
// The loader checks a graph by hand, not with the build step's zod schemas
// (graph-schema.ts): zod is about 4 MiB of every sandboxed process's memory.
// graph-schema.test.ts holds the two to the same graphs.

import { join } from "node:path";

import type { Graph } from "./graph-schema.ts";

export type {
  CompiledModule,
  DependencyGrants,
  Grants,
  Graph,
  GraphModule,
  GraphPackage,
} from "./graph-schema.ts";

/** The error for a graph whose `path` is not `what`. */
const malformed = (path: string, what: string): never => {
  throw new Error(`the sandbox's graph is malformed: ${path} is not ${what}`);
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const object = (value: unknown, path: string): Record<string, unknown> =>
  isObject(value) ? value : malformed(path, "an object");

const string = (value: unknown, path: string): void => {
  if (typeof value !== "string") {
    malformed(path, "a string");
  }
};

const strings = (value: unknown, path: string): void => {
  if (
    !(Array.isArray(value) && value.every((each) => typeof each === "string"))
  ) {
    malformed(path, "a list of strings");
  }
};

const boolean = (value: unknown, path: string): void => {
  if (typeof value !== "boolean") {
    malformed(path, "a boolean");
  }
};

/** Checks each member of the object `value` with `check`. */
const each = (
  value: unknown,
  path: string,
  check: (member: unknown, path: string) => void,
): void => {
  for (const [name, member] of Object.entries(object(value, path))) {
    check(member, `${path}.${name}`);
  }
};

/** `check`s `value` unless it is missing. */
const optional =
  (check: (value: unknown, path: string) => void) =>
  (value: unknown, path: string): void => {
    if (value !== undefined) {
      check(value, path);
    }
  };

const stringRecord = (value: unknown, path: string): void => {
  each(value, path, string);
};

/** How many uses of an entry each file of the package has. */
const files = (value: unknown, path: string): void => {
  each(value, path, (count, at) => {
    if (typeof count !== "number" || !Number.isFinite(count)) {
      malformed(at, "a number");
    }
  });
};

/** One entry of a policy list: each file using it. */
const entry = (value: unknown, path: string): void => {
  files(object(value, path).files, `${path}.files`);
};

const entries = optional((value, path) => {
  each(value, path, entry);
});

const compiledModule = (value: unknown, path: string): void => {
  const compiled = object(value, path);
  switch (compiled.kind) {
    case "esm": {
      strings(compiled.dynamic, `${path}.dynamic`);
      each(compiled.named, `${path}.named`, strings);
      const record = object(compiled.record, `${path}.record`);
      string(
        record.__syncModuleProgram__,
        `${path}.record.__syncModuleProgram__`,
      );
      strings(record.imports, `${path}.record.imports`);
      return;
    }
    case "cjs":
      strings(compiled.dynamic, `${path}.dynamic`);
      strings(compiled.exports, `${path}.exports`);
      string(compiled.functor, `${path}.functor`);
      strings(compiled.imports, `${path}.imports`);
      strings(compiled.reexports, `${path}.reexports`);
      return;
    case "json":
      // Any value, but there.
      if (!Object.hasOwn(compiled, "value")) {
        malformed(`${path}.value`, "there");
      }
      return;
    case "addon":
      return;
    case "dropped":
      strings(compiled.exports, `${path}.exports`);
      return;
    default:
      malformed(`${path}.kind`, "esm, cjs, json, addon or dropped");
  }
};

const graphModule = (value: unknown, path: string): void => {
  const module = object(value, path);
  stringRecord(module.builtins, `${path}.builtins`);
  compiledModule(module.compiled, `${path}.compiled`);
  strings(module.missing, `${path}.missing`);
  string(module.package, `${path}.package`);
  stringRecord(module.resolved, `${path}.resolved`);
};

const grants = (value: unknown, path: string): void => {
  const granted = object(value, path);
  optional((endpoints, at) => {
    each(endpoints, at, (endpoint, where) => {
      const { files: used, kind } = object(endpoint, where);
      optional(files)(used, `${where}.files`);
      string(kind, `${where}.kind`);
    });
  })(granted.endpoints, `${path}.endpoints`);
  entries(granted.env, `${path}.env`);
  entries(granted.eval, `${path}.eval`);
  entries(granted.exposesHost, `${path}.exposesHost`);
  entries(granted.loadsCode, `${path}.loadsCode`);
  entries(granted.native, `${path}.native`);
  optional(entry)(granted.network, `${path}.network`);
  entries(granted.patchesShared, `${path}.patchesShared`);
  entries(granted.programs, `${path}.programs`);
  entries(granted.reflection, `${path}.reflection`);
};

const graphPackage = (value: unknown, path: string): void => {
  const graphed = object(value, path);
  if (graphed.dependency === false) {
    grants(graphed.grants, `${path}.grants`);
  } else if (graphed.dependency === true) {
    const granted = object(graphed.grants, `${path}.grants`);
    strings(granted.env, `${path}.grants.env`);
    boolean(granted.eval, `${path}.grants.eval`);
    boolean(granted.network, `${path}.grants.network`);
    strings(granted.programs, `${path}.grants.programs`);
    string(graphed.name, `${path}.name`);
  } else {
    malformed(`${path}.dependency`, "a boolean");
  }
};

/**
 * Checks a compiled module graph, as the build step's schema would, and
 * answers it as it is: throws when it isn't one.
 */
export const graphSchema = {
  parse: (value: unknown): Graph => {
    const graph = object(value, "the graph");
    strings(graph.entries, "entries");
    each(graph.modules, "modules", graphModule);
    each(graph.packages, "packages", graphPackage);
    return graph as Graph;
  },
};

/**
 * The directory of the entries' graphs, at the root of the tree they were
 * compiled from. Each entry has its own, so a process holds only the modules
 * its entry reaches.
 */
export const GRAPHS_DIRECTORY = "sandbox-graphs";

/** The file in `graphs` of the graph of `entry`, a path relative to the tree. */
export const graphFileOf = (graphs: string, entry: string): string =>
  join(graphs, `${entry}.json`);
