/**
 * The verification log: one GitHub issue labeled `verify stable` per stable
 * (and one for the next), each a task list with every check's results under it.
 */

import { z } from "zod";

import type { Entry } from "./log";
import { isLogLine, parseEntry } from "./log";

export type Check = {
  done: boolean;
  /** Newest first. An `entry` is missing for a tick made with no details. */
  log: { entry?: Entry | undefined; line: string }[];
  text: string;
};

export type VerifyList = {
  n: number;
  title: string;
  url: string;
  open: boolean;
  /** `next` collects changes for the stable after `after`. */
  kind: "next" | "stable";
  sha?: string | undefined;
  dotfiles?: string | undefined;
  after?: string | undefined;
  /** Set on an issue that holds checks moved out of a full one. */
  part?: string | undefined;
  /** The body's text above the checks, such as what to deploy. */
  intro: string;
  checks: Check[];
};

export const issueSchema = z.object({
  body: z.string().nullable(),
  html_url: z.string(),
  number: z.number(),
  state: z.string(),
  title: z.string(),
  updated_at: z.string(),
});

export type Issue = z.infer<typeof issueSchema>;

const META = /<!--\s*verify:\s*(next|stable)([^>]*)-->/;
const CHECK = /^\s*[-*] \[([ xX])\] (.*)$/;

/** Reads one `verify stable` issue; `undefined` when it carries no marker. */
export const parseVerify = (issue: Issue): VerifyList | undefined => {
  const body = issue.body ?? "";
  const meta = META.exec(body);
  if (!meta) {
    return undefined;
  }
  const attrs = new Map(
    [...(meta[2] ?? "").matchAll(/(\w+)=(\S+)/g)].map((m) => [m[1], m[2]]),
  );
  const lines = body.slice(meta.index + meta[0].length).split("\n");
  const checks: Check[] = [];
  const intro: string[] = [];
  for (const line of lines) {
    const m = CHECK.exec(line);
    if (m) {
      checks.push({ done: m[1] !== " ", log: [], text: (m[2] ?? "").trim() });
    } else if (isLogLine(line)) {
      checks
        .at(-1)
        ?.log.push({ entry: parseEntry(line), line: line.trimEnd() });
    } else if (checks.length === 0 && line.trim() !== "") {
      intro.push(line.trim());
    }
  }
  return {
    after: attrs.get("after"),
    checks,
    dotfiles: attrs.get("dotfiles"),
    intro: intro.join(" "),
    kind: meta[1] === "next" ? "next" : "stable",
    n: issue.number,
    open: issue.state === "open",
    part: attrs.get("part"),
    sha: attrs.get("sha"),
    title: issue.title,
    url: issue.html_url,
  };
};

/**
 * Where a check stands: its newest result, by a person (`passed`) or an
 * `agent`. The box wins when it was changed on GitHub since: ticked there is
 * `tested`, which says nothing of what happened.
 */
export type Status =
  "agent" | "failed" | "passed" | "skipped" | "tested" | "untested";

export const statusOf = ({ done, log }: Check): Status => {
  const newest = log[0]?.entry;
  if (done) {
    switch (newest?.result) {
      case "passed":
        return newest.how === "agent" ? "agent" : "passed";
      case "skipped":
        return "skipped";
      case "failed":
      case undefined:
        return "tested";
    }
  } else {
    return newest?.result === "failed" ? "failed" : "untested";
  }
};

/**
 * Every stable's commit, the one pinned last first: that's what the
 * maintainer's computer most likely runs. An issue that takes over a full
 * one's checks opens later, so it doesn't count.
 */
export const pinnedStables = (lists: readonly VerifyList[]) =>
  lists
    .filter(({ kind, part }) => kind === "stable" && part === undefined)
    .toSorted((a, b) => b.n - a.n)
    .flatMap(({ sha }) => sha ?? []);

/** GitHub's answer, which can lag a save by minutes, or what was saved here if that's newer. */
export const newerOf = (answered: Issue, saved: Issue | undefined) =>
  saved !== undefined &&
  Date.parse(saved.updated_at) > Date.parse(answered.updated_at)
    ? saved
    : answered;

/** A check's bold lead and the rest. */
export const splitCheck = (text: string) => {
  const m = /^\*\*(.+?)\*\*\s*(.*)$/s.exec(text);
  return m
    ? { headline: (m[1] ?? "").replace(/[.:]\s*$/, ""), rest: m[2] ?? "" }
    : { headline: text, rest: "" };
};
