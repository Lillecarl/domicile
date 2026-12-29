/**
 * What `approve` shows of a pull request's findings, in color for `less -R`:
 * first what fails whatever is signed, if anything; then each permission the
 * signature covers, with the package that has it and its changed lines
 * (./signing-items); then every file's diff, those held first, so nothing the
 * list leaves out goes unseen.
 */
import type { ChangedFile } from "./changed-file";
import { headerOf } from "./diff-lines";
import type { Finding } from "./finding";
import { packageOf } from "./package-of";
import type { PackagePolicyChanges } from "./policy-changes";
import type { runCommand } from "./run-command";
import type { ItemLine, SigningItem, TextAt } from "./signing-items";
import { dependencyNames, signingItems } from "./signing-items";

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
  // One a file, two in a row for one that became a link, or back.
  const chunks = [
    ...Map.groupBy(
      diff.split(/(?<=\n)(?=diff --git )/u).filter((chunk) => chunk !== ""),
      (chunk) => chunk.split("\n", 1)[0],
    ).values(),
  ].map((same) => same.join(""));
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

/** The widest row of a list, which an 80-column terminal shows as one. */
const ROW = 78;

/**
 * `text` of the pull request's as rows after `lead`, each under it behind a
 * gutter, so what wraps can't pass for a row of the view's own.
 */
const folded = (lead: string, text: string, codes = ""): string => {
  const width = Bun.stringWidth(lead);
  const rows: string[] = [];
  let row = "";
  let used = 0;
  for (const character of shownLine(text)) {
    const size = Bun.stringWidth(character);
    if (used + size > ROW - width) {
      // At the last space, if the row stays more than half full.
      const space = row.lastIndexOf(" ") + 1;
      const end = space > row.length / 2 ? space : row.length;
      rows.push(row.slice(0, end));
      row = row.slice(end);
      used = Bun.stringWidth(row);
    }
    row += character;
    used += size;
  }
  rows.push(row);
  return rows
    .map((part, index) => {
      const whole = `${index === 0 ? lead : `${" ".repeat(width - 2)}│ `}${part}`;
      return codes === "" ? whole : paint(codes, whole);
    })
    .join("\n");
};

/** A line of an item, with its number, in its sign's color. */
const itemLine = ({ line, sign, text }: ItemLine, width: number): string =>
  folded(
    `      ${(line === undefined ? "" : String(line)).padStart(width)} ${sign === "-" ? "−" : sign} `,
    text,
    { " ": "", "-": "31", "+": "32" }[sign],
  );

/** A permission, the package that has it, and its lines, by file. */
const itemText = (
  { comments, parts, permission, root, status }: SigningItem,
  packageName: string | undefined,
): string => {
  const width = parts
    .flatMap(({ lines }) => lines)
    .reduce(
      (widest, { line }) =>
        Math.max(widest, line === undefined ? 0 : String(line).length),
      0,
    );
  const below = (count: number, one: string) =>
    dim(`${plural(count, one)} in the full diff below`);
  return [
    folded("  ", permission, "1"),
    folded("  ", packageName ?? root, "36"),
    `  ${rule(status)}`,
    ...parts.flatMap(({ lines, more = 0, path }) => [
      ...(path === undefined ? [] : [folded("    ", path)]),
      ...lines.map((line) => itemLine(line, width)),
      ...(more === 0 ? [] : [`      ${below(more, "more changed line")}`]),
    ]),
    ...(comments === 0
      ? []
      : [`    ${below(comments, "comment or blank line")}`]),
    "",
  ].join("\n");
};

const plural = (count: number, one: string): string =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

/** The view `approve` pages through before you sign. */
export const approveView = async ({
  base,
  changes,
  files,
  findings,
  head,
  packages,
  refused,
  run,
}: {
  readonly base: string;
  readonly changes: readonly PackagePolicyChanges[];
  readonly files: readonly ChangedFile[];
  readonly findings: readonly Finding[];
  readonly head: string;
  /** Each package's name, by its root. */
  readonly packages: ReadonlyMap<string, string>;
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
  const wholeDiffs = new Map(diffs);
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
  let view = "";
  if (refused.length > 0) {
    const refusedWidth = Math.max(...refused.map(({ rule }) => rule.length));
    view += section(
      `What fails whatever you sign (${plural(refused.length, "problem")})`,
    );
    view += refused
      .map(
        (finding) =>
          `${folded(`  ${refusal(shownLine(finding.rule).padEnd(refusedWidth))}  `, finding.path)}\n`,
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
  const oldPaths = new Map(
    files.map(({ oldPath, path }) => [path, oldPath ?? path]),
  );
  const textAt: TextAt = (side, path) => {
    const at = side === "after" ? path : (oldPaths.get(path) ?? path);
    const missing = side === "after" ? "deleted" : "new";
    // Not there on that side, or a submodule, which has no text.
    return new RegExp(
      `^(?:${missing} file mode |(?:index \\S+|[a-z ]+ mode) 160000$)`,
      "mu",
    ).test(headerOf(wholeDiffs.get(at) ?? ""))
      ? Promise.resolve("")
      : run(["git", "show", `${side === "after" ? head : base}:${at}`]);
  };
  const versions = new Map(
    await Promise.all(
      findings
        .filter((finding) => dependencyNames(finding) !== undefined)
        .map(
          async ({ path }) =>
            [path, versionsIn(path, await textAt("after", path))] as const,
        ),
    ),
  );
  const roots = [...packages.keys()];
  const items = await signingItems({
    changes,
    diffs: diffsByAnyPath,
    findings,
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
    rootOf: (path) => packageOf(path, roots),
    textAt,
    versions: (path, name) => versions.get(path)?.get(name)?.join("; "),
  });
  if (items.length > 0) {
    view += section(`You're signing for ${plural(items.length, "permission")}`);
    view += items
      .map((item) => itemText(item, packages.get(item.root)))
      .join("\n");
  }

  // Each file with a refused finding, with how to fix it.
  const byPath = Map.groupBy(refused, ({ path }) => path);
  for (const [path, found] of byPath) {
    view += section("Fix before signing");
    view += `${folded("  ", path)}\n`;
    for (const finding of found) {
      view += `  ${refusal(shown(finding.rule))}  ${wrapped(shown(finding.why), finding.rule.length + 4)}\n`;
    }
    for (const fix of new Set(found.map(({ fix }) => fix))) {
      view += `  ${paint("31", "Fix:")} ${wrapped(fix, 7)}\n`;
    }
    const diff = diffs.get(path);
    view += diff === undefined ? "" : `\n${coloredDiff(diff, "  ")}\n`;
  }

  // By the diffs' paths, so where a file shown whole moved from is here too.
  const held = new Set(findings.map(({ path }) => path));
  const rest = [...diffs.keys()]
    .filter((path) => !byPath.has(path))
    .toSorted((a, b) => Number(held.has(b)) - Number(held.has(a)));
  if (rest.length > 0) {
    view += section(`Full diff (${plural(rest.length, "file")})`);
    view += rest.map((path) => `${folded("  ", path)}\n`).join("");
    for (const path of rest) {
      view += `\n${coloredDiff(diffs.get(path) ?? "", "")}\n`;
    }
  }
  return view;
};
