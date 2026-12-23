/**
 * What `approve` shows of a pull request's findings, in color for `less -R`:
 * first what fails whatever is signed, if anything; then the risks held files
 * carry, with facts from their diffs (./risk-summary); then what changed in each package's policy, read as sentences; then the
 * new dependencies; then each other file with a finding, with what to check
 * and its diff; and last everything else, with the raw diffs of the policy
 * files too, so nothing the sentences leave out goes unseen.
 */
import { z } from "zod";

import type { ChangedFile } from "./changed-file";
import type { Finding } from "./finding";
import type {
  FileCountChange,
  PackagePolicyChanges,
  PolicyChange,
} from "./policy-changes";
import { riskSummary } from "./risk-summary";
import type { runCommand } from "./run-command";
import { sensitiveKindOf } from "./sensitive-paths";

/** A finding as `approve` shows it, with what to check. */
export type ShownFinding = Finding & { readonly verify: string };

/** A refused finding as `approve` shows it, with how to fix it. */
export type RefusedFinding = Finding & { readonly fix: string };

const ESC = "\x1b";
const paint = (codes: string, text: string): string =>
  `${ESC}[${codes}m${text}${ESC}[0m`;
const bold = (text: string) => paint("1", text);
const dim = (text: string) => paint("2", text);
const cyan = (text: string) => paint("36", text);
const rule = (text: string) => paint("1;33", text);
const refusal = (text: string) => paint("1;31", text);

/**
 * Unicode's format characters (category Cf): bidi controls, zero-width
 * characters, the soft hyphen, tags and the like, which a terminal hides or,
 * with less -U, draws as a wide `<U+00AD>` of its own. Keep in step with
 * `shown_jq` in scripts/approve.sh.
 */
const FORMAT: readonly (readonly [number, number])[] = [
  [0xad, 0xad],
  [0x6_00, 0x6_05],
  [0x6_1c, 0x6_1c],
  [0x6_dd, 0x6_dd],
  [0x7_0f, 0x7_0f],
  [0x8_90, 0x8_91],
  [0x8_e2, 0x8_e2],
  [0x18_0e, 0x18_0e],
  [0x20_0b, 0x20_0f],
  [0x20_2a, 0x20_2e],
  [0x20_60, 0x20_64],
  [0x20_66, 0x20_6f],
  [0xfe_ff, 0xfe_ff],
  [0xff_f9, 0xff_fb],
  [0x1_10_bd, 0x1_10_bd],
  [0x1_10_cd, 0x1_10_cd],
  [0x1_34_30, 0x1_34_3f],
  [0x1_bc_a0, 0x1_bc_a3],
  [0x1_d1_73, 0x1_d1_7a],
  [0xe_00_01, 0xe_00_01],
  [0xe_00_20, 0xe_00_7f],
];

/**
 * Text from the pull request with its control characters shown as `^[`, `^M`
 * and so on, so it can't color, move or hide what is around it; C1 controls
 * and the format characters (`FORMAT`), which reorder or hide text in a
 * terminal, and line and paragraph separators and private-use characters,
 * which less draws as a wide `<U+E000>` of its own, as `<U+202E>`.
 */
export const shown = (text: string): string =>
  [...text]
    .map((character) => {
      const code = character.codePointAt(0) ?? 0;
      if (code === 0x7f) {
        return "^?";
      } else if (code < 0x20 && character !== "\t" && character !== "\n") {
        return `^${String.fromCharCode(code + 64)}`;
      } else if (
        (code >= 0x80 && code <= 0x9f) ||
        FORMAT.some(([low, high]) => code >= low && code <= high) ||
        code === 0x20_28 ||
        code === 0x20_29 ||
        (code >= 0xe0_00 && code <= 0xf8_ff) ||
        code >= 0xf_00_00
      ) {
        return `<U+${code.toString(16).toUpperCase().padStart(4, "0")}>`;
      } else {
        return character;
      }
    })
    .join("");

/**
 * Text that must stay on one line, shown like `shown` with its newlines and
 * tabs as `^J` and `^I` too: a newline in a file name or an entry would print
 * a line of its own, which could pass for one of the view's.
 */
export const shownLine = (text: string): string =>
  shown(text).replace(/\n/gu, "^J").replace(/\t/gu, "^I");

/** A section's heading: a colored rule across the screen with its name in it. */
const section = (name: string): string =>
  `\n${paint("1;36", `── ${name} ${"─".repeat(Math.max(3, 72 - [...name].length))}`)}\n\n`;

