/**
 * The stable verification checklist: one GitHub issue labeled `verify stable`
 * per stable (and one for the next), each a task list the maintainer ticks.
 */

export type Check = { done: boolean; text: string };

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
  /** The body's text above the checks, such as what to deploy. */
  intro: string;
  checks: Check[];
};

export type Issue = {
  number: number;
  title: string;
  html_url: string;
  state: string;
  body: string | null;
};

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
      checks.push({ done: m[1] !== " ", text: (m[2] ?? "").trim() });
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
    sha: attrs.get("sha"),
    title: issue.title,
    url: issue.html_url,
  };
};

/** Ticks saved here, by {@link tickKey}. */
export type Ticks = Readonly<Record<string, boolean>>;

/** What names a check among every list's. */
export const tickKey = (list: number, check: string) =>
  `${String(list)}:${check}`;

/** `saved` without the ticks that `lists` has now, or `saved` if it has none. */
export const notYetIn = (saved: Ticks, lists: readonly VerifyList[]): Ticks => {
  const answered = new Map(
    lists.flatMap(({ checks, n }) =>
      checks.map(({ done, text }) => [tickKey(n, text), done] as const),
    ),
  );
  const left = Object.entries(saved).filter(
    ([key, done]) => answered.get(key) !== done,
  );
  return left.length === Object.keys(saved).length
    ? saved
    : Object.fromEntries(left);
};

/** A check's bold lead and the rest. */
export const splitCheck = (text: string) => {
  const m = /^\*\*(.+?)\*\*\s*(.*)$/s.exec(text);
  return m
    ? { headline: (m[1] ?? "").replace(/[.:]\s*$/, ""), rest: m[2] ?? "" }
    : { headline: text, rest: "" };
};
