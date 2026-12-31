// A check's log: one line per result, nested under the check in the issue body,
// newest first. Pure, so the server route, the page and their tests share it.

export type Entry = Skip | Tested;

/** What happened when a check was tried. */
export type Tested = Logged & {
  hardware: string;
  /** By a person, or by an agent driving the desktop. */
  how: "agent" | "hand";
  result: "failed" | "passed";
  version: string;
};

/** A check set aside by someone without the hardware or account to try it. */
export type Skip = Logged & { result: "skipped" };

type Logged = {
  /** When it was logged, to the minute (ISO 8601, UTC). */
  at: string;
  note: string;
  /** A GitHub login; an agent's is the person it works for. */
  who: string;
};

/** Stands for a box ticked with no log: tested, but nobody wrote what happened. */
export const UNDETAILED = "  - **Tested** · no details";

const SEPARATOR = " · ";
const CHECK = /^(\s*[-*] \[)([ xX])(\] )(.*?)(\r?)$/;
const ENTRY =
  /^\s+[-*] \*\*(Passed|Failed)\*\* · (\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC · ([^·]+), by (hand|agent) · ([^·]+) · ([^·]+?)(?: · (.*?))?\s*$/;
const SKIP =
  /^\s+[-*] \*\*Skipped\*\* · (\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC · ([^·]+?)(?: · (.*?))?\s*$/;

export const formatEntry = (entry: Entry) =>
  [
    `  - **${RESULT[entry.result]}**`,
    `${entry.at.slice(0, 10)} ${entry.at.slice(11, 16)} UTC`,
    ...(entry.result === "skipped"
      ? [field(entry.who)]
      : [
          `${field(entry.who)}, by ${entry.how}`,
          field(entry.version),
          field(entry.hardware),
        ]),
    ...(oneLine(entry.note) === "" ? [] : [oneLine(entry.note)]),
  ].join(SEPARATOR);

/** What each result reads as, in the issue and on the page. */
export const RESULT = {
  failed: "Failed",
  passed: "Passed",
  skipped: "Skipped",
} as const satisfies Record<Entry["result"], string>;

/** Reads one line of a log; `undefined` when it isn't an entry. */
export const parseEntry = (line: string): Entry | undefined =>
  parseTested(line) ?? parseSkip(line);

const parseSkip = (line: string): Skip | undefined => {
  const m = SKIP.exec(line);
  return m === null
    ? undefined
    : {
        at: `${m[1] ?? ""}T${m[2] ?? ""}:00Z`,
        note: m[4] ?? "",
        result: "skipped",
        who: m[3] ?? "",
      };
};

const parseTested = (line: string): Tested | undefined => {
  const m = ENTRY.exec(line);
  return m === null
    ? undefined
    : {
        at: `${m[2] ?? ""}T${m[3] ?? ""}:00Z`,
        hardware: m[7] ?? "",
        how: m[5] === "agent" ? "agent" : "hand",
        note: m[8] ?? "",
        result: m[1] === "Passed" ? "passed" : "failed",
        version: m[6] ?? "",
        who: m[4] ?? "",
      };
};

/** Whether a line belongs to the log of the check above it. */
export const isLogLine = (line: string) =>
  line.trimEnd() === UNDETAILED || parseEntry(line) !== undefined;

/**
 * `body` with `entry` first in the log of the check whose text is `text`.
 *
 * Like the other edits here, sets the check's box to its newest result, keeps
 * every other line byte for byte, and is `undefined` when no check, or more
 * than one, carries that text.
 */
export const addEntry = (body: string, text: string, entry: Entry) =>
  editLog(body, text, (log, ticked) => [
    formatEntry(entry),
    ...(log.length === 0 && ticked ? [UNDETAILED] : log),
  ]);

/** `body` without the entry `line`; also `undefined` when the check has none. */
export const removeEntry = (body: string, text: string, line: string) =>
  editLog(body, text, (log) =>
    log.includes(line) ? log.toSpliced(log.indexOf(line), 1) : undefined,
  );

/** `body` with the note of the entry `line` set to `note`. */
export const noteEntry = (
  body: string,
  text: string,
  line: string,
  note: string,
) =>
  editLog(body, text, (log) => {
    const entry = log.includes(line) ? parseEntry(line) : undefined;
    return entry === undefined
      ? undefined
      : log.with(log.indexOf(line), formatEntry({ ...entry, note }));
  });

const editLog = (
  body: string,
  text: string,
  edit: (log: string[], ticked: boolean) => string[] | undefined,
): string | undefined => {
  const lines = body.split("\n");
  const [at, ...others] = lines.flatMap((line, i) =>
    CHECK.exec(line)?.[4]?.trim() === text ? [i] : [],
  );
  if (at === undefined || others.length > 0) {
    return undefined;
  } else {
    const check = lines[at] ?? "";
    const rest = lines.slice(at + 1);
    const end = rest.findIndex((line) => !isLogLine(line));
    const log = rest.slice(0, end === -1 ? rest.length : end);
    const edited = edit(
      log.map((line) => line.trimEnd()),
      CHECK.exec(check)?.[2] !== " ",
    );
    const eol = check.endsWith("\r") ? "\r" : "";
    return edited === undefined
      ? undefined
      : [
          ...lines.slice(0, at),
          check.replace(CHECK, `$1${boxOf(edited)}$3$4$5`),
          ...edited.map((line) => `${line}${eol}`),
          ...rest.slice(log.length),
        ].join("\n");
  }
};

/** What a check's box holds given its log: ticked unless it's untested or failed. */
const boxOf = ([newest]: string[]) =>
  newest === undefined || parseEntry(newest)?.result === "failed" ? " " : "x";

const oneLine = (typed: string) => typed.replace(/\s+/g, " ").trim();

/** A typed value without the character that separates an entry's fields. */
const field = (typed: string) => oneLine(typed.replaceAll("·", " "));
