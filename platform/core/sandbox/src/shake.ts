// Tree-shaking for the build step: which of a graph's modules a process runs,
// and which only stand in. A module stands in when nothing reaches what it
// exports, its package says loading it does nothing else
// (`"sideEffects": false`), and only what it re-exports or exports leads to
// it: zod's 63 locales, which every zod entry re-exports and nothing reads.
//
// Wherever the use of a module's exports can't be read off the code, the
// module runs: a namespace handed on or read by a computed key, `export *`
// from a module whose names aren't known ahead, a CommonJS module's imports,
// an `import()` or `require` named in the code, an `import "x"`.

import type { GraphModule } from "./graph.ts";
import type { SyntaxNode } from "./syntax.ts";
import { nameOf, nodesUnder } from "./syntax.ts";

/** Every member, or every export: a namespace used whole. */
export const ALL = "*";

/** The members of an export a module reads, or `ALL`. */
type Members = readonly string[] | typeof ALL;

/** One binding an `import` makes. */
type Binding = {
  /** The name it imports, `ALL` for a namespace (`import * as x`). */
  readonly imported: string;
  /** The members of it the module's own code reads: none if only re-exported. */
  readonly members: Members;
  /** The names `export { x as … }` re-exports it as. */
  readonly passes: readonly string[];
  readonly source: string;
};

/** What an ES module imports, re-exports and runs, as tree-shaking reads it. */
export type ModuleUses = {
  readonly bindings: readonly Binding[];
  /** Whether it has code of its own, beyond imports and re-exports. */
  readonly bodied: boolean;
  /** Each `export { a as b } from "s"`; `imported` is `ALL` for `export * as b`. */
  readonly reexports: readonly {
    readonly exported: string;
    readonly imported: string;
    readonly source: string;
  }[];
  /** Specifiers of `import "s"`, which run the module and read nothing. */
  readonly runs: readonly string[];
  /** Specifiers of `export * from "s"`. */
  readonly stars: readonly string[];
};

/** What the ES module `program` imports, re-exports and runs. */
export const usesOf = (program: SyntaxNode): ModuleUses => {
  const statements = Array.isArray(program.body)
    ? (program.body as SyntaxNode[])
    : [];
  const nodes = nodesUnder(program);
  // Identifiers that aren't uses of a binding: an import's own names, and
  // the names of members read off an object.
  const notUses = new Set<SyntaxNode>();
  for (const node of nodes) {
    if (node.type === "ImportDeclaration") {
      for (const specifier of node.specifiers ?? []) {
        addAll(notUses, [specifier.local, specifier.imported]);
      }
    } else if (isMember(node) && node.computed !== true) {
      addAll(notUses, [node.property]);
    }
  }
  // Each `export { x as y }` of a binding: x's identifiers, by y.
  const exportedAs = new Map<string, string[]>();
  for (const statement of statements) {
    if (
      statement.type === "ExportNamedDeclaration" &&
      isAbsent(statement.source) &&
      isAbsent(statement.declaration)
    ) {
      for (const specifier of statement.specifiers ?? []) {
        const local = nameOf(specifier.local);
        exportedAs.set(local, [
          ...(exportedAs.get(local) ?? []),
          nameOf(specifier.exported ?? undefined),
        ]);
        addAll(notUses, [specifier.local, specifier.exported ?? undefined]);
      }
    }
  }
  const bindings = statements.flatMap((statement) =>
    statement.type === "ImportDeclaration"
      ? (statement.specifiers ?? []).map((specifier): Binding => {
          const local = nameOf(specifier.local);
          return {
            imported: importedName(specifier),
            members: membersOf(local, nodes, notUses),
            passes: exportedAs.get(local) ?? [],
            source: sourceOf(statement),
          };
        })
      : [],
  );
  const bound = new Set(
    statements.flatMap((statement) =>
      statement.type === "ImportDeclaration"
        ? (statement.specifiers ?? []).map((each) => nameOf(each.local))
        : [],
    ),
  );
  return {
    bindings,
    bodied: statements.some((statement) => !isLink(statement, bound)),
    reexports: statements.flatMap((statement) =>
      (statement.type === "ExportNamedDeclaration" ||
        statement.type === "ExportAllDeclaration") &&
      !isAbsent(statement.source)
        ? (statement.specifiers ?? []).map((specifier) => ({
            exported: nameOf(specifier.exported ?? undefined),
            imported:
              specifier.type === "ExportNamespaceSpecifier"
                ? ALL
                : nameOf(specifier.local),
            source: sourceOf(statement),
          }))
        : [],
    ),
    runs: statements.flatMap((statement) =>
      statement.type === "ImportDeclaration" &&
      (statement.specifiers ?? []).length === 0
        ? [sourceOf(statement)]
        : [],
    ),
    stars: statements.flatMap((statement) =>
      statement.type === "ExportAllDeclaration" &&
      !isAbsent(statement.source) &&
      (statement.specifiers ?? []).length === 0 &&
      isAbsent(statement.exported)
        ? [sourceOf(statement)]
        : [],
    ),
  };
};

