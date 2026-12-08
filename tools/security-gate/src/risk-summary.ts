/**
 * What `approve` shows first after the description: for each kind of held
 * file, in a line each, what a malicious change there could do and what to
 * look for, then facts read from the diff itself, never from the pull
 * request's own words: each file's counts, or that it changed in a way its
 * lines don't count (moved, deleted, its mode, binary); the removed or
 * changed lines; and the added code lines that name a secret, a permission, a
 * trigger, the network and the like, each cut to a row. It never says a file
 * is safe. Display only: what is held, and what an approval
 * signs, are decided elsewhere.
 */
import type { Finding } from "./finding";
import type { SensitiveKind } from "./sensitive-paths";
import { KINDS, sensitiveKindOf } from "./sensitive-paths";

/** One line of a diff, at its line number in the file's old or new side. */
export type DiffLine = {
  readonly line: number;
  readonly sign: "+" | "-";
  readonly text: string;
};

/** The added and removed lines of one file's `git diff`, with their line numbers. */
export const diffLines = (diff: string): DiffLine[] => {
  const lines: DiffLine[] = [];
  let old = 0;
  let now = 0;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/u.exec(line);
    if (hunk !== null) {
      old = Number(hunk[1]);
      now = Number(hunk[2]);
      inHunk = true;
    } else if (!inHunk) {
      // The file's header, before its first hunk.
    } else if (line.startsWith("+")) {
      lines.push({ line: now, sign: "+", text: line.slice(1) });
      now += 1;
    } else if (line.startsWith("-")) {
      lines.push({ line: old, sign: "-", text: line.slice(1) });
      old += 1;
    } else if (line.startsWith(" ")) {
      old += 1;
      now += 1;
    }
  }
  return lines;
};

/**
 * Whether a file's diff changes it in a way its lines don't count: a rename,
 * copy, deletion, mode change, binary change or new link (or submodule), or
 * no hunk at all (or no diff
 * found for it). The summary never reassures about such a file.
 */
export const uncountable = (diff: string): boolean =>
  diff === "" ||
  !/^@@ /mu.test(diff) ||
  /^(?:rename from |copy from |deleted file mode |old mode |new mode |Binary files |new file mode (?!100644$|100755$))/mu.test(
    diff.split(/^@@ /mu)[0] ?? "",
  );

/**
 * What an added line names that a malicious CI or tooling change would need,
 * by label. A start for the reader, never all of it: the diff is still shown.
 */
