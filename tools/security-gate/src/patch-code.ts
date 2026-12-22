/**
 * What the engine's patch series adds to Chromium. `git am` applies each
 * patch to the Chromium tree the engine builds on crux, so the code a patch
 * adds ships in the engine, and a build script it edits runs on crux. The
 * readers see only files in this repository, so the code inside a patch is
 * read here, file by file, the way `git apply` reads it.
 */
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChangedContent } from "./changed-content";
import type { ChangedFile } from "./changed-file";
import type { Finding } from "./finding";
import { HIDDEN } from "./hidden-text";
import { runCommand } from "./run-command";
import { GRIT_CONDITION } from "./unreadable-code";
import { CPP, GN, RUST, SCRIPT } from "./use";
import { readerOf } from "./uses";

/** The languages the gate parses in a Chromium file. */
const KNOWN_LANGUAGE = [SCRIPT, RUST, CPP, GN];

/** The series' patches: regular `.patch` files at the top of `patches/`. */
export const SERIES = new Bun.Glob("platform/core/engine/patches/*.patch");

const PATCHES = "platform/core/engine/patches/";

/**
 * Holds anything under `patches/` other than a top-level `.patch` file.
 * `build/apply.sh` hands `git am` whatever `find patches -name '*.patch'`
 * lists, and `git am` reads a directory by that name as a Maildir
 * (`0300-x.patch/cur/1`), so a patch can hide below one.
 */
export const seriesLayoutFindings = (
  files: readonly ChangedFile[],
): Finding[] =>
  files
    .flatMap(({ oldPath, path }) => [
      path,
      ...(oldPath === undefined ? [] : [oldPath]),
    ])
    .filter((path) => path.startsWith(PATCHES) && !SERIES.match(path))
    .map((path) => ({
      path,
      rule: "engine-patch-code",
      why: "It is in the engine's patch series but is not a top-level .patch file, which git am may still apply (a .patch directory is read as a Maildir).",
    }));

/**
 * The patch text `git am` applies from mail `text`: each message split out
 * with `git mailsplit` and decoded with `git mailinfo`, as `git am` does,
 * so a quoted-printable, base64 or format=flowed body is read as the diff
 * it decodes to, not as its encoding.
 */
export const mailedPatch = async (text: string): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), "gate-patch-"));
  try {
    const mail = join(directory, "mail");
    const split = join(directory, "split");
    await writeFile(mail, text);
    await mkdir(split);
    await runCommand(["git", "mailsplit", `-o${split}`, mail]);
    const messages = await readdir(split);
    // Each patch in the series is one commit. git am reads each message on
    // its own (skipping some, and guessing -p afresh), so a file of several
    // isn't read as one text: it is held.
    if (messages.length !== 1) {
      return UNREADABLE;
    }
    const patch = join(directory, "patch");
    // `git am --keep-non-patch` runs mailinfo with -b; -u re-encodes to UTF-8.
    await runCommand(
      ["git", "mailinfo", "-b", "-u", join(directory, "msg"), patch],
      await readFile(join(split, messages[0] ?? ""), "utf8"),
    );
    const decoded = await readFile(patch, "utf8");
    // Git ends a name at a NUL or a carriage return, and compilers end a
    // line at a lone carriage return, where the gate reads on: no series
    // patch has a control character but a tab, so one is held.
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the point.
    return /[\u0000-\u0008\u000b-\u001f\u007f\uFFFD]/u.test(decoded)
      ? UNREADABLE
      : decoded;
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
};

/**
 * `files` with each side's text replaced by the patch `git am` reads from
 * it. A side that isn't an mbox (its first line a `From `), or that `git`
 * can't read as mail, reads as text no diff can be found in, so the change
 * is held as unreadable.
 */
export const decodedSeries = async (
  files: readonly ChangedContent[],
): Promise<ChangedContent[]> =>
  Promise.all(
    files.map(async ({ after, before, path }) => {
      const decode = async (text: string | undefined) => {
        if (text === undefined) {
          return undefined;
        }
        // A side that isn't UTF-8 reached the gate with U+FFFD in place of
        // its bytes, which mailinfo would read as they are (a MIME boundary,
        // say): the series is all UTF-8, so one is held.
        if (!text.startsWith("From ") || text.includes("\uFFFD")) {
          // git am picks the mail format from the first patch's first line:
          // only an mbox (a column-0 `From `) is decoded as mailinfo
          // decodes it here. StGit or HG would read the body another way.
          return UNREADABLE;
        }
        try {
          return await mailedPatch(text);
        } catch {
          return UNREADABLE;
        }
      };
      const [was, is] = await Promise.all([decode(before), decode(after)]);
      return {
        path,
        ...(was === undefined ? {} : { before: was }),
        ...(is === undefined ? {} : { after: is }),
      };
    }),
  );