/** Whether Babel left a field out: it writes `null` for some, `undefined` for others. */
const isAbsent = (value: unknown) => value === null || value === undefined;

const addAll = (set: Set<SyntaxNode>, nodes: (SyntaxNode | undefined)[]) => {
  for (const node of nodes) {
    if (node !== undefined) {
      set.add(node);
    }
  }
};

const isMember = (node: SyntaxNode) =>
  node.type === "MemberExpression" || node.type === "OptionalMemberExpression";

/**
 * Whether `statement` only links modules: an import, a re-export, or an
 * `export { x }` of bindings in `bound`.
 */
const isLink = (statement: SyntaxNode, bound: ReadonlySet<string>) =>
  statement.type === "ImportDeclaration" ||
  (statement.type === "ExportAllDeclaration" && !isAbsent(statement.source)) ||
  (statement.type === "ExportNamedDeclaration" &&
    isAbsent(statement.declaration) &&
    (!isAbsent(statement.source) ||
      (statement.specifiers ?? []).every((specifier) =>
        bound.has(nameOf(specifier.local)),
      )));

/**
 * The members read by name off the binding `name` (`name.member`), or `ALL`
 * if it is used any other way. Identifiers in `notUses` don't count: that
 * leaves out shadowing, so a local of the same name only adds members, or
 * makes it `ALL`.
 */
const membersOf = (
  name: string,
  nodes: readonly SyntaxNode[],
  notUses: ReadonlySet<SyntaxNode>,
): Members => {
  // Each read: `name.member`, or `const { a, b: c } = name`.
  const reads = nodes.flatMap((node): (string[] | undefined)[] => {
    if (
      isMember(node) &&
      node.computed !== true &&
      node.object?.type === "Identifier" &&
      node.object.name === name
    ) {
      return [[nameOf(node.property)]];
    } else if (
      node.type === "VariableDeclarator" &&
      node.init?.type === "Identifier" &&
      node.init.name === name &&
      node.id?.type === "ObjectPattern"
    ) {
      return [patternKeys(node.id)];
    } else {
      return [];
    }
  });
  const uses = nodes.filter(
    (node) =>
      node.type === "Identifier" && node.name === name && !notUses.has(node),
  ).length;
  return uses > reads.length || reads.some((each) => each === undefined)
    ? ALL
    : [...new Set(reads.flatMap((each) => each ?? []))];
};

/**
 * The keys an object pattern reads, or `undefined` for one with a computed
 * key or a rest element, which reads more.
 */
const patternKeys = (pattern: SyntaxNode): string[] | undefined => {
  const properties = pattern.properties ?? [];
  return properties.every(
    (property) =>
      property.type === "ObjectProperty" && property.computed !== true,
  )
    ? properties.map((property) => nameOf(property.key))
    : undefined;
};

