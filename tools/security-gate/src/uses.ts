/**
 * What code uses beyond computing, read from its syntax tree rather than its
 * lines: the environment variables it reads, the programs it starts, the
 * code it runs from a string, the globals it reaches by a computed name, and
 * whether it uses the network. A package's policy lists each by name
 * (docs/PACKAGE-POLICY.md); a name the code builds at run time is `{}`.
 *
 * Reading the tree means a name is found however the code is laid out: a
 * constant holding it, an alias it is imported under, a formatter's line
 * break. A use the reader can't pin to a literal is `{}`, never left out.
 */

import { cssLoads } from "./css-loads";
import { isGenerated } from "./generated";
import { isUncounted } from "./package-of";
import type { Use } from "./use";
import { CPP, GN, isCodeList, RUST, SCRIPT, STANDARD_HEADER } from "./use";
import { cppUses, gnUses } from "./uses-cpp";
import { rustUses } from "./uses-rust";
import { addressStays, scriptUses, UnparsedError } from "./uses-script";

/** A use, with the line it is on, as `approve` and the gate show it. */
export type PlacedUse = Use & {
  readonly path: string;
  /** Its line number, from 1. */
  readonly line: number;
  /** That line's text, trimmed. */
  readonly text: string;
};

/** The reader for `path`'s language, or `undefined` for a file none reads. */
export const readerOf = (
  path: string,
):
  | ((path: string, text: string, packages: ReadonlySet<string>) => Use[])
  | undefined => {
  if (CSS.test(path)) {
    return cssUses;
  } else if (SCRIPT.test(path)) {
    return (file, text, uncountedPackages) =>
      scriptUses(file, text, { uncountedPackages });
  } else if (RUST.test(path)) {
    return rustUses;
  } else if (CPP.test(path)) {
    return cppUses;
  } else if (GN.test(path)) {
    return gnUses;
  } else if (NOT_SCRIPT.test(path)) {
    return undefined;
  } else if (STANDARD_HEADER.test(path)) {
    // `#include <vector>` compiles a file by that name on an include path,
    // and bun runs a file with no extension as a script: read as both.
    return (file, text, uncountedPackages) => [
      ...cppUses(file, text),
      ...anyNameUses(file, text, uncountedPackages),
    ];
  } else {
    return anyNameUses;
  }
};

/** Style sheets, which a page loads with every address they name. */
const CSS = /\.css$/u;

/**
 * What a style sheet uses: the network, at each address it loads that leaves
 * the page (`url(//evil.com/x)`, `@import "https\3a //…"`), or that it doesn't
 * pin. Bun runs a `.css` file as nothing, so it is read only as CSS.
 */
const cssUses = (_path: string, text: string): Use[] => {
  const { loads, unpinned } = cssLoads(text);
  return [
    ...loads
      .filter(({ address }) => !addressStays(address))
      .map(({ at }) => at),
    ...unpinned.map(({ at }) => at),
  ].map((at) => ({
    at: Math.min(at, Math.max(text.length - 1, 0)),
    key: "network",
  }));
};

/**
 * Files that are data to bun and to vite, which load them as such when
 * imported without an attribute: never run as a script. (An import with a
 * `type` attribute that runs code is a use of its own.) Every other file,
 * whatever its name, can be loaded as a script by its path (`import
 * "./setup"`, a package's `exports`, a loader for any extension), so it is
 * read as one.
 */
const NOT_SCRIPT = /\.(?:json|jsonc|toml|ya?ml|css|html|txt|xml)$/u;

/**
 * What a file by any other name uses: every use read in each dialect bun or
 * a bundler could run it as (a TypeScript, TSX, JavaScript or JSX module,
 * or a CommonJS script, as bun runs a file with no extension). The same text
 * can mean different things in two dialects, so each reading counts, once.
 *
 * A parser reporting errors is no proof bun won't run the text: bun's
 * transpiler lets through TypeScript oxc rejects. So the tree oxc recovers
 * is read even then, and when no dialect parses cleanly, so is what bun's
 * own transpiler makes of the text, in each loader it could use. A use found
 * only there is placed on line 1. Text bun's transpiler rejects too, such as
 * Markdown, a shell script or a binary, bun won't run, and it uses nothing;
 * but a macro call there (which bun runs as it loads the file, and which the
 * transpiler is kept from running) can't be read past, so it throws.
 */
const anyNameUses = (
  path: string,
  text: string,
  packages: ReadonlySet<string>,
): Use[] => {
  const { clean, uses } = dialectUses(path, text, packages);
  if (clean) {
    return uses;
  }
  const extra = new Map<string, { count: number; use: Use }>();
  for (const loader of LOADERS) {
    let run: string;
    try {
      run = transpiled(text, loader);
    } catch (error) {
      if (refusesMacros(error)) {
        // Bun runs a macro's module as it loads the file, and with macros
        // refused the transpiler shows nothing else of it: no entry can
        // allow what the gate can't read.
        throw new Error(
          `${path} calls a macro in text oxc can't parse, so the gate can't read what it uses: write it so it parses`,
        );
      }
      continue;
    }
    const read = dialectUses(path, run, packages);
    if (!read.clean) {
      throw new Error(
        `${path} is text bun runs and oxc can't parse, so the gate can't read what it uses: write it so it parses`,
      );
    }
    for (const [name, { count, use }] of excess(uses, read.uses)) {
      if (count > (extra.get(name)?.count ?? 0)) {
        extra.set(name, { count, use });
      }
    }
  }
  return [
    ...uses,
    ...[...extra.values()].flatMap(({ count, use }) =>
      Array.from({ length: count }, () => ({ ...use, at: 0 })),
    ),
  ];
};

