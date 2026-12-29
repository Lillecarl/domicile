/**
 * What an approval signs, as `approve` lists it first: each permission, the
 * package that has it, whether it is new, and the lines that use it. Every
 * held finding is in one of these, but none decides what is held or signed.
 */
import { z } from "zod";

import type { CodeLayout } from "./code-layout";
import { codeLayout } from "./code-layout";
import type { DiffLine } from "./diff-lines";
import { diffLines, headerOf, TELLING, uncountable } from "./diff-lines";
import type { Finding } from "./finding";
import type { PackagePolicyChanges, PolicyChange } from "./policy-changes";
import type { SensitiveKind } from "./sensitive-paths";
import { KINDS, sensitiveKindOf } from "./sensitive-paths";
import { isCodeList } from "./use";

/** Whether the package gains the permission, or how what it had changed. */
const STATUSES = [
  "new permission",
  "new file that uses this permission",
  "changed permission",
  "changed code that uses this permission",
  "reworded reason",
] as const;
type Status = (typeof STATUSES)[number];

/** A line under an item: of a diff, of code the change left alone, or a note. */
export type ItemLine = {
  readonly sign: "+" | "-" | " ";
  readonly text: string;
  readonly line?: number;
};

/** A file's lines, or with no path, what no line of code says. */
type Part = {
  readonly path?: string;
  readonly lines: readonly ItemLine[];
  /** How many of its changed lines `lines` leaves to the full diff. */
  readonly more?: number;
  /** Its changed lines of code, and how many more are comments or blank. */
  readonly changed?: {
    readonly code: readonly DiffLine[];
    readonly comments: number;
  };
};

/** A file's text before or after the change; empty on a side it isn't on. */
export type TextAt = (
  side: "after" | "before",
  path: string,
) => Promise<string>;

export type SigningItem = {
  readonly permission: string;
  readonly root: string;
  readonly status: Status;
  readonly parts: readonly Part[];
  /** How many comment and blank lines it leaves to the full diff. */
  readonly comments: number;
};

/**
 * What each rule but `sensitive-path` holds, and whether it is new. README.md
 * lists the same rules.
 */
export const RULES: Readonly<Record<string, readonly [string, Status]>> = {
  "build-script": [
    "Run code while building",
    "changed code that uses this permission",
  ],
  "crate-rename": ["Use a crate under another name", "new permission"],
  "dynamic-code": [
    "Run code from a string",
    "changed code that uses this permission",
  ],
  "engine-footprint": ["Edit more of Chromium's directories", "new permission"],
  "engine-network": [
    "Change Chromium's network, sync, crash, metrics or update code",
    "changed code that uses this permission",
  ],
  "engine-patch-code": [
    "Change Chromium code the gate can't clear",
    "changed code that uses this permission",
  ],
  "engine-pin": ["Go back to an older Chromium", "changed permission"],
  "file-write": ["Write files in a new place", "new permission"],
  "flake-input": ["Use a Nix input", "changed permission"],
  "install-script": ["Run a script on install", "new permission"],
  "new-dependency": ["Install a dependency", "new permission"],
  "new-library": [
    "Use a library that reaches past the desktop's own code",
    "new permission",
  ],
  "nix-fetch": ["Download a file in a Nix build", "new permission"],
  "uncounted-install": [
    "Install test code where shipped code can load it",
    "new permission",
  ],
};

/** A code list's permission, plainer than its policy title. */
const CODE_LISTS: Readonly<Record<string, string>> = {
  exposesHost: "Give code it runs full access to the computer",
  loadsCode: "Load code chosen at run time",
  native: "Run native code",
  patchesShared: "Change built-ins every file shares",
  reflection: "Reach a prototype, constructor or stack frame",
};

/** The lines an item lists before it keeps only the telling ones. */
const LIMIT = 40;

/** The kinds whose every changed line counts, so all are listed. */
const WHOLE: ReadonlySet<SensitiveKind> = new Set([
  "enforcement",
  "engine-checks",
  "host-power",
  "package",
  "signing-tools",
]);