const importedName = (specifier: SyntaxNode): string => {
  switch (specifier.type) {
    case "ImportSpecifier":
      return nameOf(specifier.imported);
    case "ImportDefaultSpecifier":
      return "default";
    default:
      return ALL;
  }
};

const sourceOf = (statement: SyntaxNode): string => {
  const value = statement.source?.value;
  if (typeof value === "string") {
    return value;
  } else {
    throw new Error("sandbox: an import from no string");
  }
};

/**
 * Which of `modules` (every module `entries` reach, by path) run: the rest
 * only stand in for the ones that link them, or are never loaded.
 * `sideEffectFree` says whether loading a module does nothing but define
 * its exports.
 */
export const modulesRun = (
  entries: readonly string[],
  modules: ReadonlyMap<string, GraphModule>,
  sideEffectFree: (path: string) => boolean,
): ReadonlySet<string> => {
  const run = new Set<string>();
  const demanded = new Map<string, Map<string, Members>>();
  const whole = new Set<string>();
  const pending: (() => void)[] = [];
  const exportsOf = exportNames(modules);

  const target = (path: string, specifier: string) =>
    modules.get(path)?.resolved[specifier];

  /** `path`'s compiled ES module and what tree-shaking read of it, if it is one. */
  const esmOf = (path: string) => {
    const compiled = modules.get(path)?.compiled;
    return compiled?.kind === "esm" ? compiled : undefined;
  };

  const keep = (path: string | undefined) => {
    if (path !== undefined && modules.has(path) && !run.has(path)) {
      run.add(path);
      pending.push(() => {
        start(path);
      });
    }
  };

  /** What running `path` needs. */
  const start = (path: string) => {
    const compiled = modules.get(path)?.compiled;
    if (compiled?.kind === "cjs") {
      for (const specifier of [...compiled.imports, ...compiled.dynamic]) {
        everything(target(path, specifier));
      }
    } else if (compiled?.kind === "esm") {
      // Linking runs each module a link leads to that can do more than
      // define its exports, and each that can't stand in (one whose names
      // aren't known), whose own imports it then needs.
      for (const specifier of compiled.record.imports) {
        const to = target(path, specifier);
        if (
          to !== undefined &&
          (!sideEffectFree(to) || exportsOf(to) === undefined)
        ) {
          keep(to);
        }
      }
      for (const specifier of compiled.dynamic) {
        everything(target(path, specifier));
      }
      startUses(path, compiled.record.imports, compiled.uses);
    }
  };

  const startUses = (
    path: string,
    imports: readonly string[],
    uses: ModuleUses | undefined,
  ) => {
    if (uses === undefined) {
      for (const specifier of imports) {
        everything(target(path, specifier));
      }
    } else {
      for (const specifier of uses.runs) {
        keep(target(path, specifier));
      }
      const read = uses.bodied ? uses.bindings : [];
      for (const binding of read) {
        if (binding.members === ALL || binding.members.length > 0) {
          readExport(
            target(path, binding.source),
            binding.imported,
            binding.members,
          );
        }
      }
    }
  };

  /** `path`'s export `imported` read, with `members` of it. */
  const readExport = (
    path: string | undefined,
    imported: string,
    members: Members,
  ) => {
    if (imported !== ALL) {
      demand(path, imported, members);
    } else if (members === ALL) {
      everything(path);
    } else {
      for (const member of members) {
        demand(path, member, ALL);
      }
    }
  };

  const demand = (path: string | undefined, name: string, members: Members) => {
    if (path !== undefined && modules.has(path)) {
      keep(path);
      const names = demanded.get(path) ?? new Map<string, Members>();
      demanded.set(path, names);
      const before = names.get(name);
      const after = merged(before, members);
      if (before === undefined || !sameMembers(before, after)) {
        names.set(name, after);
        pending.push(() => {
          follow(path, name, after);
        });
      }
    }
  };

  /** Where `path`'s export `name` comes from, read with `members`. */
  const follow = (path: string, name: string, members: Members) => {
    const compiled = esmOf(path);
    const uses = compiled?.uses;
    if (compiled !== undefined && uses !== undefined) {
      const reexports = uses.reexports.filter((each) => each.exported === name);
      const passes = uses.bindings.filter((each) => each.passes.includes(name));
      for (const each of [...reexports, ...passes]) {
        readExport(target(path, each.source), each.imported, members);
      }
      const own = (compiled.record as { exports?: unknown }).exports;
      const isOwn = Array.isArray(own) && own.includes(name);
      const stars =
        reexports.length === 0 && passes.length === 0 && !isOwn
          ? uses.stars
          : [];
      for (const specifier of stars) {
        const to = target(path, specifier);
        const names = to === undefined ? undefined : exportsOf(to);
        if (names === undefined || names.has(name)) {
          demand(to, name, members);
        }
      }
    }
  };

  /** Every export of `path`, whole. */
  const everything = (path: string | undefined) => {
    if (path !== undefined && modules.has(path)) {
      keep(path);
      if (!whole.has(path)) {
        whole.add(path);
        pending.push(() => {
          everythingOf(path);
        });
      }
    }
  };

  const everythingOf = (path: string) => {
    const compiled = esmOf(path);
    const uses = compiled?.uses;
    if (compiled !== undefined && uses === undefined) {
      for (const specifier of compiled.record.imports) {
        everything(target(path, specifier));
      }
    } else if (uses !== undefined) {
      const passed = uses.bindings.filter((each) => each.passes.length > 0);
      for (const each of [...uses.reexports, ...passed]) {
        readExport(target(path, each.source), each.imported, ALL);
      }
      for (const specifier of uses.stars) {
        everything(target(path, specifier));
      }
    }
  };

  for (const entry of entries) {
    keep(entry);
  }
  for (let next = pending.shift(); next !== undefined; next = pending.shift()) {
    next();
  }
  return run;
};