export const PATTERNS: readonly {
  readonly label: string;
  readonly test: RegExp;
}[] = [
  {
    label: "secret or token",
    test: /\bsecrets\.|_TOKEN\b|\btoken\b|\bpassword\b|private[_-]?key|\bgpg\b/iu,
  },
  { label: "permission", test: /^\s*permissions\s*:|:\s*write\b|\bsudo\b/u },
  {
    label: "trigger",
    test: /^\s*(?:on|pull_request(?:_target)?|workflow_run|workflow_dispatch|workflow_call|schedule|push|issue_comment|repository_dispatch)\s*:/u,
  },
  {
    label: "action or runner",
    test: /\buses\s*:|\bruns-on\s*:|^\s*environment\s*:/u,
  },
  {
    label: "network",
    test: /\b(?:curl|wget|nc|ssh|scp|rsync)\b|\bgh\s+(?:api|release|pr|repo)\b|\bgit\s+(?:push|clone|fetch|remote)\b|\bfetch\(|https?:\/\//u,
  },
  {
    label: "CI environment write",
    test: /\bGITHUB_(?:ENV|PATH|OUTPUT|STEP_SUMMARY)\b/u,
  },
  {
    label: "code run from text",
    test: /\beval\b|(?:^|[;&|]\s*)(?:source|\.)\s+\S|\b(?:ba)?sh\s+-c\b|\bnew Function\b/u,
  },
];

/** How many removed lines `approve` lists before it points at the diffs. */
const SHOWN_REMOVALS = 60;

/** How many characters of a listed line `approve` shows: the diff has all of it. */
const SHOWN_WIDTH = 80;

/** Markdown, where the patterns name words, not code: never flagged. */
const PROSE = /\.md$/iu;

/**
 * `text` with its runs of spaces and tabs as one space, cut to `SHOWN_WIDTH`
 * characters around `match` (its start, by default), marked `…` where cut.
 */
const cut = (text: string, match?: RegExp): string => {
  const characters = [...text.trim().replace(/[ \t]+/gu, " ")];
  if (characters.length <= SHOWN_WIDTH) {
    return characters.join("");
  }
  const at = match?.exec(characters.join(""))?.index ?? 0;
  // `at` counts UTF-16 units: back to characters.
  const from = Math.max(
    0,
    Math.min(
      [...characters.join("").slice(0, at)].length - 20,
      characters.length - (SHOWN_WIDTH - 2),
    ),
  );
  const shown = characters.slice(from, from + SHOWN_WIDTH - 2).join("");
  return `${from > 0 ? "…" : ""}${shown}${from + SHOWN_WIDTH - 2 < characters.length ? "…" : ""}`;
};

/** Lines through `show`, as `path:line  text`, at most `limit` of them. */
const listed = (
  lines: readonly { path: string; line: DiffLine }[],
  show: (text: string) => string,
  limit: number,
  match?: RegExp,
): string[] => [
  ...lines
    .slice(0, limit)
    .map(
      ({ line, path }) =>
        `${show(`${path}:${line.line}`)}  ${show(cut(line.text, match))}`,
    ),
  ...(lines.length > limit
    ? [`… and ${lines.length - limit} more, in the diffs below`]
    : []),
];

/** The added lines of `paths`, prose aside, that `PATTERNS` find, by label. */
const added = (
  paths: readonly string[],
  linesOf: (path: string) => DiffLine[],
  show: (text: string) => string,
): string[] =>
  PATTERNS.flatMap(({ label, test }) => {
    const hits = paths
      .filter((path) => !PROSE.test(path))
      .flatMap((path) =>
        linesOf(path)
          .filter((line) => line.sign === "+" && test.test(line.text))
          .map((line) => ({ line, path })),
      );
    return hits.length === 0
      ? []
      : [
          `Added lines naming a ${label} (${hits.length}):`,
          ...listed(hits, show, 20, test).map((line) => `  + ${line}`),
        ];
  });

/** A blank or comment-only line, listed after the code. */
const NOT_CODE = /^\s*(?:\(a blank line\)|\/\/|\/\*|\*|#(?!!)|<!--)/u;

/** `+added −removed` of `lines`. */
const counted = (lines: readonly DiffLine[]): string =>
  `+${lines.filter(({ sign }) => sign === "+").length} −${lines.filter(({ sign }) => sign === "-").length}`;

/** One kind's facts, as lines without color but what `paint` adds. */
const kindFacts = (
  paths: readonly string[],
  linesOf: (path: string) => DiffLine[],
  diffOf: (path: string) => string,
  show: (text: string) => string,
): string[] => {
  const odd = paths.filter((path) => uncountable(diffOf(path)));
  const width = Math.max(...paths.map((path) => path.length));
  const removed = paths
    .flatMap((path) =>
      linesOf(path)
        .filter((line) => line.sign === "-")
        // A blank line too: in a shell script, one after a `\` changes what
        // runs.
        .map((line) => ({
          line:
            line.text.trim() === ""
              ? { ...line, text: "(a blank line)" }
              : line,
          path,
        })),
    )
    // Code first, then comments and blank lines, so the cap leaves out the
    // least telling.
    .sort(
      (a, b) =>
        Number(NOT_CODE.test(a.line.text)) - Number(NOT_CODE.test(b.line.text)),
    );
  const found = added(paths, linesOf, show);
  return [
    ...paths.map((path) =>
      odd.includes(path)
        ? `  ! ${show(path.padEnd(width))}  renamed, deleted, mode or binary: read its diff`
        : `    ${show(path.padEnd(width))}  ${counted(linesOf(path))}`,
    ),
    // Removals first, for every kind: a check, guard or step taken out.
    ...(removed.length === 0
      ? [odd.length === 0 ? "Removed or changed: none" : ""].filter(
          (line) => line !== "",
        )
      : [
          `Removed or changed (${removed.length}):`,
          ...listed(removed, show, SHOWN_REMOVALS).map((line) => `  − ${line}`),
        ]),
    ...(found.length === 0
      ? [
          "Flagged added lines: none matched; read the added lines in the diffs.",
        ]
      : found),
  ];
};

/** A listed line, red when removed and green when added. */
const colored = (
  line: string,
  paint: (codes: string, text: string) => string,
): string => {
  if (line.startsWith("  − ") || line.startsWith("  ! ")) {
    return paint("31", line);
  } else if (line.startsWith("  + ")) {
    return paint("32", line);
  } else {
    return line;
  }
};

/**
 * The risk summary of `held`'s sensitive-path findings: by kind, what a
 * malicious change could do, what to look for, and the facts from `diffs`.
 * `show` makes the pull request's text safe to print; `paint` colors.
 */
export const riskSummary = ({
  diffs,
  held,
  otherPath = new Map(),
  paint,
  show,
  wrap,
}: {
  readonly diffs: ReadonlyMap<string, string>;
  readonly held: readonly Finding[];
  /** A moved file's other path, by either: its kind is the more serious. */
  readonly otherPath?: ReadonlyMap<string, string>;
  readonly paint: (codes: string, text: string) => string;
  readonly show: (text: string) => string;
  readonly wrap: (text: string, hang: number) => string;
}): string => {
  const byKind = new Map<SensitiveKind, string[]>();
  for (const { path, rule } of held) {
    const other = otherPath.get(path);
    const kind =
      rule === "sensitive-path"
        ? sensitiveKindOf(path, ...(other === undefined ? [] : [other]))
        : undefined;
    if (kind !== undefined && !(byKind.get(kind) ?? []).includes(path)) {
      byKind.set(kind, [...(byKind.get(kind) ?? []), path]);
    }
  }
  // A finding may name a moved file by its old path.
  const diffOf = (path: string): string => diffs.get(path) ?? "";
  const cache = new Map<string, DiffLine[]>();
  const linesOf = (path: string): DiffLine[] => {
    const lines = cache.get(path) ?? diffLines(diffOf(path));
    cache.set(path, lines);
    return lines;
  };
  // Held for another rule: each has its own section, with what to check.
  const others = held.filter(({ rule }) => rule !== "sensitive-path");
  const otherLines =
    others.length === 0
      ? ""
      : [
          `  ${paint("1;33", "Other held changes")}  ${others.length}`,
          ...others.map(
            ({ path, rule }) =>
              `    ${show(rule)}  ${show(path)}  (see its section below)`,
          ),
          "",
        ].join("\n");
  return [...byKind]
    .map(([kind, paths]) => {
      const { check, risk, title } = KINDS[kind];
      return [
        `  ${paint("1;33", title)}  ${paths.length} file${paths.length === 1 ? "" : "s"}, ${counted(paths.flatMap(linesOf))}`,
        `    ${paint("1;31", "If malicious:")} ${wrap(risk, 18)}`,
        `    ${paint("36", "Look for:")}     ${wrap(check, 18)}`,
        ...kindFacts(paths, linesOf, diffOf, show).map(
          (line) => `    ${colored(line, paint)}`,
        ),
        "",
      ].join("\n");
    })
    .concat(otherLines === "" ? [] : [otherLines])
    .join("\n");
};
