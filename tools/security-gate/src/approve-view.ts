/**
 * What `approve` shows of a pull request's findings, in color for `less -R`:
 * first what fails whatever is signed, if anything; then what changed in each package's policy, read as sentences; then the
 * new dependencies; then each other file with a finding, with what to check
 * and its diff; and last everything else, with the raw diffs of the policy
 * files too, so nothing the sentences leave out goes unseen.
 */
import { z } from "zod";

import type { ChangedFile } from "./changed-file";
import type { Finding } from "./finding";
import type { PackagePolicyChanges, PolicyChange } from "./policy-changes";
import type { runCommand } from "./run-command";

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
 * Text from the pull request with its control characters shown as `^[`, `^M`
 * and so on, so it can't color, move or hide what is around it; C1 controls
 * and the bidi and zero-width characters, which reorder or hide text in a
 * terminal, as `<U+202E>`.
 */
export const shown = (text: string): string =>
  [...text]
    .map((character) => {
      const code = character.charCodeAt(0);
      if (code === 0x7f) {
        return "^?";
      } else if (code < 0x20 && character !== "\t" && character !== "\n") {
        return `^${String.fromCharCode(code + 64)}`;
      } else if (
        (code >= 0x80 && code <= 0x9f) ||
        (code >= 0x20_0b && code <= 0x20_0f) ||
        (code >= 0x20_2a && code <= 0x20_2e) ||
        (code >= 0x20_66 && code <= 0x20_69) ||
        code === 0xfe_ff
      ) {
        return `<U+${code.toString(16).toUpperCase().padStart(4, "0")}>`;
      } else {
        return character;
      }
    })
    .join("");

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

const describeChange = (change: PolicyChange): string => {
  const lines = [`  ${OPS[change.op]} ${bold(shown(change.title))}`];
  if (change.entry !== undefined) {
    lines.push(`      ${shown(change.entry)}`);
  }
  if (change.op === "changed") {
    lines.push(
      `      ${paint("31", "Was:")} ${wrapped(`"${shown(change.was ?? "")}"`, 11)}`,
      `      ${paint("32", "Now:")} ${wrapped(`"${shown(change.why ?? "")}"`, 11)}`,
    );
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
    lines.push(`      ${dim(`Where: ${shown(place)}`)}`);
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

/** Each changed file's diff, by its path, in `files`' order. */
const diffsByPath = (
  diff: string,
  files: readonly ChangedFile[],
): Map<string, string> => {
  const chunks = diff
    .split(/^(?=diff --git )/mu)
    .filter((chunk) => chunk !== "");
  if (chunks.length !== files.length) {
    throw new Error(
      `git diff showed ${chunks.length} files, but ${files.length} changed`,
    );
  }
  return new Map(files.map((file, index) => [file.path, chunks[index] ?? ""]));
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
      "--find-renames",
      `${base}...${head}`,
    ]),
    files,
  );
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
          `  ${refusal(shown(finding.rule).padEnd(refusedWidth))}  ${shown(finding.path)}\n`,
      )
      .join("");
    view += `\n${paint(
      "31",
      "  No signature passes these: fix them, then approve the new head. Each\n  is shown with its file below.",
    )}\n`;
  }
  view += section(`Why it needs your approval (${counts.join(", ")})`);
  view += index
    .map(
      ([label, text]) =>
        `  ${rule(shown(label).padEnd(width))}  ${shown(text)}\n`,
    )
    .join("");
  view += `\n${paint(
    "33",
    "  Approving says you checked each of these, and that the change does what\n  its description says and nothing else. It lasts while what these findings\n  judged stays as it is: a merge or a change elsewhere keeps it.",
  )}\n`;

  for (const { changes: entries, root } of changes) {
    view += section(`Policy · ${shown(root)}`);
    view += entries.map(describeChange).join("\n");
  }

  const lockfiles = [...new Set(dependencies.map(({ path }) => path))];
  for (const path of lockfiles) {
    const versions = versionsIn(
      path,
      await run(["git", "show", `${head}:${path}`]),
    );
    const found = dependencies.filter((finding) => finding.path === path);
    view += section(`Dependencies · ${shown(path)}`);
    for (const finding of found) {
      for (const name of namesIn(finding)) {
        const version = versions.get(name)?.join("; ");
        view += `  ${OPS.added} ${bold(shown(name))}${version === undefined ? "" : ` ${shown(version)}`}\n`;
      }
      view += `      ${dim(shown(finding.why))}\n`;
    }
    view += `      ${cyan("Check:")} ${wrapped(found[0]?.verify ?? "", 13)}\n`;
  }

  // Each file with a refused or held finding, refused ones first.
  const byPath = Map.groupBy<string, RefusedFinding | ShownFinding>(
    [...refused, ...others],
    ({ path }) => path,
  );
  for (const [path, found] of byPath) {
    view += section(shown(path));
    for (const finding of found) {
      const label = "fix" in finding ? refusal : rule;
      view += `  ${label(shown(finding.rule))}  ${wrapped(shown(finding.why), finding.rule.length + 4)}\n`;
    }
    for (const fix of new Set(
      found.flatMap((finding) => ("fix" in finding ? [finding.fix] : [])),
    )) {
      view += `  ${paint("31", "Fix:")} ${wrapped(fix, 7)}\n`;
    }
    for (const verify of new Set(
      found.flatMap((finding) => ("verify" in finding ? [finding.verify] : [])),
    )) {
      view += `  ${cyan("Check:")} ${wrapped(verify, 9)}\n`;
    }
    const diff = diffs.get(path);
    view += diff === undefined ? "" : `\n${coloredDiff(diff, "  ")}\n`;
  }

  const rest = files.filter(({ path }) => !byPath.has(path));
  if (rest.length > 0) {
    view += section(`Everything else (${plural(rest.length, "file")})`);
    view += rest
      .map(
        ({ path }) =>
          `  ${shown(path)}${described.has(path) ? `  ${dim("(its raw diff, policy included)")}` : ""}\n`,
      )
      .join("");
    for (const { path } of rest) {
      view += `\n${coloredDiff(diffs.get(path) ?? "", "")}\n`;
    }
  }
  return view;
};
