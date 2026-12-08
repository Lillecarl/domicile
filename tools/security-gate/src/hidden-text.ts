import type { AddedLine } from "./added-line";
import type { FileMode } from "./file-mode";
import type { Finding } from "./finding";

/**
 * Bidi controls (Trojan Source), zero-width characters and a byte-order mark:
 * text that shows differently than it reads. And a line end that only some
 * readers take for one: a carriage return (C and C++ compilers end a line at
 * a lone one, so `// x\rsystem("…");` runs a call that reads as part of a
 * comment, and bash reads `\` before CRLF as escaping the CR, not as a line
 * continuation), the line and paragraph separators JavaScript ends a line
 * at, and a next-line character.
 */
const HIDDEN =
  /[\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\r\u2028\u2029\u0085]/u;

/** A URL host with a character outside ASCII, which can pass for another host. */
const LOOKALIKE_URL =
  /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s/"'`]*\P{ASCII}[^\s/"'`]*/u;

/** Git's modes for a symlink and a submodule. */
const SYMLINK = "120000";
const SUBMODULE = "160000";

/** Flags text that reads differently than it runs, and links or submodules that point outside what the diff shows. */
export const hiddenTextFindings = ({
  added,
  modes,
}: {
  readonly added: readonly AddedLine[];
  readonly modes: readonly FileMode[];
}): Finding[] => [
  ...perFile(
    added,
    HIDDEN,
    "hidden-text",
    "It holds a bidi control, an invisible character, or a carriage return or other line end besides a newline.",
  ),
  ...perFile(
    added,
    LOOKALIKE_URL,
    "lookalike-url",
    "A URL's host holds a character outside ASCII.",
  ),
  ...modes
    .filter(({ mode }) => mode === SYMLINK)
    .map(({ path }) => ({
      path,
      rule: "symlink",
      why: "A symlink, whose target the checks do not follow.",
    })),
  ...modes
    .filter(({ mode }) => mode === SUBMODULE)
    .map(({ path }) => ({
      path,
      rule: "submodule",
      why: "A submodule pins another repository's code, which no check reads.",
    })),
];

const perFile = (
  added: readonly AddedLine[],
  pattern: RegExp,
  rule: string,
  why: string,
): Finding[] =>
  [
    ...new Set(
      added.filter(({ line }) => pattern.test(line)).map(({ path }) => path),
    ),
  ].map((path) => ({
    path,
    rule,
    why,
  }));