/** Text wrapped to the screen, every line after the first indented to `hang`. */
const wrapped = (text: string, hang: number, width = 76): string => {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/u).filter((part) => part !== "")) {
    if (line !== "" && hang + line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line === "" ? word : `${line} ${word}`;
    }
  }
  lines.push(line);
  return lines.join(`\n${" ".repeat(hang)}`);
};

/** A word of shown text, and whether a diff marks it as changed. */
type MarkedWord = { readonly text: string; readonly changed: boolean };

/**
 * Words wrapped like `wrapped`, by their shown width, each changed word
 * painted with `codes` so what the change did stands out.
 */
const wrappedMarked = (
  words: readonly MarkedWord[],
  hang: number,
  codes: string,
  width = 76,
): string => {
  const lines: string[] = [];
  let line = "";
  let length = 0;
  for (const { changed, text } of words) {
    const word = changed ? paint(codes, text) : text;
    const size = [...text].length;
    if (line !== "" && hang + length + 1 + size > width) {
      lines.push(line);
      line = word;
      length = size;
    } else {
      line = line === "" ? word : `${line} ${word}`;
      length = length === 0 ? size : length + 1 + size;
    }
  }
  lines.push(line);
  return lines.join(`\n${" ".repeat(hang)}`);
};

/**
 * The words of `was` and `is`, each marked when it isn't in their longest
 * common run of words: what the change took out, and what it put in. Text too
 * long to diff cheaply is marked whole.
 */
export const wordDiff = (
  was: string,
  is: string,
): { was: MarkedWord[]; is: MarkedWord[] } => {
  // Compared raw and shown after, so two words that only look alike once
  // shown (an escape and a typed ^[) still differ. Split only on the spaces
  // `shown` leaves as they are: a CR or U+FEFF stays in its word, so the
  // word is marked and shows as ^M or <U+FEFF>.
  const before = was.split(/[ \t\n]+/u).filter((word) => word !== "");
  const after = is.split(/[ \t\n]+/u).filter((word) => word !== "");
  if (before.length * after.length > 250_000) {
    return {
      is: after.map((word) => ({ changed: true, text: shown(word) })),
      was: before.map((word) => ({ changed: true, text: shown(word) })),
    };
  }
  // at(i, j): the longest common run of before[i..] and after[j..].
  const columns = after.length + 1;
  const common = new Array<number>((before.length + 1) * columns).fill(0);
  const at = (i: number, j: number): number => common[i * columns + j] ?? 0;
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      common[i * columns + j] =
        before[i] === after[j]
          ? at(i + 1, j + 1) + 1
          : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const wasMarked: MarkedWord[] = [];
  const isMarked: MarkedWord[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      wasMarked.push({ changed: false, text: shown(before[i] ?? "") });
      isMarked.push({ changed: false, text: shown(after[j] ?? "") });
      i += 1;
      j += 1;
    } else if (
      j >= after.length ||
      (i < before.length && at(i + 1, j) >= at(i, j + 1))
    ) {
      wasMarked.push({ changed: true, text: shown(before[i] ?? "") });
      i += 1;
    } else {
      isMarked.push({ changed: true, text: shown(after[j] ?? "") });
      j += 1;
    }
  }
  return { is: isMarked, was: wasMarked };
};

/** Marked words between quotes. */
const quoted = (words: readonly MarkedWord[]): MarkedWord[] =>
  words.length === 0
    ? [{ changed: false, text: '""' }]
    : words.map((word, index) => ({
        changed: word.changed,
        text: `${index === 0 ? '"' : ""}${word.text}${index === words.length - 1 ? '"' : ""}`,
      }));

const OPS: Readonly<Record<PolicyChange["op"], string>> = {
  added: paint("1;32", "+"),
  changed: paint("1;33", "~"),
  removed: paint("1;31", "−"),
};

/** A policy key's name in the list of findings. */
const LABELS: Readonly<Record<string, string>> = {
  dependencies: "dependency",
  endpoints: "endpoint",
  env: "environment variable",
  eval: "code run from a string",
  exposesHost: "host object given to code it runs",
  files: "pinned file",
  globals: "global by a computed name",
  loadsCode: "code loaded from elsewhere",
  native: "native code or the raw process",
  network: "network",
  patchesShared: "change to what every file shares",
  programs: "program",
  reflection: "prototype, constructor or stack read",
};