/** What a side of a patch git can't read as mail reads as: one unparsed file. */
const UNREADABLE = "diff --git ?\n";

/** One file a patch edits, as `git apply` reads it. */
/**
 * A run of added lines next to each other in the patched file, after the
 * lines its hunk shows before it (context and added, not removed).
 */
export type Run = {
  readonly before: readonly string[];
  readonly lines: readonly string[];
};

export type PatchedFile = {
  /** Every path the section names: before and after, and a rename's. */
  readonly paths: readonly string[];
  /** The path the edit ends at. */
  readonly target: string;
  /** Each line a hunk adds, without its `+`. */
  readonly added: readonly string[];
  /** Each line a hunk removes, without its `-`. */
  readonly removed: readonly string[];
  /**
   * Each removed line that a splice on the line above it (as the file was)
   * joins on to: removing it joins that line to the next instead.
   */
  readonly spliced: readonly string[];
  /**
   * The added lines, in runs that are next to each other in the patched
   * file: a context line or another hunk ends a run, since git places each
   * hunk by its context, wherever it is in the patch.
   */
  readonly runs: readonly Run[];
  /**
   * Header lines that change more than text: a mode, a rename or copy, a
   * symlink, a binary file. None of them shows as an added line.
   */
  readonly headers: readonly string[];
};

/**
 * Headers that change a file other than by its text: an executable, symlink
 * or submodule mode, a rename or copy, binary content.
 */
const RISKY_HEADER =
  /^(?:(?:new file |new )mode (?!100644\s*$)|rename |copy |GIT binary patch|(?:Binary )?[Ff]iles )/u;

/** The lines git's apply.c reads in a `diff --git` header (with `---`/`+++`). */
const GIT_HEADER =
  /^(?:(?:old|new) mode |deleted file mode |new file mode |(?:rename|copy) (?:from|to) |rename (?:old|new) |(?:dis)?similarity index |index )/u;

/** A path from a header, without its quoting, timestamp or `a/`/`b/` prefix. */
const headerPath = (raw: string): string | undefined => {
  let path = raw.split("\t")[0]?.trim() ?? "";
  if (path.startsWith('"') && path.endsWith('"')) {
    path = path.slice(1, -1).replace(/\\(.)/gu, "$1");
  }
  if (path === "/dev/null" || path === "") {
    return undefined;
  }
  // `git am` applies with -p1: the first component is dropped.
  const slash = path.indexOf("/");
  return slash === -1 ? path : path.slice(slash + 1);
};

/**
 * Each file the patch text edits. A section starts at `diff --git`, or at a
 * `---`/`+++` pair outside a hunk, which `git apply` also takes. Hunks are
 * read by their line counts, as `git apply` reads them, so a `+` line is an
 * added line only where `git apply` adds it, and every one is found.
 */
/**
 * Ends a line splice the last added line in `added` ends with, where a
 * context line or another hunk comes between it and the next added line: in
 * the patched file the splice joins it to that line, not the next added one,
 * so a `// x \` would otherwise hide the next added line from the reader.
 */
const splitSplice = (added: string[]): void => {
  if (added.at(-1)?.endsWith("\\") === true) {
    added.push("");
  }
};

