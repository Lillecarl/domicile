import type { AddedLine } from "./added-line";
import type { FileMode } from "./file-mode";
import type { Finding } from "./finding";

/** Bidi controls (Trojan Source), zero-width characters and a byte-order mark: text that shows differently than it reads. */
const HIDDEN = /[؜​-‏‪-‮⁠-⁤⁦-⁩﻿]/u;

/** A URL host with a character outside ASCII, which can pass for another host. */
const LOOKALIKE_URL =
  /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s/"'`]*\P{ASCII}[^\s/"'`]*/u;

/** Git's modes for a symlink and a submodule. */
const LINK_MODES = new Set(["120000", "160000"]);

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
    "It holds a bidi control or an invisible character.",
  ),
  ...perFile(
    added,
    LOOKALIKE_URL,
    "lookalike-url",
    "A URL's host holds a character outside ASCII.",
  ),
  ...modes
    .filter(({ mode }) => LINK_MODES.has(mode))
    .map(({ path }) => ({
      path,
      rule: "link-or-submodule",
      why: "A symlink or submodule, whose target the diff does not show.",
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