/** One file whose count changed: added, dropped, or from one count to another. */
const fileCountLine = (file: FileCountChange): string => {
  const name = shownLine(file.file);
  if (file.was === undefined) {
    return `${OPS.added} ${name} (${file.is ?? 0})`;
  } else if (file.is === undefined) {
    return `${OPS.removed} ${name} (was ${file.was})`;
  } else {
    return `${OPS.changed} ${name}: ${file.was} → ${file.is}`;
  }
};

export const describeChange = (change: PolicyChange): string => {
  const lines = [`  ${OPS[change.op]} ${bold(shownLine(change.title))}`];
  if (change.entry !== undefined) {
    lines.push(`      ${shownLine(change.entry)}`);
  }
  if (change.op === "changed" && change.files !== undefined) {
    // Only what changed: a long list before and after hides it.
    for (const file of change.files) {
      lines.push(`      ${fileCountLine(file)}`);
    }
    if ((change.unchangedFiles ?? 0) > 0) {
      lines.push(
        `      ${dim(`${change.unchangedFiles} other file${change.unchangedFiles === 1 ? "" : "s"} unchanged`)}`,
      );
    }
  } else if (change.op === "changed") {
    // Changed words marked, so a small edit to a long why stands out.
    const diff = wordDiff(change.was ?? "", change.why ?? "");
    lines.push(
      `      ${paint("31", "Was:")} ${wrappedMarked(quoted(diff.was), 11, "1;4;31")}`,
      `      ${paint("32", "Now:")} ${wrappedMarked(quoted(diff.is), 11, "1;4;32")}`,
    );
    if (
      change.was !== change.why &&
      ![...diff.was, ...diff.is].some(({ changed }) => changed)
    ) {
      lines.push(`      ${dim("(only the spacing changed)")}`);
    }
  } else if (change.op === "removed") {
    lines.push(
      `      ${dim("Was:")} ${wrapped(`"${shown(change.was ?? "")}"`, 11)}`,
    );
  } else {
    lines.push(
      `      ${cyan("Why:")} ${wrapped(
        change.why === "" || change.why === undefined
          ? "(none given)"
          : `"${shown(change.why)}"`,
        11,
      )}`,
    );
  }
  if (change.check !== undefined && change.check !== "") {
    lines.push(`      ${cyan("Check:")} ${wrapped(change.check, 13)}`);
  }
  // Every place, so what is approved is all on the page.
  for (const place of change.where ?? []) {
    lines.push(`      ${dim(`Where: ${shownLine(place)}`)}`);
  }
  return `${lines.join("\n")}\n`;
};

/** A diff, colored, each line indented by `indent`. */
const coloredDiff = (diff: string, indent: string): string =>
  diff
    .replace(/\n$/u, "")
    .split("\n")
    .map((line) => {
      const text = shown(line);
      if (
        /^(?:diff --git |index |--- |\+\+\+ |new file |deleted file |similarity |rename |old mode |new mode |Binary files )/u.test(
          line,
        )
      ) {
        return `${indent}${bold(text)}`;
      } else if (line.startsWith("@@")) {
        return `${indent}${cyan(text)}`;
      } else if (line.startsWith("+")) {
        return `${indent}${paint("32", text)}`;
      } else if (line.startsWith("-")) {
        return `${indent}${paint("31", text)}`;
      } else {
        return `${indent}${text}`;
      }
    })
    .join("\n");

/** Each path's diff, by the paths `files` names, which git lists in byte order. */
const diffsByPath = (
  diff: string,
  files: readonly ChangedFile[],
): Map<string, string> => {
  const chunks = diff
    .split(/^(?=diff --git )/mu)
    .filter((chunk) => chunk !== "");
  const paths = files
    .flatMap(({ oldPath, path }) =>
      oldPath === undefined ? [path] : [oldPath, path],
    )
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  if (chunks.length !== paths.length) {
    throw new Error(
      `git diff showed ${chunks.length} files, but ${paths.length} changed`,
    );
  }
  return new Map(paths.map((path, index) => [path, chunks[index] ?? ""]));
};