export const patchedFiles = (text: string): PatchedFile[] => {
  const lines = text.split("\n");
  const files: {
    paths: Set<string>;
    target?: string;
    added: string[];
    removed: string[];
    spliced: string[];
    runs: { before: string[]; lines: string[] }[];
    headers: string[];
    hunked: boolean;
    git: boolean;
  }[] = [];
  let current: (typeof files)[number] | undefined;
  const start = (git = false) => {
    current = {
      added: [],
      git,
      headers: [],
      hunked: false,
      paths: new Set(),
      removed: [],
      runs: [],
      spliced: [],
    };
    files.push(current);
    return current;
  };
  const name = (
    file: (typeof files)[number],
    raw: string,
    isTarget: boolean,
  ) => {
    // Git decodes a quoted name's escapes (`\000` ends it), which the gate
    // doesn't, so a quoted name is held. No series patch has one.
    if (raw.trimStart().startsWith('"')) {
      file.headers.push(`quoted name ${raw}`);
    }
    const path = headerPath(raw);
    if (path !== undefined) {
      file.paths.add(path);
      if (isTarget || file.target === undefined) {
        file.target = path;
      }
    }
  };
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    const git = /^diff --git (\S+|"[^"]*") (\S+|"[^"]*")\s*$/u.exec(line);
    if (git === null && line.startsWith("diff --git ")) {
      // Names the parser can't split (a space in a name): held whole.
      const file = start(true);
      file.target = line;
      file.headers.push(line);
      index += 1;
      continue;
    }
    if (git !== null) {
      const file = start(true);
      name(file, git[1] ?? "", false);
      name(file, git[2] ?? "", true);
      index += 1;
      continue;
    }
    if (
      current?.git === true &&
      !current.hunked &&
      (line.startsWith("--- ") || line.startsWith("+++ "))
    ) {
      // Git reads each header line of a `diff --git` section on its own, in
      // any order, and a `---` or `+++` name replaces the section's, so each
      // is a name of the file (two names are then held).
      name(current, line.slice(4), line.startsWith("+++ "));
      index += 1;
      continue;
    }
    if (
      line.startsWith("--- ") &&
      (lines[index + 1] ?? "").startsWith("+++ ")
    ) {
      // Outside a `diff --git` header, this pair starts a file of its own.
      // Git may guess another -p from such a section for the rest of the
      // patch, and ends its names at a carriage return; no series patch has
      // one, so it is held.
      const file = current !== undefined && !current.hunked ? current : start();
      file.headers.push(`not a diff --git section: ${line}`);
      name(file, line.slice(4), false);
      name(file, (lines[index + 1] ?? "").slice(4), true);
      index += 2;
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/u.exec(line);
    if (hunk !== null) {
      const file = current ?? start();
      file.hunked = true;
      // A hunk with no context after line 1 appends onto a line the file
      // already has, which may lack its newline; no series patch has one.
      if (/^@@ -[1-9]\d*,0 /u.test(line)) {
        file.headers.push(line);
      }
      // A hunk with no context before its first change past line 1: git
      // places it by its trailing context alone, under whatever a line above
      // (an `#include \` say) starts; format-patch never makes one.
      const first = lines[index + 1] ?? "";
      if (
        Number(hunk[1]) > 1 &&
        (first.startsWith("+") || first.startsWith("-"))
      ) {
        file.headers.push(`no leading context: ${line}`);
      }
      let old = Number(hunk[2] ?? "1");
      let added = Number(hunk[3] ?? "1");
      let run: { before: string[]; lines: string[] } | undefined;
      const shown: string[] = [];
      // The line above, as the file was: context or removed.
      let above: string | undefined;
      index += 1;
      while (index < lines.length && (old > 0 || added > 0)) {
        // A backslash with only spaces or tabs after it still splices, in
        // gcc and clang alike (with a warning a pragma can silence).
        const body = (lines[index] ?? "").replace(/\\[ \t]+$/u, "\\");
        if (body.startsWith("+")) {
          file.added.push(body.slice(1));
          if (run === undefined) {
            run = { before: [...shown], lines: [] };
            file.runs.push(run);
          }
          run.lines.push(body.slice(1));
          shown.push(body.slice(1));
          added -= 1;
        } else if (body.startsWith("-")) {
          file.removed.push(body.slice(1));
          if (above !== undefined && /\\\s*$/u.test(above)) {
            file.spliced.push(body.slice(1));
          }
          above = body.slice(1);
          old -= 1;
        } else if (body.startsWith("\\")) {
          // "\ No newline at end of file" joins the line before it to the
          // next, wherever it is; no series patch has one, so it is held.
          file.headers.push(body);
        } else {
          // Context: a space, or an empty line `git apply` reads as one.
          splitSplice(file.added);
          run = undefined;
          shown.push(body.slice(1));
          above = body.slice(1);
          old -= 1;
          added -= 1;
        }
        index += 1;
      }
      splitSplice(file.added);
      continue;
    }
    if (current !== undefined) {
      // Git takes a `\` line after a hunk's last line as part of the hunk:
      // it joins that line to whatever a later hunk adds after it.
      if (line.startsWith("\\")) {
        current.headers.push(line);
      }
      // Any other line ends a `diff --git` header, and one right after the
      // `diff --git` line makes git drop it and read what follows as a
      // traditional patch, guessing -p from it. No series patch has one.
      const last = index === lines.length - 1 && line === "";
      if (current.git && !current.hunked && !last && !GIT_HEADER.test(line)) {
        current.headers.push(`ends the header: ${line}`);
      }
      // Git also reads `rename old`/`rename new` as a rename's names.
      const rename = /^(?:rename|copy) (from|to|old|new) (.*)$/u.exec(line);
      if (rename !== null) {
        // These carry no a/ or b/ prefix.
        current.paths.add(rename[2] ?? "");
        if (rename[1] === "to" || rename[1] === "new") {
          current.target = rename[2] ?? "";
        }
      }
      if (RISKY_HEADER.test(line)) {
        current.headers.push(line);
      }
    }
    index += 1;
  }
  return files.flatMap(
    ({ paths, target, added, removed, spliced, runs, headers }) => {
      if (target === undefined) {
        return [];
      }
      // Two names without a rename or copy: git may edit either (an old name
      // that is a prefix of the new one wins), so the section is held.
      const renamed = headers.some((header) =>
        /^(?:rename|copy) /u.test(header),
      );
      return [
        {
          added,
          headers:
            paths.size > 1 && !renamed
              ? [...headers, `names ${[...paths].join(" ")}`]
              : headers,
          paths: [...paths],
          removed,
          runs,
          spliced,
          target,
        },
      ];
    },
  );
};

