/** One line of a diff, at its line number in the file's old or new side. */
export type DiffLine = {
  readonly line: number;
  readonly sign: "+" | "-";
  readonly text: string;
  /** Which of the diff's hunks it is in, from 1. */
  readonly hunk: number;
};

/** The added and removed lines of one file's `git diff`, with their line numbers. */
export const diffLines = (diff: string): DiffLine[] => {
  const lines: DiffLine[] = [];
  let old = 0;
  let now = 0;
  let hunk = 0;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/u.exec(line);
    if (header !== null) {
      old = Number(header[1]);
      now = Number(header[2]);
      hunk += 1;
      inHunk = true;
    } else if (line.startsWith("diff --git ")) {
      // A file that became a link, or back, is two diffs: one out, one in.
      inHunk = false;
    } else if (!inHunk) {
      // A header, before its first hunk.
    } else if (line.startsWith("+")) {
      lines.push({ hunk, line: now, sign: "+", text: line.slice(1) });
      now += 1;
    } else if (line.startsWith("-")) {
      lines.push({ hunk, line: old, sign: "-", text: line.slice(1) });
      old += 1;
    } else if (line.startsWith(" ")) {
      old += 1;
      now += 1;
    }
  }
  return lines;
};

/** The lines of a file's `git diff` before its first hunk. */
export const headerOf = (diff: string): string =>
  diff.split(/^@@ /mu, 1)[0] ?? "";

/**
 * Whether a file's diff changes it in a way its lines don't count: a rename,
 * copy, deletion, mode change, binary change or new link (or submodule), or
 * no hunk at all (or no diff
 * found for it). `approve` says so, as its lines don't show all of it.
 */
export const uncountable = (diff: string): boolean =>
  diff === "" ||
  !/^@@ /mu.test(diff) ||
  /^(?:rename from |copy from |deleted file mode |old mode |new mode |Binary files |new file mode (?!100644$|100755$))/mu.test(
    headerOf(diff),
  );

/**
 * What a line names that a malicious CI or tooling change would need: what
 * `approve` lists first of a change too long to list whole.
 */
export const TELLING: readonly RegExp[] = [
  /\bsecrets\.|_TOKEN\b|\btoken\b|\bpassword\b|private[_-]?key|\bgpg\b/iu,
  /^\s*permissions\s*:|:\s*write\b|\bsudo\b/u,
  /^\s*(?:on|pull_request(?:_target)?|workflow_run|workflow_dispatch|workflow_call|schedule|push|issue_comment|repository_dispatch)\s*:/u,
  /\buses\s*:|\bruns-on\s*:|^\s*environment\s*:/u,
  /\b(?:curl|wget|nc|ssh|scp|rsync)\b|\bgh\s+(?:api|release|pr|repo)\b|\bgit\s+(?:push|clone|fetch|remote)\b|\bfetch\(|https?:\/\//u,
  /\bGITHUB_(?:ENV|PATH|OUTPUT|STEP_SUMMARY)\b/u,
  /\beval\b|(?:^|[;&|]\s*)(?:source|\.)\s+\S|\b(?:ba)?sh\s+-c\b|\bnew Function\b/u,
];
