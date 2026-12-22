// Reads an entry's import graph: the user's files it reaches and the packages
// it imports. The graph decides which packages to install and the cache key.

import path from "node:path";

/** Read a file's text, or `undefined` if there is none. */
export type ReadFile = (file: string) => string | undefined;

/** An entry's local files and the packages they import. */
export type Graph = {
  /** The user's files the entry reaches, by absolute path, with their text. */
  readonly files: ReadonlyMap<string, string>;
  /** Every package imported, by name: `zod`, `@domicile-desktop/sdk`. */
  readonly packages: ReadonlySet<string>;
};

/** Suffixes tried, in order, to resolve a relative import. */
const SUFFIXES = [
  "",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".mts",
  ".json",
  "/index.ts",
  "/index.tsx",
  "/index.js",
  "/index.jsx",
];

/** The TypeScript a script's extension also names, as TypeScript has it. */
const COMPILED_FROM: ReadonlyMap<string, readonly string[]> = new Map([
  [".js", [".ts", ".tsx"]],
  [".jsx", [".tsx"]],
  [".mjs", [".mts"]],
  [".cjs", [".cts"]],
]);

/** Extensions whose imports are scanned as script. */
const SCRIPTS: ReadonlyMap<string, "ts" | "tsx" | "js" | "jsx"> = new Map([
  [".ts", "ts"],
  [".tsx", "tsx"],
  [".js", "js"],
  [".jsx", "jsx"],
  [".mjs", "js"],
  [".cjs", "js"],
  [".mts", "ts"],
  [".cts", "ts"],
]);

/** A file a script names by `new URL("./file", import.meta.url)`. */
const SCRIPT_FILE =
  /\bnew\s+URL\(\s*["'`]([^"'`$]+)["'`]\s*,\s*import\.meta\.url/g;

/** A file a stylesheet names by `url()` or `@import`. */
const STYLE_FILE = /(?:\burl\(\s*["']?|@import\s+["'])([^"')]+)/g;

/**
 * Every file `entry` reaches, and every package those files import. A file is
 * reached by a relative import, by its URL in a script, or from a stylesheet.
 *
 * Throws on a relative import that names no file. The bundler would reject it
 * too, but later and less clearly.
 */
export const importGraph = (entry: string, read: ReadFile): Graph => {
  const files = new Map<string, string>();
  const packages = new Set<string>();
  const pending = [path.resolve(entry)];
  while (pending.length > 0) {
    const file = pending.pop() ?? "";
    const text = read(file);
    if (text === undefined) {
      throw new Error(`domicile-builder: no file at ${file}`);
    }
    files.set(file, text);
    const directory = path.dirname(file);
    const loader = SCRIPTS.get(path.extname(file));
    const imports =
      loader === undefined
        ? []
        : new Bun.Transpiler({ loader })
            .scanImports(text)
            .map(({ path: specifier }) => specifier);
    for (const specifier of imports.filter((one) => !isRelative(one))) {
      packages.add(packageOf(specifier));
    }
    pending.push(
      ...[
        ...imports
          .filter(isRelative)
          .map((specifier) => resolved(directory, specifier, read)),
        ...mentioned(file, text).filter((one) => read(one) !== undefined),
      ].filter((found) => !files.has(found)),
    );
  }
  return { files, packages };
};

/**
 * The paths `file` would use at its URLs. They may name no file: the text can
 * be in a comment, or name a package's file or a data URL.
 */
const mentioned = (file: string, text: string): readonly string[] => {
  const extension = path.extname(file);
  const named = (pattern: RegExp) =>
    [...text.matchAll(pattern)].map(([, name = ""]) =>
      path.resolve(path.dirname(file), withoutQuery(name)),
    );
  if (extension === ".css") {
    return named(STYLE_FILE);
  } else if (SCRIPTS.has(extension)) {
    return named(SCRIPT_FILE);
  } else {
    return [];
  }
};

/** One graph with every file and package of `graphs`. */
export const mergedGraph = (graphs: readonly Graph[]): Graph => ({
  files: new Map(graphs.flatMap((graph) => [...graph.files])),
  packages: new Set(graphs.flatMap((graph) => [...graph.packages])),
});

/** The package a bare specifier names: its scope and name, without a subpath. */
export const packageOf = (specifier: string): string => {
  const parts = specifier.split("/");
  return specifier.startsWith("@")
    ? parts.slice(0, 2).join("/")
    : (parts[0] ?? specifier);
};

const isRelative = (specifier: string): boolean =>
  specifier.startsWith("./") ||
  specifier.startsWith("../") ||
  specifier.startsWith("/");

/**
 * `specifier` without the query a Vite import can end in, such as `?raw`, or
 * the fragment a stylesheet's URL can.
 */
const withoutQuery = (specifier: string): string =>
  specifier.replace(/[?#].*$/, "");

/**
 * Resolve a relative import from `directory`, trying each suffix, then the
 * TypeScript a script's name can stand for.
 */
const resolved = (
  directory: string,
  specifier: string,
  read: ReadFile,
): string => {
  const base = path.resolve(directory, withoutQuery(specifier));
  const extension = path.extname(base);
  const found = [
    ...SUFFIXES.map((suffix) => `${base}${suffix}`),
    ...(COMPILED_FROM.get(extension) ?? []).map(
      (source) => `${base.slice(0, -extension.length)}${source}`,
    ),
  ].find((candidate) => read(candidate) !== undefined);
  if (found === undefined) {
    throw new Error(
      `domicile-builder: ${JSON.stringify(specifier)} from ${directory} names no file`,
    );
  }
  return found;
};
