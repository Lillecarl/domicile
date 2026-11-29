// Which of a package's files something reaches: what it ships from its entry
// points, and what only its tests and tools reach. See the README's
// "Reach".

import path from "node:path";

import { parseSync } from "oxc-parser";

import { isDevFile } from "./workspace";

/** A file of a package, by its path relative to the package. */
export type File = {
  readonly path: string;
  readonly text: string;
};

/** What a package says ships: its manifest, whether it builds with Next,
 * and the files that the repository outside it names by their paths, such
 * as a workflow running one. */
export type Shipping = {
  readonly directory: string;
  readonly namedOutside: readonly string[];
  readonly manifest: {
    readonly main?: string;
    readonly module?: string;
    readonly exports?: unknown;
    readonly bin?: unknown;
    readonly scripts?: Readonly<Record<string, string>>;
    readonly private?: boolean;
    readonly files?: readonly string[];
  };
  readonly next: boolean;
};

const sourceFile = /\.[cm]?[jt]sx?$/;

/** A source file: TypeScript or JavaScript, but not a declaration, which
 * TypeScript reads by its config rather than by being imported. */
export const isSource = (file: string): boolean =>
  sourceFile.test(file) && !/\.d\.[cm]?ts$/.test(file);

/** A build config: it says what a build starts from, so what it names
 * ships. */
const isBuildConfig = (file: string): boolean =>
  /(^|\/)(vite|next)\.config\.[cm]?[jt]s$/.test(file);

/** A tool's config, read by the tool by its name: what it names is for the
 * tool, not shipped. */
const isToolConfig = (file: string): boolean =>
  /(^|\/)[^/]+\.config\.[cm]?[jt]s$/.test(file) ||
  /(^|\/)(tsconfig[^/]*\.json|turbo\.json|biome\.jsonc?|bunfig\.toml)$/.test(
    file,
  );

/** Whether npm packs `file`, by the manifest's `files`: all of the package
 * when it has none. */
export const packs = (
  files: readonly string[] | undefined,
  file: string,
): boolean => {
  if (files === undefined) {
    return true;
  }
  const matches = (pattern: string) =>
    new Bun.Glob(pattern).match(file) ||
    new Bun.Glob(`${pattern.replace(/\/$/, "")}/**`).match(file);
  return (
    files.some((pattern) => !pattern.startsWith("!") && matches(pattern)) &&
    !files.some(
      (pattern) => pattern.startsWith("!") && matches(pattern.slice(1)),
    )
  );
};

/** Next's routing files: Next builds every one it finds. */
const isNextRoute = (file: string): boolean =>
  /^(src\/)?app\/(.*\/)?(page|layout|route|template|default|loading|error|not-found|global-error)\.[jt]sx?$/.test(
    file,
  );

/** Every string a source file holds, as a parser reads them: its imports'
 * names, literals and template text, not its comments. */
export const stringsOf = (file: string, source: string): string[] => {
  const { program } = parseSync(file, source);
  const found: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const child of node) {
        walk(child);
      }
      return;
    }
    if (node === null || typeof node !== "object") {
      return;
    }
    const record = node as Record<string, unknown>;
    if (record.type === "Literal" && typeof record.value === "string") {
      found.push(record.value);
    } else if (record.type === "TemplateElement") {
      const value = record.value as { cooked?: string | null; raw: string };
      found.push(value.cooked ?? value.raw);
    }
    for (const [key, child] of Object.entries(record)) {
      if (key !== "parent") {
        walk(child);
      }
    }
  };
  walk(program);
  return found;
};

/** The file of `files` that `name`, said in `from`, means: a path relative to
 * `from`'s directory or to the package, with or without its extension, or a
 * directory's index. A built `.js` name means its `.ts` or `.tsx` source, and
 * a `dist/` one the `src/` file it is built from. */