/** Each name's versions in a lockfile's text. */
const versionsIn = (path: string, text: string): Map<string, string[]> => {
  const versions = new Map<string, string[]>();
  const add = (name: string, version: string) =>
    versions.set(name, [...(versions.get(name) ?? []), version]);
  if (path.endsWith("bun.lock")) {
    for (const [, name, version] of text.matchAll(
      /^\s+"[^"]+": \["((?:@[^@"/]+\/)?[^@"]+)@([^"]*)"/gmu,
    )) {
      add(`${name}`, `${version}`);
    }
  } else if (path.endsWith("Cargo.lock")) {
    for (const entry of text.split("[[package]]")) {
      const name = /^name = "([^"]+)"$/mu.exec(entry)?.[1];
      const version = /^version = "([^"]+)"$/mu.exec(entry)?.[1];
      const source = /^source = "([^"+]+)/mu.exec(entry)?.[1];
      if (name !== undefined && version !== undefined) {
        add(
          name,
          source === undefined ? version : `${version}, from ${source}`,
        );
      }
    }
  }
  return versions;
};

/** The names a new-dependency finding's subject lists. */
const NAMES = z.array(z.string());
const namesIn = (finding: ShownFinding): string[] =>
  NAMES.parse(JSON.parse(finding.subject ?? "[]"));