const merged = (before: Members | undefined, members: Members): Members => {
  if (before === undefined) {
    return members;
  } else if (before === ALL || members === ALL) {
    return ALL;
  } else {
    return [...new Set([...before, ...members])];
  }
};

const sameMembers = (a: Members, b: Members) =>
  a === ALL || b === ALL ? a === b : a.length === b.length;

/**
 * The names each module exports, `export *` followed, `default` aside: one
 * that leads to a module whose names aren't known ahead (CommonJS, outside
 * the graph) has none known (`undefined`).
 */
export const exportNames = (modules: ReadonlyMap<string, GraphModule>) => {
  const known = new Map<string, ReadonlySet<string> | undefined>();
  const namesOf = (
    path: string,
    seen: ReadonlySet<string>,
  ): ReadonlySet<string> | undefined => {
    const graphModule = modules.get(path);
    const compiled = graphModule?.compiled;
    if (known.has(path)) {
      return known.get(path);
    } else if (seen.has(path)) {
      // A cycle of `export *` adds nothing on its way round.
      return new Set();
    } else if (graphModule === undefined || compiled?.kind !== "esm") {
      return undefined;
    } else {
      const record = compiled.record as {
        readonly exports?: unknown;
        readonly reexports?: unknown;
      };
      const own = Array.isArray(record.exports) ? record.exports : [];
      const stars = Array.isArray(record.reexports) ? record.reexports : [];
      const theirs = stars.filter(isString).map((specifier) => {
        const to = graphModule.resolved[specifier];
        return to === undefined
          ? undefined
          : namesOf(to, new Set([...seen, path]));
      });
      const result = theirs.every((each) => each !== undefined)
        ? new Set([
            ...own.filter(isString),
            ...theirs.flatMap((each) =>
              [...(each ?? [])].filter((name) => name !== "default"),
            ),
          ])
        : undefined;
      if (seen.size === 0) {
        known.set(path, result);
      }
      return result;
    }
  };
  return (path: string) => namesOf(path, new Set());
};

const isString = (value: unknown): value is string => typeof value === "string";