/** What bun's transpiler says of a macro call when macros are refused. */
const MACROS_REFUSED = "Macros are disabled";
/** How many errors bun's transpiler keeps of one file. */
const KEPT_ERRORS = 256;

/**
 * Whether bun's transpiler refused `error`'s text for calling a macro, on
 * the error itself or any it gathers (two or more calls throw an
 * `AggregateError` whose own message is only "Parse error").
 */
const refusesMacros = (error: unknown): boolean => {
  const errors =
    typeof error === "object" && error !== null && "errors" in error
      ? error.errors
      : [];
  // Bun keeps only the first `KEPT_ERRORS`: past them, its visit (and with
  // macros on, a macro call) goes on unreported.
  return (
    (Array.isArray(errors) && errors.length >= KEPT_ERRORS) ||
    [error, ...(Array.isArray(errors) ? errors : [])].some(
      (each) =>
        typeof each === "object" &&
        each !== null &&
        "message" in each &&
        String(each.message) === MACROS_REFUSED,
    )
  );
};

/** The loaders bun's transpiler could run a file by any name with. */
const LOADERS = ["ts", "tsx", "js", "jsx"] as const;

/**
 * Bun's transpiler option that refuses macros: transpiling a macro import
 * otherwise runs its module, which is the PR's code. (An empty map runs it
 * too.) Bun takes `false`, which its types leave out.
 */
const NO_MACROS = false as unknown as Bun.MacroMap;

/**
 * `text` as bun's transpiler makes it, with `loader` and no macros. Dead code
 * stays: the default browser target folds `process.browser` and `NODE_ENV`,
 * and would drop a branch, and the macro call in it, that bun runs.
 */
const transpiled = (text: string, loader: (typeof LOADERS)[number]): string =>
  new Bun.Transpiler({
    deadCodeElimination: false,
    loader,
    macro: NO_MACROS,
  }).transformSync(text);

/** Each use, by what it names, and how many of it `read` has beyond `had`. */
const excess = (
  had: readonly Use[],
  read: readonly Use[],
): Map<string, { count: number; use: Use }> => {
  const named = (use: Use) =>
    JSON.stringify([use.key, "entry" in use ? use.entry : undefined]);
  const counts = new Map<string, { count: number; use: Use }>();
  for (const use of read) {
    const name = named(use);
    counts.set(name, { count: (counts.get(name)?.count ?? 0) + 1, use });
  }
  for (const use of had) {
    const found = counts.get(named(use));
    if (found !== undefined) {
      found.count -= 1;
    }
  }
  return new Map([...counts].filter(([, { count }]) => count > 0));
};

/**
 * The union of the uses read in each dialect, the tree oxc recovers from
 * errors included, and whether any dialect parsed `text` without one.
 */
const dialectUses = (
  path: string,
  text: string,
  uncountedPackages: ReadonlySet<string>,
): { clean: boolean; uses: Use[] } => {
  // Each dialect is a name for the parser; what the file imports is the
  // file's own path's to resolve.
  const reading = { file: path, uncountedPackages };
  const uses = new Map<string, Use>();
  let clean = false;
  for (const as of [".ts", ".tsx", ".js", ".jsx", ".cjs", ".cts"]) {
    let read: Use[];
    try {
      read = scriptUses(`${path}${as}`, text, reading);
      clean = true;
    } catch (error) {
      onlyUnparsed(error);
      try {
        read = scriptUses(`${path}${as}`, text, { ...reading, partial: true });
      } catch (partialError) {
        onlyUnparsed(partialError);
        continue;
      }
    }
    for (const use of read) {
      uses.set(JSON.stringify(use), use);
    }
  }
  return { clean, uses: [...uses.values()] };
};

/**
 * Throws `error` again unless it says only that a dialect doesn't parse the
 * text. Any other, such as the reader running out of stack on an expression
 * thousands of operands long, leaves code that runs unread.
 */
const onlyUnparsed = (error: unknown): void => {
  if (!(error instanceof UnparsedError)) {
    throw error;
  }
};

/** Whether any reader reads `path`: a script, Rust, C++ or GN file. */
export const readsUses = (path: string): boolean =>
  readerOf(path) !== undefined && !isGenerated(path);

/**
 * Whether a use of `key` in `path` counts. A code list's use counts in every
 * script, tests and the website too, since CI runs them; the rest counts only
 * in code a desktop ships.
 */
const counts = (key: Use["key"], path: string): boolean =>
  isCodeList(key) || !isUncounted(path);

/**
 * Each use in `text`, the whole of the file at `path`, in order, with its line.
 * Importing one of `uncountedPackages` (./package-of) is code run unread.
 * A file its reader can't parse throws: a use the gate can't read is never
 * passed over.
 */
export const usesInFile = (
  path: string,
  text: string,
  uncountedPackages: ReadonlySet<string>,
): PlacedUse[] => {
  const read = readerOf(path);
  if (read === undefined || isGenerated(path)) {
    return [];
  }
  const starts = lineStarts(text);
  const lines = text.split("\n");
  return read(path, text, uncountedPackages)
    .filter((use) => counts(use.key, path))
    .sort((a, b) => a.at - b.at)
    .map((use) => {
      const line = lineAt(starts, use.at);
      return { ...use, line, path, text: (lines[line - 1] ?? "").trim() };
    });
};

/** The offset each line of `text` starts at. */
const lineStarts = (text: string): number[] => {
  const starts = [0];
  for (let index = text.indexOf("\n"); index !== -1; ) {
    starts.push(index + 1);
    index = text.indexOf("\n", index + 1);
  }
  return starts;
};

/** The line, from 1, that the offset `at` is on. */
const lineAt = (starts: readonly number[], at: number): number => {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((starts[middle] ?? 0) <= at) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low + 1;
};