export const resolve = (
  files: ReadonlySet<string>,
  from: string,
  name: string,
): string | undefined => {
  if (name === "" || /^[a-z]+:/.test(name) || name.startsWith("@")) {
    return undefined;
  }
  const bases = [
    path.posix.normalize(path.posix.join(path.posix.dirname(from), name)),
    path.posix.normalize(name),
  ].flatMap((base) => [base, base.replace(/^dist\//, "src/")]);
  for (const base of bases) {
    const stem = base.replace(/\.[cm]?jsx?$/, "");
    for (const candidate of [
      base,
      `${stem}.ts`,
      `${stem}.tsx`,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.js`,
      `${base}/index.ts`,
      `${base}/index.tsx`,
      `${base}/index.js`,
    ]) {
      if (files.has(candidate)) {
        return candidate;
      }
    }
  }
  return undefined;
};

/** The names in a manifest's entry points, each a path in the package. */
const manifestNames = (manifest: Shipping["manifest"]): string[] => {
  const names: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === "string") {
      names.push(value);
    } else if (value !== null && typeof value === "object") {
      for (const child of Object.values(value)) {
        walk(child);
      }
    }
  };
  walk([manifest.main, manifest.module, manifest.exports, manifest.bin]);
  return names;
};

/** The words of a command or file that could name one of its files. */
const wordsOf = (text: string): string[] =>
  text.split(/[\s"'`=(),[\]{}]+/).filter((word) => word !== "");

/** A package's files as a graph: what each names, and what a set of
 * files reaches through it. */
const graphOf = (shipping: Shipping, files: readonly File[]) => {
  const sources = new Set(
    files.map((file) => file.path).filter((file) => isSource(file)),
  );
  const prefix = `${shipping.directory}/`;
  const resolveHere = (from: string, name: string) =>
    resolve(
      sources,
      from,
      name.startsWith(prefix) ? name.slice(prefix.length) : name,
    );
  const named = new Map<string, string[]>();
  const namedBy = (file: File): string[] => {
    const cached = named.get(file.path);
    if (cached !== undefined) {
      return cached;
    }
    let words: string[];
    if (isSource(file.path)) {
      try {
        words = stringsOf(file.path, file.text);
      } catch {
        words = [];
      }
    } else {
      words = wordsOf(file.text);
    }
    const found = [
      ...new Set(
        words.flatMap((word) => {
          const hit = resolveHere(file.path, word.replace(/^\$\w+\//, ""));
          return hit === undefined || hit === file.path ? [] : [hit];
        }),
      ),
    ];
    named.set(file.path, found);
    return found;
  };
  const byPath = new Map(files.map((file) => [file.path, file]));
  const reach = (roots: readonly string[]): Set<string> => {
    const seen = new Set<string>();
    const stack = [...roots];
    for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
      if (seen.has(next)) {
        continue;
      }
      seen.add(next);
      const file = byPath.get(next);
      if (file !== undefined && isSource(next)) {
        stack.push(...namedBy(file));
      }
    }
    return seen;
  };
  return { namedBy, prefix, reach, resolveHere, sources };
};

/**
 * The package's source files that nothing reaches, and the ones only its
 * tests and tools reach although npm packs them.
 *
 * A file ships from the package's entry points: its manifest's, a build
 * config's, Next's routes, and what a shipped file other than a source file
 * names, such as a `BUILD.gn`. A source file reaches what it imports and
 * what it names in a string. Tests, stories, fixtures, tools and their
 * scripts reach the rest.
 */
export const unreached = (
  shipping: Shipping,
  files: readonly File[],
): { unreached: string[]; testOnly: string[] } => {
  const { namedBy, prefix, reach, resolveHere, sources } = graphOf(
    shipping,
    files,
  );
  const prose = (file: string) => /\.(md|mdx|txt)$/.test(file);
  const scripts = Object.values(shipping.manifest.scripts ?? {});
  const shippedRoots = [
    ...manifestNames(shipping.manifest).flatMap((name) => {
      const hit = resolveHere("package.json", name);
      return hit === undefined ? [] : [hit];
    }),
    ...files
      .filter((file) => isBuildConfig(file.path))
      .flatMap((file) => [file.path, ...namedBy(file)]),
    ...(shipping.next ? [...sources].filter(isNextRoute) : []),
    ...shipping.namedOutside.flatMap((name) => {
      const hit = resolveHere("package.json", name);
      if (hit !== undefined) {
        return [hit];
      }
      // A directory named from outside, such as a module the flake reads
      // whole, reaches each of its files.
      const within = `${name.slice(prefix.length).replace(/\/$/, "")}/`;
      return [...sources].filter((file) => file.startsWith(within));
    }),
    ...files
      .filter(
        (file) =>
          !isSource(file.path) &&
          !prose(file.path) &&
          !isDevFile(file.path) &&
          !isToolConfig(file.path) &&
          file.path !== "package.json",
      )
      .flatMap(namedBy),
  ];
  const isDevRoot = (file: string) =>
    (isDevFile(file) || isToolConfig(file)) && !isBuildConfig(file);
  const devRoots = [
    ...[...sources].filter(isDevRoot),
    ...files
      .filter(
        (file) =>
          !isSource(file.path) && !prose(file.path) && isDevRoot(file.path),
      )
      .flatMap(namedBy),
    ...scripts.flatMap(wordsOf).flatMap((word) => {
      const hit = resolveHere("package.json", word);
      return hit === undefined ? [] : [hit];
    }),
  ];
  const shipped = reach(shippedRoots);
  const tested = reach(devRoots);
  const sorted = (list: string[]) => list.sort();
  return {
    testOnly: sorted(
      [...sources].filter(
        (file) =>
          shipping.manifest.private !== true &&
          packs(shipping.manifest.files, file) &&
          !isDevRoot(file) &&
          !shipped.has(file) &&
          tested.has(file),
      ),
    ),
    unreached: sorted(
      [...sources].filter((file) => !shipped.has(file) && !tested.has(file)),
    ),
  };
};

/**
 * The package's exports, grouped by what they share: two exports are in one
 * group when the files each reaches have one in common. A package whose
 * exports fall into more than one group is that many packages.
 *
 * A leaf is left out: one export that is one file, reaching nothing else in
 * the package, such as a Panda preset or a constant. It is a piece of the
 * package's surface, not a part of it that could stand alone.
 */
export const exportGroups = (
  shipping: Shipping,
  files: readonly File[],
): string[][] => {
  const { reach, resolveHere } = graphOf(shipping, files);
  const entries = [
    ...new Set(
      manifestNames(shipping.manifest).flatMap((name) => {
        const hit = resolveHere("package.json", name);
        return hit === undefined ? [] : [hit];
      }),
    ),
  ].sort();
  const reached = new Map(entries.map((entry) => [entry, reach([entry])]));
  const parent = new Map(entries.map((entry) => [entry, entry]));
  const find = (entry: string): string => {
    const up = parent.get(entry) ?? entry;
    return up === entry ? entry : find(up);
  };
  for (const [index, one] of entries.entries()) {
    for (const other of entries.slice(index + 1)) {
      const ones = reached.get(one) ?? new Set();
      if ([...(reached.get(other) ?? [])].some((file) => ones.has(file))) {
        parent.set(find(one), find(other));
      }
    }
  }
  const groups = new Map<string, string[]>();
  for (const entry of entries) {
    groups.set(find(entry), [...(groups.get(find(entry)) ?? []), entry]);
  }
  return [...groups.values()].filter(
    (group) =>
      group.length > 1 || (reached.get(group[0] as string)?.size ?? 0) > 1,
  );
};
