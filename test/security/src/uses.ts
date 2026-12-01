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
import { NOT_DESKTOP, NOT_SHIPPED } from "./capabilities";
import { isGenerated } from "./unreadable-code";
import type { Use } from "./use";
import { cppUses, gnUses } from "./uses-cpp";
import { rustUses } from "./uses-rust";
import { scriptUses } from "./uses-script";

/** A use, with the line it is on, as `approve` and the gate show it. */
export type PlacedUse = Use & {
  readonly path: string;
  /** Its line number, from 1. */
  readonly line: number;
  /** That line's text, trimmed. */
  readonly text: string;
};

const SCRIPT = /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/u;
const RUST = /\.rs$/u;
const CPP = /\.(?:cc|cpp|h|mm)$/u;
const GN = /(?:^|\/)BUILD\.gn$|\.gni$/u;

/** The reader for `path`'s language, or `undefined` for a file none reads. */
const readerOf = (
  path: string,
): ((path: string, text: string) => Use[]) | undefined => {
  if (SCRIPT.test(path)) {
    return scriptUses;
  } else if (RUST.test(path)) {
    return rustUses;
  } else if (CPP.test(path)) {
    return cppUses;
  } else if (GN.test(path)) {
    return gnUses;
  } else {
    return undefined;
  }
};

/** Whether any reader reads `path`: a script, Rust, C++ or GN file. */
export const readsUses = (path: string): boolean =>
  readerOf(path) !== undefined && !isGenerated(path);

/**
 * Whether a use of `key` in `path` counts. Code that runs from a string counts
 * in every script, tests and the website too, since CI runs them; the rest
 * counts only in code a desktop ships.
 */
const counts = (key: Use["key"], path: string): boolean =>
  key === "eval" || !(NOT_SHIPPED.test(path) || NOT_DESKTOP.test(path));

/**
 * Each use in `text`, the whole of the file at `path`, in order, with its line.
 * A file its reader can't parse throws: a use the gate can't read is never
 * passed over.
 */
export const usesInFile = (path: string, text: string): PlacedUse[] => {
  const read = readerOf(path);
  if (read === undefined || isGenerated(path)) {
    return [];
  }
  const starts = lineStarts(text);
  const lines = text.split("\n");
  return read(path, text)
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
