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
import { runCommand } from "./run-command";
import { CPP, GN, RUST, SCRIPT } from "./use";
import { readerOf } from "./uses";

/** The languages the gate parses in a Chromium file. */
const KNOWN_LANGUAGE = [SCRIPT, RUST, CPP, GN];

/** The series' patches: regular `.patch` files at the top of `patches/`. */
export const SERIES = new Bun.Glob("platform/core/engine/patches/*.patch");

const PATCHES = "platform/core/engine/patches/";

/**
 * Holds anything under `patches/` other than a top-level `.patch` file.
 * `scripts/apply.sh` hands `git am` whatever `find patches -name '*.patch'`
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
export type PatchedFile = {
  /** Every path the section names: before and after, and a rename's. */
  readonly paths: readonly string[];
  /** The path the edit ends at. */
  readonly target: string;
  /** Each line a hunk adds, without its `+`. */
  readonly added: readonly string[];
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
export const patchedFiles = (text: string): PatchedFile[] => {
  const lines = text.split("\n");
  const files: {
    paths: Set<string>;
    target?: string;
    added: string[];
    headers: string[];
    hunked: boolean;
    git: boolean;
  }[] = [];
  let current: (typeof files)[number] | undefined;
  const start = (git = false) => {
    current = { added: [], git, headers: [], hunked: false, paths: new Set() };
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
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/u.exec(line);
    if (hunk !== null) {
      const file = current ?? start();
      file.hunked = true;
      // A hunk with no context after line 1 appends onto a line the file
      // already has, which may lack its newline; no series patch has one.
      if (/^@@ -[1-9]\d*,0 /u.test(line)) {
        file.headers.push(line);
      }
      let old = Number(hunk[1] ?? "1");
      let added = Number(hunk[2] ?? "1");
      index += 1;
      while (index < lines.length && (old > 0 || added > 0)) {
        const body = lines[index] ?? "";
        if (body.startsWith("+")) {
          file.added.push(body.slice(1));
          added -= 1;
        } else if (body.startsWith("-")) {
          old -= 1;
        } else if (body.startsWith("\\")) {
          // "\ No newline at end of file" joins the line before it to the
          // next, wherever it is; no series patch has one, so it is held.
          file.headers.push(body);
        } else {
          // Context: a space, or an empty line `git apply` reads as one.
          old -= 1;
          added -= 1;
        }
        index += 1;
      }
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
  return files.flatMap(({ paths, target, added, headers }) => {
    if (target === undefined) {
      return [];
    }
    // Two names without a rename or copy: git may edit either (an old name
    // that is a prefix of the new one wins), so the section is held.
    const renamed = headers.some((header) => /^(?:rename|copy) /u.test(header));
    return [
      {
        added,
        headers:
          paths.size > 1 && !renamed
            ? [...headers, `names ${[...paths].join(" ")}`]
            : headers,
        paths: [...paths],
        target,
      },
    ];
  });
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

/** What the changed patches add to each Chromium file, before or after. */
const byTarget = (
  files: readonly ChangedContent[],
  side: "after" | "before",
): Map<
  string,
  { added: string[]; headers: string[]; patches: Set<string> }
> => {
  const targets = new Map<
    string,
    { added: string[]; headers: string[]; patches: Set<string> }
  >();
  for (const file of files) {
    for (const edit of patchedFiles(file[side] ?? "")) {
      const entry = targets.get(edit.target) ?? {
        added: [],
        headers: [],
        patches: new Set<string>(),
      };
      entry.added.push(...edit.added);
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
): Finding[] => {
  const series = files.filter(({ path }) => SERIES.match(path));
  const before = byTarget(series, "before");
  return [...byTarget(series, "after")].flatMap(([target, after]) => {
    const was = before.get(target);
    const lines = minus(after.added, was?.added ?? []);
    const headers = minus(after.headers, was?.headers ?? []);
    if (lines.length === 0 && headers.length === 0) {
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
      return held(
        "It adds lines to a Chromium file the gate can't read, which may run at build time on crux.",
        { lines, target },
      );
    }
    let uses: string[];
    try {
      const old = usesOf(read, target, was?.added ?? []);
      uses = minus(usesOf(read, target, after.added), old);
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
  });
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