/**
 * Where C or C++ lexing stands: in code, a `//` comment, a block comment, a
 * string or character literal, or a raw string with its delimiter.
 */
type Lexed =
  | { readonly in: "code" | "line" | "block" | '"' | "'" }
  | { readonly in: "raw"; readonly delimiter: string };

/** Where lexing `text` from `from` ends, with line splices joined first. */
const lexedTo = (text: string, from: Lexed): Lexed => {
  const code = text.replace(/\\\n/gu, "");
  let state = from;
  for (let at = 0; at < code.length; at++) {
    const char = code[at];
    const next = code[at + 1];
    if (state.in === "line") {
      state = char === "\n" ? { in: "code" } : state;
    } else if (state.in === "block") {
      if (char === "*" && next === "/") {
        state = { in: "code" };
        at++;
      }
    } else if (state.in === '"' || state.in === "'") {
      if (char === "\\") {
        at++;
      } else if (char === state.in || char === "\n") {
        state = { in: "code" };
      }
    } else if (state.in === "raw") {
      const close = `)${state.delimiter}"`;
      if (code.startsWith(close, at)) {
        state = { in: "code" };
        at += close.length - 1;
      }
    } else if (char === "/" && next === "/") {
      state = { in: "line" };
    } else if (char === "/" && next === "*") {
      state = { in: "block" };
      at++;
    } else if (
      char === "'" &&
      /(?:^|[^\w.])\.?\d[\w.']*$/u.test(code.slice(0, at)) &&
      /^\w/u.test(next ?? "")
    ) {
      // A digit separator (`1'000`), inside a number: still code.
    } else if (char === '"' || char === "'") {
      const raw = /(?:^|[^\w])(?:u8|u|U|L)?R$/u.test(code.slice(0, at))
        ? /^"([^()\\\s"]{0,16})\(/u.exec(code.slice(at))
        : null;
      if (raw === null) {
        state = { in: char };
      } else {
        state = { delimiter: raw[1] ?? "", in: "raw" };
        at += raw[0].length - 1;
      }
    }
  }
  return state;
};

/**
 * Each state the lines above `shown` (lines a hunk shows, the run last),
 * which the gate doesn't see, can leave its first line in: plain code;
 * joined to a `//` comment by a splice; inside a block comment `shown`
 * closes; inside a raw string it closes; and, where `literal`, inside a
 * string or character literal.
 */
