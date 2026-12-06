/** One use of something beyond computing, as ./uses reads it. */

/** The files each reader in ./uses parses, by language. */
export const SCRIPT = /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/u;
export const RUST = /\.rs$/u;
export const CPP = /\.(?:cc|cpp|h|mm)$/u;
export const GN = /(?:^|\/)BUILD\.gn$|\.gni$/u;

/** Whether one of the readers in ./uses parses `path`. */
export const parsed = (path: string): boolean =>
  [SCRIPT, RUST, CPP, GN].some((pattern) => pattern.test(path));

/** The policy lists that name what a package uses. */
export type List = "env" | "programs" | "eval" | "globals";

/** The entry for a name built at run time. */
export const COMPUTED = "{}";

/**
 * One use, at the offset in its file where it starts. A list's `entry` is the
 * name (or `{}`); an `eval` or `globals` entry is the call or access itself,
 * its whitespace collapsed, so a formatter can't change it.
 */
export type Use =
  | { readonly key: List; readonly entry: string; readonly at: number }
  | { readonly key: "network"; readonly at: number };

/**
 * Whether a string names a file of the environment: `/proc/self/environ`,
 * `/proc/<pid>/environ`, or the `environ` a path is joined with. Reading one
 * reads every variable, as `{}`.
 */
export const namesEnviron = (text: string): boolean =>
  /(?:^|\/)environ(?!\w)/u.test(text);

/** `source` with its whitespace collapsed: an eval or global entry's text. */
export const collapsed = (source: string): string =>
  source.replace(/\s+/gu, " ").trim();

/** A line pattern, read where a grammar can't: what each match uses. */
export type LinePattern = {
  readonly pattern: RegExp;
  readonly use: (match: RegExpExecArray, at: number) => Use;
};

/** Each use `patterns` find in `text`, which starts at `offset` in its file. */
export const patternUses = (
  patterns: readonly LinePattern[],
  text: string,
  offset: number,
): Use[] =>
  patterns.flatMap(({ pattern, use }) =>
    [...text.matchAll(pattern)].map((match) =>
      use(match, offset + match.index),
    ),
  );