/** A line that writes a file, or names a pipeline's elements or addresses. */
const OWN_TELLING: Readonly<Record<string, RegExp>> = {
  "file-write": /\bfs::|\bFile::|OpenOptions|[wW]rite|rename|symlink|copy/u,
  pipelines:
    /\bparse::|ElementFactory|[a-z](?:src|sink|bin)\b(?!\()|\blocation\b|\buri\b| ! /u,
};

const GRANTS = z.array(z.object({ key: z.string(), op: z.string() }));
const NAMES = z.array(z.string());
const ORIGINS = z.object({ origins: NAMES });
const PATCHED = z.looseObject({ target: z.string() });

/** Everything an approval of `findings` signs, new permissions first. */
export const signingItems = async ({
  changes,
  diffs,
  findings,
  otherPath,
  rootOf,
  textAt,
  versions,
}: {
  readonly changes: readonly PackagePolicyChanges[];
  readonly diffs: ReadonlyMap<string, string>;
  /** Those a signature passes. */
  readonly findings: readonly Finding[];
  /** A moved file's other path, by either. */
  readonly otherPath: ReadonlyMap<string, string>;
  /** The package a file is in. */
  readonly rootOf: (path: string) => string;
  readonly textAt: TextAt;
  /** What a lockfile installs a dependency as. */
  readonly versions: (path: string, name: string) => string | undefined;
}): Promise<SigningItem[]> => {
  const sources = sourcesOf(diffs, textAt);
  const items: SigningItem[] = [];
  for (const finding of findings) {
    const { path } = finding;
    const policy = changes.find((change) => change.path === path);
    const isGrant =
      finding.rule === "sensitive-path" &&
      (subjectOf(GRANTS, finding)?.length ?? 0) > 0;
    const granted =
      isGrant && policy !== undefined ? await policyItems(sources, policy) : [];
    const names = dependencyNames(finding);
    if (granted.length > 0) {
      items.push(...granted);
    } else if (names === undefined) {
      items.push(
        await findingItem(
          sources,
          finding,
          diffs.get(path) ?? "",
          otherPath.get(path),
          rootOf(path),
        ),
      );
    } else {
      items.push({
        comments: 0,
        parts: [
          {
            lines: names.map((name) => ({
              sign: "+",
              text: `${name} ${versions(path, name) ?? ""}`.trim(),
            })),
            path,
          },
        ],
        permission: "Install a dependency",
        root: rootOf(path),
        status: "new permission",
      });
    }
  }
  return merged(items);
};

/** A finding's subject, if it reads as `schema`. */
const subjectOf = <T>(
  schema: z.ZodType<T>,
  { subject }: Finding,
): T | undefined => {
  try {
    return schema.safeParse(JSON.parse(subject ?? "")).data;
  } catch {
    return undefined;
  }
};

/** The names a new-dependency finding lists, none for a removed lockfile. */
export const dependencyNames = (finding: Finding): string[] | undefined =>
  finding.rule === "new-dependency" ? subjectOf(NAMES, finding) : undefined;

/**
 * The line numbers of `text`, in runs, that hold the code `entry`: a code
 * list's entry, which is the code with its whitespace collapsed.
 */
export const spansOf = (text: string, entry: string): number[][] => {
  const wanted = entry.replace(/\s+/gu, "");
  // The text without its whitespace, and the line each character was on.
  let bare = "";
  const lineAt: number[] = [];
  let line = 1;
  for (const part of text.match(/\s|\S+/gu) ?? []) {
    if (/\s/u.test(part)) {
      line += part === "\n" ? 1 : 0;
    } else {
      bare += part;
      for (const _ of Array.from({ length: part.length })) {
        lineAt.push(line);
      }
    }
  }
  const spans: number[][] = [];
  for (
    let at = wanted === "" ? -1 : bare.indexOf(wanted);
    at !== -1;
    at = bare.indexOf(wanted, at + wanted.length)
  ) {
    const first = lineAt[at] ?? 1;
    const last = lineAt[at + wanted.length - 1] ?? first;
    spans.push(through(first, last));
  }
  return spans;
};

/** "May start x" as "Start x", and "Lets x" as "Let x". */
const permissionOf = (change: PolicyChange): string => {
  const own = isCodeList(change.key) ? CODE_LISTS[change.key] : undefined;
  const may =
    own ??
    (change.may ?? change.title)
      .replace(/^May /u, "")
      .replace(/^Lets /u, "Let ");
  return `${may.slice(0, 1).toUpperCase()}${may.slice(1)}`;
};

const statusOf = (change: PolicyChange, replaces: boolean): Status => {
  if (change.rewords === true) {
    return "reworded reason";
  } else if (replaces || change.files !== undefined) {
    return "changed code that uses this permission";
  } else {
    return change.op === "added" ? "new permission" : "changed permission";
  }
};

/** A why's sentences the change took out, then those it put in. */
const rewording = ({ was = "", why = "" }: PolicyChange): ItemLine[] => {
  const sentences = (text: string) => text.split(/(?<=[.!?])\s+/u);
  const only = (text: string, other: string) => {
    const others = new Set(sentences(other));
    return sentences(text).filter((sentence) => !others.has(sentence));
  };
  const [gone, come] = [only(was, why), only(why, was)];
  // Sentences only moved or spaced otherwise: all of it.
  const [old, fresh] =
    gone.length === 0 && come.length === 0 ? [[was], [why]] : [gone, come];
  return [
    ...old.map((text) => ({ sign: "-" as const, text })),
    ...fresh.map((text) => ({ sign: "+" as const, text })),
  ];
};

/** Each file's changed lines and layout, read once. */
type Sources = {
  readonly layoutOf: (
    side: "after" | "before",
    path: string,
  ) => Promise<CodeLayout>;
  readonly linesOf: (path: string) => readonly DiffLine[];
  readonly textAt: TextAt;
};

const sourcesOf = (
  diffs: ReadonlyMap<string, string>,
  textAt: TextAt,
): Sources => {
  const lines = new Map<string, readonly DiffLine[]>();
  const layouts = new Map<string, Promise<CodeLayout>>();
  const texts = new Map<string, Promise<string>>();
  const read: TextAt = (side, path) => {
    const key = `${side} ${path}`;
    const text = texts.get(key) ?? textAt(side, path);
    texts.set(key, text);
    return text;
  };
  return {
    layoutOf: (side, path) => {
      const key = `${side} ${path}`;
      const layout =
        layouts.get(key) ??
        read(side, path).then((text) => codeLayout(path, text));
      layouts.set(key, layout);
      return layout;
    },
    linesOf: (path) => {
      const changed = lines.get(path) ?? diffLines(diffs.get(path) ?? "");
      lines.set(path, changed);
      return changed;
    },
    textAt: read,
  };
};

/** `numbers` of `path` after the change, added ones marked. */
const linesAt = (
  { linesOf }: Sources,
  path: string,
  text: string,
  numbers: readonly number[],
): ItemLine[] => {
  const added = new Set(
    linesOf(path).flatMap(({ line, sign }) => (sign === "+" ? [line] : [])),
  );
  const lines = text.split("\n");
  return [...new Set(numbers)].map((line) => ({
    line,
    sign: added.has(line) ? "+" : " ",
    text: lines[line - 1] ?? "",
  }));
};

/** The numbers from `first` to `last`. */
const through = (first: number, last: number): number[] =>
  Array.from({ length: last - first + 1 }, (_, index) => first + index);

/** Where the package's code uses what an entry added or changed allows. */
const usesOf = (
  sources: Sources,
  root: string,
  change: PolicyChange,
): Promise<Part[]> => {
  const code =
    isCodeList(change.key) || change.key === "globals"
      ? change.entry
      : undefined;
  // Of an entry whose files changed, only those it now uses more.
  const more = change.files
    ?.filter(({ is = 0, was = 0 }) => is > was)
    .map(({ file }) => (root === "." ? file : `${root}/${file}`));
  const places = Map.groupBy(
    (change.where ?? []).filter(
      ({ path }) => more === undefined || more.includes(path),
    ),
    ({ path }) => path,
  );
  return Promise.all(
    [...places].map(async ([path, found]) => {
      const text = await sources.textAt("after", path);
      const spans = code === undefined ? [] : spansOf(text, code);
      const { callEnds } = await sources.layoutOf("after", path);
      return {
        lines: linesAt(
          sources,
          path,
          text,
          spans.length > 0
            ? spans.flat()
            : found.flatMap(({ line }) =>
                line === undefined
                  ? []
                  : through(line, callEnds.get(line) ?? line),
              ),
        ),
        path,
      };
    }),
  );
};

/**
 * The changed lines of an entry whose code replaced another's, `removed`, in
 * the same place of a file; `undefined` when it is elsewhere, so new.
 */
const replacing = async (
  { linesOf, textAt }: Sources,
  parts: readonly Part[],
  removed: PolicyChange,
): Promise<Part[] | undefined> => {
  const replaced = await Promise.all(
    parts.map(async ({ lines, path = "" }): Promise<Part | undefined> => {
      const old = new Set(
        spansOf(await textAt("before", path), removed.entry ?? "").flat(),
      );
      const now = new Set(lines.map(({ line }) => line));
      const changed = linesOf(path).filter(({ line, sign }) =>
        (sign === "-" ? old : now).has(line),
      );
      const hunks = (wanted: "+" | "-") =>
        changed.filter(({ sign }) => sign === wanted).map(({ hunk }) => hunk);
      const gone = new Set(hunks("-"));
      const isElsewhere =
        gone.size > 0
          ? hunks("+").some((hunk) => !gone.has(hunk))
          : hunks("+").length === now.size;
      return old.size === 0 || changed.length === 0 || isElsewhere
        ? undefined
        : { lines: changed, path };
    }),
  );
  return replaced.includes(undefined)
    ? undefined
    : replaced.filter((part) => part !== undefined);
};

/** What an entry allows, in words: for one no line of code shows. */
const saying = (change: PolicyChange): Part => {
  const { entry, files, key, op, rewords, title } = change;
  const [sign, text]: [ItemLine["sign"], string] =
    // The permission says the rest.
    entry !== undefined && (rewords || (op === "added" && key !== "files"))
      ? [op === "added" ? "+" : " ", entry]
      : ["+", entry === undefined ? title : `${entry}: ${title}`];
  return {
    lines:
      files === undefined
        ? [{ sign, text }]
        : [
            ...(entry === undefined
              ? []
              : [{ sign: " " as const, text: entry }]),
            ...files.map(({ file, is = 0, was = 0 }) => ({
              sign: " " as const,
              text: `${file}: ${was} → ${is} uses`,
            })),
          ],
  };
};

/** The items of one package's policy changes. */
const policyItems = async (
  sources: Sources,
  { changes, root }: PackagePolicyChanges,
): Promise<SigningItem[]> => {
  const removed = changes.filter(({ op }) => op === "removed");
  const items: SigningItem[] = [];
  // A removal or a narrowing grants nothing, so neither is signed.
  for (const change of changes.filter(
    ({ narrows, op }) => op !== "removed" && narrows !== true,
  )) {
    let parts =
      change.rewords === true
        ? [{ lines: rewording(change) }]
        : await usesOf(sources, root, change);
    let replaces = false;
    if (change.op === "added" && isCodeList(change.key) && parts.length > 0) {
      for (const [index, old] of removed.entries()) {
        const changed =
          old.key === change.key
            ? await replacing(sources, parts, old)
            : undefined;
        if (changed !== undefined) {
          parts = changed;
          replaces = true;
          removed.splice(index, 1);
          break;
        }
      }
    }
    // An address, file or dependency is what is allowed, so it always shows.
    const named = ["dependencies", "endpoints", "files"].includes(change.key);
    if (named || parts.every(({ lines }) => lines.length === 0)) {
      parts = [saying(change), ...parts];
    }
    items.push({
      comments: 0,
      parts,
      permission: permissionOf(change),
      root,
      status: statusOf(change, replaces),
    });
  }
  return items;
};

/** How a line an engine patch's finding judged reads, by what it is under. */
const signOf = (key: string): ItemLine["sign"] => {
  if (key === "removed" || key === "dropped") {
    return "-";
  } else {
    // A hunk's lines have their own sign.
    return key === "hunks" ? " " : "+";
  }
};

/** The rules whose subject lists the names that are new. */
const NAMING: ReadonlySet<string> = new Set([
  "engine-footprint",
  "new-library",
  "uncounted-install",
]);

/** What a finding judged before and after: each a list, a table or nothing. */
const PAIR = z.tuple([z.unknown(), z.unknown()]);

/** The entries a finding's subject takes out, then those it puts in. */
const changeOf = (
  pair: z.infer<typeof PAIR> | undefined,
): ItemLine[] | undefined => {
  const [was = [], is = []] = (pair ?? []).map((value) =>
    typeof value === "object" && value !== null
      ? (Array.isArray(value) ? value : Object.entries(value)).map((entry) =>
          typeof entry === "string" ? entry : JSON.stringify(entry),
        )
      : [],
  );
  const lines = [
    ...was
      .filter((text) => !is.includes(text))
      .map((text) => ({ sign: "-" as const, text })),
    ...is
      .filter((text) => !was.includes(text))
      .map((text) => ({ sign: "+" as const, text })),
  ];
  return lines.length === 0 ? undefined : lines;
};

/** What a finding judged, where its file's diff doesn't show it plainly. */
const judgedOf = (finding: Finding): ItemLine[] | undefined => {
  if (finding.rule === "engine-patch-code") {
    const { target, ...judged } = subjectOf(PATCHED, finding) ?? {};
    const lines = Object.entries(judged).flatMap(([key, values]) =>
      (NAMES.safeParse(values).data ?? [])
        .flatMap((value) => value.split("\n"))
        .map((text): ItemLine => ({ sign: signOf(key), text })),
    );
    return target === undefined || lines.length === 0
      ? undefined
      : [{ sign: " ", text: target }, ...lines];
  } else if (finding.rule === "install-script") {
    return changeOf(subjectOf(PAIR, finding));
  } else {
    const names =
      subjectOf(ORIGINS, finding)?.origins ??
      (NAMING.has(finding.rule) ? subjectOf(NAMES, finding) : undefined);
    return names?.map((text) => ({ sign: "+", text }));
  }
};

/** The names an engine line is held for, which only its why lists. */
const namedIn = ({ rule, why }: Finding): string[] =>
  rule === "sensitive-path"
    ? [...why.matchAll(/It names (.+?): /gu)].flatMap(([, names = ""]) =>
        names.split(", "),
      )
    : [];

/** What a finding's code may do, and whether that is new. */
const held = (
  finding: Finding,
  kind: SensitiveKind | undefined,
  names: readonly string[],
  isNew: boolean,
): readonly [string, Status] => {
  const { path, rule } = finding;
  const uses = isNew
    ? "new file that uses this permission"
    : "changed code that uses this permission";
  if (rule !== "sensitive-path") {
    const [permission, status] = RULES[rule] ?? [rule, "changed permission"];
    return [permission, isNew && status !== "new permission" ? uses : status];
  } else if (subjectOf(ORIGINS, finding) !== undefined) {
    return ["Let a shell's page reach an address", "new permission"];
  } else if (kind !== undefined) {
    return [KINDS[kind], uses];
  } else if (names.length > 0) {
    return [`Use ${names.join(", ")} in the engine`, uses];
  } else {
    return /\.(?:idl|mojom)$/u.test(path)
      ? ["Choose who reaches an engine interface", "changed permission"]
      : [KINDS["build-config"], uses];
  }
};

/** The lines of `code` an item lists: all, or past `LIMIT` the telling ones. */
const listedOf = (
  code: readonly DiffLine[],
  kind: SensitiveKind | undefined,
  rule: string,
  names: readonly string[],
): readonly DiffLine[] => {
  if (code.length <= LIMIT || (kind !== undefined && WHOLE.has(kind))) {
    return code;
  } else {
    const telling = code.filter(({ text }) =>
      names.length > 0
        ? names.some((name) => text.includes(name))
        : [...TELLING, OWN_TELLING[kind ?? rule]].some((test) =>
            test?.test(text),
          ),
    );
    return (telling.length > 0 ? telling : code).slice(0, LIMIT);
  }
};

/** The text of each line on `side` that holds only a comment, by its number. */
const asideAt = async (
  { layoutOf, textAt }: Sources,
  side: "after" | "before",
  path: string,
  changed: readonly DiffLine[],
): Promise<Map<number, string>> => {
  if (changed.some(({ sign }) => sign === (side === "after" ? "+" : "-"))) {
    const lines = (await textAt(side, path)).split("\n");
    const { aside } = await layoutOf(side, path);
    return new Map([...aside].map((line) => [line, lines[line - 1] ?? ""]));
  } else {
    return new Map();
  }
};

/** The item of one finding that no policy entry shows. */
const findingItem = async (
  sources: Sources,
  finding: Finding,
  diff: string,
  otherPath: string | undefined,
  root: string,
): Promise<SigningItem> => {
  const { path, rule } = finding;
  const kind =
    rule === "sensitive-path"
      ? sensitiveKindOf(path, ...(otherPath === undefined ? [] : [otherPath]))
      : undefined;
  const names = kind === undefined ? namedIn(finding) : [];
  const [permission, status] = held(
    finding,
    kind,
    names,
    otherPath === undefined && /^new file mode /mu.test(headerOf(diff)),
  );
  const judged = judgedOf(finding);
  const read = sources.linesOf(path);
  const asides = {
    "-": await asideAt(sources, "before", path, read),
    "+": await asideAt(sources, "after", path, read),
  };
  const code = read.filter(
    ({ line, sign, text }) => asides[sign].get(line) !== text,
  );
  const listed = listedOf(code, kind, rule, names);
  const note = (text: string): ItemLine => ({ sign: " ", text });
  const notes = [
    ...(uncountable(diff)
      ? [note("moved, deleted, binary or its mode changed: see its diff below")]
      : []),
    ...(code.length === 0 && read.length > 0
      ? [note("only comments or blank lines changed")]
      : []),
  ];
  return {
    comments: 0,
    parts: [
      {
        changed: { code, comments: read.length - code.length },
        lines: judged ?? [...notes, ...listed],
        path,
      },
    ],
    permission,
    root,
    status,
  };
};

/**
 * `parts` with each file once, and each of its numbered lines, with how many
 * of its changed lines aren't among them.
 */
const byFile = (parts: readonly Part[]): Part[] =>
  [...Map.groupBy(parts, ({ path }) => path)].map(([path, same]) => {
    const keyOf = ({ line, sign }: ItemLine) => `${sign}${line}`;
    const seen = new Set<string>();
    const lines = same
      .flatMap((part) => part.lines)
      .filter((line) => {
        const isRepeated = line.line !== undefined && seen.has(keyOf(line));
        seen.add(keyOf(line));
        return !isRepeated;
      });
    // Findings on one file each read the same diff.
    const changed = same.find((part) => part.changed !== undefined)?.changed;
    return {
      ...(changed === undefined ? {} : { changed }),
      ...(path === undefined ? {} : { path }),
      lines,
      more: (changed?.code ?? []).filter((line) => !seen.has(keyOf(line)))
        .length,
    };
  });

/** Items of the same permission, package and status as one. */
const merged = (items: readonly SigningItem[]): SigningItem[] =>
  [
    ...Map.groupBy(items, ({ permission, root, status }) =>
      JSON.stringify([permission, root, status]),
    ).values(),
  ]
    .flatMap((same) => {
      const [first] = same;
      const parts = byFile(same.flatMap((item) => item.parts));
      return first === undefined
        ? []
        : [
            {
              ...first,
              comments: parts.reduce(
                (sum, { changed }) => sum + (changed?.comments ?? 0),
                0,
              ),
              parts,
            },
          ];
    })
    .toSorted(
      (a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status),
    );