const startingStates = (shown: string, literal: boolean): readonly Lexed[] => [
  { in: "code" },
  { in: "line" },
  ...(shown.includes("*/") ? [{ in: "block" } as const] : []),
  ...[...shown.matchAll(/\)([^()\\\s"]{0,16})"/gu)].map(
    ([, delimiter]): Lexed => ({ delimiter: delimiter ?? "", in: "raw" }),
  ),
  ...(literal ? (['"', "'"] as const) : []).map(
    (quote): Lexed => ({ in: quote }),
  ),
];

/** `lines`, read from `state`: what puts a reader there, then the lines. */
const readFrom = (state: Lexed, lines: readonly string[]): string[] => {
  const [first = "", ...rest] = lines;
  switch (state.in) {
    case "code":
      return [...lines];
    case "line":
      return [`//${first}`, ...rest];
    case "block":
      return ["/*", ...lines];
    case "raw":
      return [`R"${state.delimiter}(`, ...lines];
    default:
      return [`${state.in}${first}`, ...rest];
  }
};

/**
 * A list entry that names a source file, a generated file or a label: what
 * a `sources`, `deps` or `inputs` list holds. A label's network reach is
 * read from its text alone. No entry starts with `-`: `-include<x>` is one.
 */
const GN_PLAIN_ENTRY =
  /^(?:|#.*|[\])}],?|"(?!-)(?:\*|(?:\/\/|\.\.?\/)?[\w./+-]*:(?:[\w-]+|\*)|\/\/[\w./+-]*|(?:\$\{?(?:root|target)_(?:gen|out)_dir\}?\/)?[\w.][\w./+-]*\.(?:cc|cpp|c|h|hh|hpp|mm|m|rs|py|txt|gn|gni|mojom|idl|proto|grd|grdp|json|json5|html|css|js|ts|png|svg|xtb))",?)\s*(?:#.*)?$/u;

/**
 * A line that starts a GN statement, read with its strings blanked and its
 * comment dropped: an assignment, a statement call, a target or template
 * block, a block's end alone or before `else`. A value call (`rebase_path(`,
 * `filter_include(`) is no statement: it may be a list's entry.
 */
const GN_STATEMENT =
  /^(?:[A-Za-z_][\w.]*\s*[-+]?=(?!=)|(?:if|foreach|template|import|assert|print|forward_variables_from|set_defaults|declare_args|not_needed)\s*\(|[A-Za-z_]\w*\s*\(.*\)\s*\{$|\}$|\}?\s*else\b.*\{$|$)/u;

/**
 * A GN run's uses, read on its own and joined to the lines its hunk shows
 * above it: a run inside a list or expression opened above (`defines = [`,
 * `"//" +`) means what the opener makes it. A run line inside a list or
 * call (seen or not: `_defines = [` feeds `defines` out of view) is held
 * unless it names a source file or a label; one where the hunk shows no
 * opener, unless it also starts a statement: it may be in a `defines`,
 * `cflags`, `libs` or `ldflags` list opened above the hunk.
 */
const gnRunUses = (
  read: NonNullable<ReturnType<typeof readerOf>>,
  target: string,
  run: Run,
): string[] => {
  const joined = minus(
    usesOf(read, target, [...run.before, ...run.lines]),
    usesOf(read, target, run.before),
  );
  // The brackets open at each point, innermost last: what isn't shown
  // closing leaves the stack empty.
  const open: string[] = [];
  const unseen: string[] = [];
  for (const [index, line] of [...run.before, ...run.lines].entries()) {
    const trimmed = line.trim();
    const inside = open.at(-1);
    if (
      index >= run.before.length &&
      !GN_PLAIN_ENTRY.test(trimmed) &&
      (inside === "[" ||
        inside === "(" ||
        // Strings blanked and comments dropped: a `# {` is no block.
        !GN_STATEMENT.test(
          trimmed
            .replace(/"(?:[^"\\\n]|\\.)*"/gu, '""')
            .replace(/#.*/u, "")
            .trim(),
        ))
    ) {
      unseen.push(trimmed);
    }
    const text = line
      .replace(/"(?:[^"\\\n]|\\.)*"/gu, '""')
      .replace(/#.*/u, "");
    for (const char of text) {
      if ("([{".includes(char)) {
        open.push(char);
      } else if (")]}".includes(char)) {
        open.pop();
      }
    }
  }
  return [
    ...usesOf(read, target, run.lines),
    ...joined,
    ...(unseen.length > 0
      ? [`native: added inside a list or expression: ${unseen.join("\n")}`]
      : []),
  ];
};

/**
 * The uses a run of added lines has, read from each state the lines its hunk
 * shows before it can leave it in (see `startingStates`): hunks out of
 * order, two patches to one file, or context ending in a splice or inside a
 * comment can put it somewhere its lines read differently. Only C and C++
 * are lexed so; other runs are read as they stand.
 */
const runUses = (
  read: NonNullable<ReturnType<typeof readerOf>>,
  target: string,
  run: Run,
): string[] => {
  if (GN.test(target)) {
    return gnRunUses(read, target, run);
  }
  if (!CPP.test(target)) {
    // A script's or Rust's run below context could be inside a string or
    // template literal the file opens above it; no series patch has one.
    return [
      ...usesOf(read, target, run.lines),
      ...(run.before.length > 0 && (SCRIPT.test(target) || RUST.test(target))
        ? [`native: added inside its hunk's context: ${run.lines.join("\n")}`]
        : []),
    ];
  }
  const before = run.before.length === 0 ? "" : `${run.before.join("\n")}\n`;
  const shown = `${before}${run.lines.join("\n")}`;
  // Each state the hunk's lines can leave the run in, and, in case the
  // lexing here reads them otherwise than the compiler, each state the run
  // alone could start in. A literal is only read into an added first line,
  // or one a context line's splice joins on to: a string or directive that
  // spliced chain of context starts goes on into the run, so the chain is
  // read with the run too, from every state.
  // The chain runs back to the last shown line that ends in plain code:
  // through splices, and through block comments and raw strings, which
  // continue a directive too (the compiler reads a comment as a space).
  // From each state the context itself can start in but a `//` comment's
  // (a quote's too: the logical line above may be a `#define` whose string
  // the context closes), the earliest.
  const chainFrom = Math.min(
    ...startingStates(before, true)
      .filter((from) => from.in !== "line")
      .map((from) => {
        let at = 0;
        let state = from;
        run.before.forEach((line, index) => {
          state = lexedTo(`${line}\n`, state);
          if (state.in === "code" && !line.endsWith("\\")) {
            at = index + 1;
          }
        });
        return at;
      }),
  );
  const chain = run.before.slice(chainFrom);
  // Every line the hunk shows above the run carries on into the next: what
  // starts that directive, comment or literal is out of view.
  // A run that closes, in code, a comment or raw string it didn't open
  // closes one opened above it: in another hunk, maybe a later one or a
  // later patch's, which git places above it whatever their order.
  const text = run.lines.join("\n");
  const closesAbove =
    run.before.length > 0 &&
    [...text.matchAll(/\*\/|\)[^()\\\s"]{0,16}"/gu)].some((match) => {
      const at = lexedTo(`${before}${text.slice(0, match.index)}`, {
        in: "code",
      }).in;
      // A `*/` anywhere but in a block comment closes one opened above,
      // whatever a quote or `//` before it seems to start.
      return at === "code" || (match[0] === "*/" && at !== "block");
    });
  const unseen =
    run.before.length > 0 && (chainFrom === 0 || closesAbove)
      ? [`native: spliced onto lines above its hunk: ${text}`]
      : [];
  const starts = startingStates(
    shown,
    run.before.length === 0 || chain.length > 0,
  );
  const states = [
    ...starts,
    ...(run.before.length === 0
      ? []
      : starts.map((from) => lexedTo(before, from))),
  ];
  // Read too as the rest of a directive a comment or raw string above
  // carries on: what follows the run's first close of it, in a `#define`.
  const carried = starts.flatMap((from) => {
    let close: string | undefined;
    if (from.in === "block") {
      close = "*/";
    } else if (from.in === "raw") {
      close = `)${from.delimiter}"`;
    }
    if (close === undefined) {
      return [];
    }
    const index = run.lines.findIndex((line) => line.includes(close));
    if (index === -1) {
      return [];
    }
    const line = run.lines[index] ?? "";
    return [
      usesOf(read, target, [
        `#define DOMICILE_GATE_ABOVE(...) ${line.slice(line.indexOf(close) + close.length)}`,
        ...run.lines.slice(index + 1),
      ]),
    ];
  });
  const uses = [
    ...carried,
    ...states.map((state) => usesOf(read, target, readFrom(state, run.lines))),
    ...(chain.length === 0
      ? []
      : starts.map((state) =>
          usesOf(read, target, readFrom(state, [...chain, ...run.lines])),
        )),
  ];
  // Each use as often as the reading that finds it most often.
  return uses.reduce((all, found) => [...all, ...minus(found, all)], unseen);
};

/** Chromium's root build file: it sets which scripts GN may run, and how. */
const ROOT_GN = ".gn";

/** Each line of `lines` not in `less`, as many times as it is not there. */
const minus = (lines: readonly string[], less: readonly string[]): string[] => {
  const left = new Map<string, number>();
  for (const line of less) {
    left.set(line, (left.get(line) ?? 0) + 1);
  }
  return lines.filter((line) => {
    const count = left.get(line) ?? 0;
    left.set(line, count - 1);
    return count <= 0;
  });
};

/**
 * Whether removing `line` from `target` can change how the lines after it
 * read: it opens or closes a comment or a literal that runs on to another
 * line, or ends in a splice. Code a patch adds inside a comment or a string
 * is no use to a reader, and a later patch that removes only what wraps it
 * adds nothing to read, so the code would compile unread. Removing a line
 * from the root `.gn`, which sets what GN may run, is held whatever it is.
 */
const unwraps = (target: string, line: string, added?: string): boolean => {
  if (target === ROOT_GN || /\\\s*$/u.test(line)) {
    return true;
  }
  if (CPP.test(target)) {
    return (
      line.includes("*/") ||
      // What would close a raw string, where the lines the series adds
      // (unknown, any) open one by that delimiter.
      [...line.matchAll(/\)([^()\\\s"]{0,16})"/gu)].some(
        ([, delimiter]) =>
          added === undefined || added.includes(`R"${delimiter}(`),
      ) ||
      lexedTo(`${line}\n`, { in: "code" }).in !== "code"
    );
  }
  if (RUST.test(target)) {
    // Rust's strings run on over lines, and its block comments nest.
    return /\/\*|\*\/|"/u.test(line);
  }
  if (SCRIPT.test(target)) {
    return /\/\*|\*\/|`/u.test(line);
  }
  if (GN.test(target)) {
    // An odd count of quotes leaves a string open.
    return (line.replace(/\\./gu, "").match(/"/gu) ?? []).length % 2 === 1;
  }
  // A file no reader reads: what opens or closes a comment or a string
  // that runs on over lines in the languages Chromium's build reads.
  return /\/\*|\*\/|"""|'''|<!--|-->|R"/u.test(line);
};

/** Why a removed line that `unwraps` is held. */
const UNWRAPS =
  "It removes a line that opens or closes a comment or string, or ends in a splice: code that line wrapped in Chromium would compile unread.";

/** The lines the changed patches newly remove from `target` that `unwraps`. */
const unwrappers = (
  target: string,
  after: { removed: readonly string[] },
  was: { removed: readonly string[] } | undefined,
  added?: string,
): string[] =>
  minus(after.removed, was?.removed ?? []).filter((line) =>
    unwraps(target, line, added),
  );

/**
 * Whether the changed patches newly remove a line that `unwraps`: only then
 * does `patchCodeFindings` need the rest of the series, to see whether a
 * patch adds that line.
 */
export const removesWrappers = (files: readonly ChangedContent[]): boolean => {
  const series = files.filter(({ path }) => SERIES.match(path));
  const before = byTarget(series, "before");
  return [...byTarget(series, "after")].some(
    ([target, after]) =>
      unwrappers(target, after, before.get(target)).length > 0,
  );
};

/** What the changed patches add to each Chromium file, before or after. */
const byTarget = (
  files: readonly ChangedContent[],
  side: "after" | "before",
): Map<
  string,
  {
    added: string[];
    removed: string[];
    spliced: string[];
    runs: Run[];
    headers: string[];
    patches: Set<string>;
  }
> => {
  const targets = new Map<
    string,
    {
      added: string[];
      removed: string[];
      spliced: string[];
      runs: Run[];
      headers: string[];
      patches: Set<string>;
    }
  >();
  for (const file of files) {
    for (const edit of patchedFiles(file[side] ?? "")) {
      const entry = targets.get(edit.target) ?? {
        added: [],
        headers: [],
        patches: new Set<string>(),
        removed: [],
        runs: [],
        spliced: [],
      };
      entry.added.push(...edit.added);
      entry.removed.push(...edit.removed);
      entry.spliced.push(...edit.spliced);
      entry.runs.push(...edit.runs);
      entry.headers.push(...edit.headers);
      entry.patches.add(file.path);
      targets.set(edit.target, entry);
    }
  }
  return targets;
};

/**
 * Holds what a changed patch newly adds to a Chromium file, when it may do
 * more than compute:
 *
 * - any line in a file no reader reads (Python, shell, `DEPS`, ...), or in
 *   the root `.gn`: these run at build time on crux, and nothing here can
 *   tell what they do;
 * - an executable, symlink or submodule mode, a rename or copy, binary data;
 * - a use the file's reader finds in the code the patches add to it that it
 *   did not find before (a new file is all added code; an edit, its added
 *   lines), or code the reader can't parse.
 *
 * Patches are compared file by file across every changed patch, so a pin
 * roll that only moves hunks, or splits a patch, adds nothing new.
 */
export const patchCodeFindings = (
  files: readonly ChangedContent[],
  unchanged: readonly ChangedContent[] = [],
): Finding[] => {
  const series = files.filter(({ path }) => SERIES.match(path));
  const before = byTarget(series, "before");
  const targets = [...byTarget(series, "after")];
  const rest = byTarget(
    unchanged.filter(({ path }) => SERIES.match(path)),
    "after",
  );
  // A removed line is read on its own: a patch that only removes adds
  // nothing for the readers below. Every reading of a patch's added lines
  // includes one from plain code, so only a comment, literal or splice the
  // series' own added lines open can hide code from it: only a line some
  // patch adds can unwrap any.
  // What any patch adds to any file: a rename takes a patch's lines on to
  // another name.
  const sides = [
    ...targets.map(([, after]) => after.added),
    ...[...before.values(), ...rest.values()].map(({ added }) => added),
  ];
  const added = new Set(sides.flat());
  // Each side's lines in order, splices joined, as a raw string's opener
  // would be read.
  const text = sides
    .map((lines) => lines.join("\n").replace(/\\\n/gu, ""))
    .join("\n");
  const unwrapping = targets.flatMap(([target, after]): Finding[] => {
    const was = before.get(target);
    // A removed line a splice above it joins on to: removing it carries
    // that splice, maybe into a string, on to the next line, whoever added
    // either.
    const spliced = CPP.test(target)
      ? minus(after.spliced, was?.spliced ?? [])
      : [];
    const removed = [
      ...unwrappers(target, after, was, text).filter(
        (line) => target === ROOT_GN || added.has(line),
      ),
      ...spliced,
    ];
    return removed.length === 0
      ? []
      : [
          {
            path: [...after.patches].sort()[0] ?? "",
            rule: "engine-patch-code",
            subject: JSON.stringify({ removed, target }),
            why: UNWRAPS,
          },
        ];
  });
  return [
    ...unwrapping,
    ...targets.flatMap(([target, after]) => {
      const was = before.get(target);
      const lines = minus(after.added, was?.added ?? []);
      const headers = minus(after.headers, was?.headers ?? []);
      if (
        HIDDEN.test(target) ||
        [...lines, ...headers].some((line) => HIDDEN.test(line))
      ) {
        // An encoded body (quoted-printable, base64) hides it, in a line or a
        // file's name, from the rule that reads the added lines as they are
        // written: refused as that is. An empty new file adds no line, but its
        // name.
        return [
          {
            path: [...after.patches].sort()[0] ?? "",
            rule: "hidden-text",
            why: "It adds a bidi control, an invisible character, or a carriage return or other line end besides a newline to a Chromium file, or to its name.",
          },
        ];
      }
      // A patch changed to stop adding a line (a comment's opener, say)
      // can uncover code it still adds: its code is read again.
      const dropped = minus(was?.added ?? [], after.added);
      if (lines.length === 0 && headers.length === 0 && dropped.length === 0) {
        return [];
      }
      const path = [...after.patches].sort()[0] ?? "";
      const held = (why: string, subject: unknown): Finding[] => [
        {
          path,
          rule: "engine-patch-code",
          subject: JSON.stringify(subject),
          why,
        },
      ];
      if (headers.length > 0) {
        return held(
          "It changes a Chromium file's mode, name or binary content, or names it two ways or in quotes.",
          { headers, target },
        );
      }
      // Only a language the gate parses: `readerOf` reads a repository file of
      // any other name as a script bun could load, but a Chromium file such as
      // DEPS, a Makefile or a shell script is no script, so its lines are held.
      const read = KNOWN_LANGUAGE.some((language) => language.test(target))
        ? readerOf(target)
        : undefined;
      if (read === undefined || target === ROOT_GN) {
        if (lines.length > 0) {
          return held(
            "It adds lines to a Chromium file the gate can't read, which may run at build time on crux.",
            { lines, target },
          );
        }
        const removed = dropped.filter((line) => unwraps(target, line));
        return removed.length === 0 ? [] : held(UNWRAPS, { removed, target });
      }
      const conditions = lines.filter((line) => GRIT_CONDITION.test(line));
      if (conditions.length > 0) {
        return held(
          "It adds a grit `<if expr=…>` to a Chromium file, which grit runs as Python on the build host.",
          { conditions, target },
        );
      }
      let uses: string[];
      try {
        // The added lines are read joined, as one file, and each run on its
        // own, from every state the unseen lines before it can leave: hunks
        // out of order, or two patches to one file, can put a `/*` the joined
        // lines open before an include git places above it, and a context
        // line can end in a splice or inside a comment.
        const all = (edits: typeof after | undefined): string[] => {
          if (edits === undefined) {
            return [];
          }
          const joined = usesOf(read, target, edits.added);
          const runs = edits.runs.flatMap((run) => runUses(read, target, run));
          return [...joined, ...minus(runs, joined)];
        };
        uses = minus(all(after), all(was));
      } catch {
        return held("It adds code to a Chromium file the gate can't parse.", {
          lines,
          target,
        });
      }
      return uses.length > 0
        ? held(
            "It adds code to Chromium that reads the environment, starts a program, runs code from a string or uses the network.",
            { target, uses },
          )
        : [];
    }),
  ];
};

/** Each use `read` finds in `lines`, as its key, entry and line's text. */
const usesOf = (
  read: NonNullable<ReturnType<typeof readerOf>>,
  target: string,
  lines: readonly string[],
): string[] => {
  if (lines.length === 0) {
    return [];
  }
  const text = lines.join("\n");
  const starts = [0];
  for (
    let at = text.indexOf("\n");
    at !== -1;
    at = text.indexOf("\n", at + 1)
  ) {
    starts.push(at + 1);
  }
  // Chromium's tree holds no workspace package, so none is uncounted.
  return read(target, text, new Set()).map((use) => {
    let line = 0;
    while (line + 1 < starts.length && (starts[line + 1] ?? 0) <= use.at) {
      line += 1;
    }
    const entry = "entry" in use ? use.entry : "";
    return `${use.key} ${entry} @ ${(lines[line] ?? "").trim()}`;
  });
};