/** The view `approve` pages through before you sign. */
export const approveView = async ({
  base,
  changes,
  files,
  findings,
  head,
  refused,
  run,
}: {
  readonly base: string;
  readonly changes: readonly PackagePolicyChanges[];
  readonly files: readonly ChangedFile[];
  readonly findings: readonly ShownFinding[];
  readonly head: string;
  readonly refused: readonly RefusedFinding[];
  readonly run: typeof runCommand;
}): Promise<string> => {
  const diffs = diffsByPath(
    await run([
      "git",
      "diff",
      "--no-color",
      "--no-renames",
      `${base}...${head}`,
    ]),
    files,
  );
  // A moved file no finding names shows as what the move changed. One a
  // finding names shows whole, as the signature covers it.
  const named = new Set([...findings, ...refused].map(({ path }) => path));
  for (const { oldPath, path } of files) {
    if (oldPath !== undefined && !named.has(oldPath) && !named.has(path)) {
      diffs.delete(oldPath);
      diffs.set(
        path,
        await run([
          "git",
          "--literal-pathspecs",
          "diff",
          "--no-color",
          "--find-renames",
          `${base}...${head}`,
          "--",
          oldPath,
          path,
        ]),
      );
    }
  }
  // A policy file whose changes read as sentences is shown by them.
  const described = new Set(changes.map(({ path }) => path));
  const isDescribed = (finding: ShownFinding) =>
    finding.rule === "sensitive-path" && described.has(finding.path);
  const dependencies = findings.filter(
    (finding) => finding.rule === "new-dependency",
  );
  const others = findings.filter(
    (finding) => !isDescribed(finding) && finding.rule !== "new-dependency",
  );

  const index: [string, string][] = [
    ...changes.flatMap(({ changes: entries, root }) =>
      entries.map((change): [string, string] => [
        LABELS[change.key] ?? change.key,
        `${root}: ${change.title.slice(0, 1).toLowerCase()}${change.title.slice(1)}${change.entry === undefined ? "" : ` (${change.entry})`}`,
      ]),
    ),
    ...dependencies.flatMap((finding) =>
      namesIn(finding).map((name): [string, string] => [
        finding.rule,
        `${finding.path}: adds ${name}`,
      ]),
    ),
    ...others.map((finding): [string, string] => [finding.rule, finding.path]),
  ];
  const width = Math.max(0, ...index.map(([label]) => label.length));
  const policyCount = changes.reduce(
    (count, { changes: entries }) => count + entries.length,
    0,
  );
  const otherCount = index.length - policyCount;
  const plural = (count: number, one: string) =>
    `${count} ${one}${count === 1 ? "" : "s"}`;
  const counts = [
    ...(policyCount > 0 ? [plural(policyCount, "policy change")] : []),
    ...(otherCount > 0 || policyCount === 0
      ? [plural(otherCount, policyCount > 0 ? "other finding" : "finding")]
      : []),
  ];
  let view = "";
  if (refused.length > 0) {
    const refusedWidth = Math.max(...refused.map(({ rule }) => rule.length));
    view += section(
      `What fails whatever you sign (${plural(refused.length, "problem")})`,
    );
    view += refused
      .map(
        (finding) =>
          `  ${refusal(shownLine(finding.rule).padEnd(refusedWidth))}  ${shownLine(finding.path)}\n`,
      )
      .join("");
    view += `\n${paint(
      "31",
      "  No signature passes these: fix them, then approve the new head. Each\n  is shown with its file below.",
    )}\n`;
  }
  // Each file's diff also by its old path, which a finding on a moved file
  // may name.
  const diffsByAnyPath = new Map([
    ...files.flatMap(({ oldPath, path }): [string, string][] =>
      oldPath === undefined ? [] : [[oldPath, diffs.get(path) ?? ""]],
    ),
    ...diffs,
  ]);
  // Every held finding but the dependencies, which have their own section:
  // a package.json's scripts or alias finding too, which the index leaves to
  // its policy's sentences.
  const summary = riskSummary({
    diffs: diffsByAnyPath,
    held: findings.filter((finding) => finding.rule !== "new-dependency"),
    otherPath: new Map(
      files.flatMap(({ oldPath, path }): [string, string][] =>
        oldPath === undefined
          ? []
          : [
              [oldPath, path],
              [path, oldPath],
            ],
      ),
    ),
    paint,
    show: shownLine,
    wrap: (text, hang) => wrapped(text, hang),
  });
  if (summary !== "") {
    view += section("What you're signing");
    view += summary;
  }
  view += section(`Why it needs your approval (${counts.join(", ")})`);
  view += index
    .map(
      ([label, text]) =>
        `  ${rule(shownLine(label).padEnd(width))}  ${shownLine(text)}\n`,
    )
    .join("");
  view += `\n${paint(
    "33",
    "  Approving says you checked these yourself, in the diffs below, not by the\n  author's description. It lasts while what these findings judged stays as\n  it is: a merge or a change elsewhere keeps it.",
  )}\n`;

  for (const { changes: entries, root } of changes) {
    view += section(`Policy · ${shownLine(root)}`);
    view += entries.map(describeChange).join("\n");
  }

  const lockfiles = [...new Set(dependencies.map(({ path }) => path))];
  for (const path of lockfiles) {
    const versions = versionsIn(
      path,
      await run(["git", "show", `${head}:${path}`]),
    );
    const found = dependencies.filter((finding) => finding.path === path);
    view += section(`Dependencies · ${shownLine(path)}`);
    for (const finding of found) {
      for (const name of namesIn(finding)) {
        const version = versions.get(name)?.join("; ");
        view += `  ${OPS.added} ${bold(shownLine(name))}${version === undefined ? "" : ` ${shownLine(version)}`}\n`;
      }
      view += `      ${dim(shownLine(finding.why))}\n`;
    }
    view += `      ${cyan("Check:")} ${wrapped(found[0]?.verify ?? "", 13)}\n`;
  }

  // Each file with a refused or held finding, refused ones first.
  const byPath = Map.groupBy<string, RefusedFinding | ShownFinding>(
    [...refused, ...others],
    ({ path }) => path,
  );
  for (const [path, found] of byPath) {
    view += section(shownLine(path));
    for (const finding of found) {
      const label = "fix" in finding ? refusal : rule;
      view += `  ${label(shown(finding.rule))}  ${wrapped(shown(finding.why), finding.rule.length + 4)}\n`;
    }
    for (const fix of new Set(
      found.flatMap((finding) => ("fix" in finding ? [finding.fix] : [])),
    )) {
      view += `  ${paint("31", "Fix:")} ${wrapped(fix, 7)}\n`;
    }
    // What to look for in a kind of sensitive file is in the summary at the
    // top, once; another rule's own check is here.
    for (const verify of new Set(
      found.flatMap((finding) => {
        if (!("verify" in finding)) {
          return [];
        }
        const other = files.find(
          ({ oldPath, path }) =>
            path === finding.path || oldPath === finding.path,
        );
        const kind =
          finding.rule === "sensitive-path"
            ? sensitiveKindOf(
                ...[other?.oldPath, other?.path, finding.path].filter(
                  (path) => path !== undefined,
                ),
              )
            : undefined;
        return kind === undefined ? [finding.verify] : [];
      }),
    )) {
      view += `  ${cyan("Check:")} ${wrapped(verify, 9)}\n`;
    }
    const diff = diffs.get(path);
    view += diff === undefined ? "" : `\n${coloredDiff(diff, "  ")}\n`;
  }

  // By the diffs' paths, so where a file shown whole moved from is here too.
  const rest = [...diffs.keys()].filter((path) => !byPath.has(path));
  if (rest.length > 0) {
    view += section(`Everything else (${plural(rest.length, "file")})`);
    view += rest
      .map(
        (path) =>
          `  ${shownLine(path)}${described.has(path) ? `  ${dim("(its raw diff, policy included)")}` : ""}\n`,
      )
      .join("");
    for (const path of rest) {
      view += `\n${coloredDiff(diffs.get(path) ?? "", "")}\n`;
    }
  }
  return view;
};
