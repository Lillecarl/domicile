/**
 * What a signed approval covers, so it outlasts changes it doesn't need to see:
 * a fingerprint of the findings that need it. Each finding counts by its rule,
 * its path and exactly what it judged: its `subject`, or else the change the
 * pull request makes to the file as it would land: from the base branch's tip
 * to the head merged onto it. The change is the diff with its context but not
 * its line numbers, so main changing the same file elsewhere, and a rebase onto
 * that, keeps it. Each hunk's context grows until its old lines appear just
 * once in the tip, so the same edit landing on another identical block ends
 * it, and so does main later changing any of those lines. A binary file counts by its contents on
 * each side. A head that doesn't merge cleanly counts as that, by its head.
 * The diff is read as bytes, never decoded.
 */
import type { Finding } from "./finding";

/**
 * The fingerprint of `findings`, found in the change from `from` to `to`, in
 * the repository at `repo`.
 */
export const heldFingerprint = async (
  findings: readonly Finding[],
  from: string,
  to: string,
  repo = ".",
): Promise<string> => {
  const landed = await mergedTree(from, to, repo);
  const entries = await Promise.all(
    findings.map(async ({ path, rule, subject }) => [
      rule,
      path,
      subject ??
        (landed === undefined
          ? `conflict ${to}`
          : await changeOf(from, landed, path, repo)),
    ]),
  );
  // Each finding once, in one order, whatever order the rules ran in.
  const canonical = [
    ...new Set(entries.map((entry) => JSON.stringify(entry))),
  ].sort();
  return sha256(JSON.stringify(canonical));
};

const sha256 = (data: string | Uint8Array): string =>
  new Bun.CryptoHasher("sha256").update(data).digest("hex");

// Bytes as a string of one character each, and back: unlike UTF-8, it keeps
// every byte as it is.
const asText = (bytes: Uint8Array): string =>
  Buffer.from(bytes).toString("latin1");
const asBytes = (text: string): Uint8Array => Buffer.from(text, "latin1");

/** A git command's exit code, stdout as bytes and stderr. */
const git = async (
  args: readonly string[],
  repo: string,
): Promise<{ code: number; stderr: string; stdout: Uint8Array }> => {
  const child = Bun.spawn(["git", ...args], {
    cwd: repo,
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).arrayBuffer(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, stderr, stdout: new Uint8Array(stdout) };
};

/** A git command's stdout as bytes; throws when it fails. */
const gitBytes = async (
  args: readonly string[],
  repo: string,
): Promise<Uint8Array> => {
  const { code, stderr, stdout } = await git(args, repo);
  if (code !== 0) {
    throw new Error(`git ${args.join(" ")} exited ${code}: ${stderr}`);
  }
  return stdout;
};

/** The tree of `head` merged onto `base`, or undefined where it conflicts. */
const mergedTree = async (
  base: string,
  head: string,
  repo: string,
): Promise<string | undefined> => {
  const args = ["merge-tree", "--write-tree", "--no-messages", base, head];
  const { code, stderr, stdout } = await git(args, repo);
  if (code === 1) {
    return undefined;
  }
  const tree = asText(stdout).split("\n")[0]?.trim();
  if (code !== 0 || tree === undefined || !/^[0-9a-f]{40,64}$/.test(tree)) {
    throw new Error(`git ${args.join(" ")} exited ${code}: ${stderr}`);
  }
  return tree;
};

/**
 * The change to `path` from `base` to `head` (a commit or a tree): its diff
 * without blob ids or line numbers, each hunk with as much more of `base`
 * around it as makes its old lines unique there; for a binary file, its
 * contents on each side.
 */
export const changeOf = async (
  base: string,
  head: string,
  path: string,
  repo = ".",
): Promise<string> => {
  const diff = (flags: readonly string[]) =>
    gitBytes(
      [
        // `path` is a file's name, never a pattern or `:(magic)`.
        "--literal-pathspecs",
        "-c",
        "core.quotePath=false",
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--no-renames",
        "--ignore-submodules=none",
        ...flags,
        base,
        head,
        "--",
        path,
      ],
      repo,
    );
  if (asText(await diff(["--numstat"])).startsWith("-\t-\t")) {
    return `binary ${await contentsHash(base, path, repo)} ${await contentsHash(head, path, repo)}`;
  }
  const baseBytes = await blob(base, path, repo);
  const baseLines =
    baseBytes === undefined ? [] : asText(baseBytes).split("\n");
  const out: string[] = [];
  let hunk: { oldStart: number; lines: string[] } | undefined;
  const endHunk = () => {
    if (hunk !== undefined) {
      const { before, after } = uniqueContext(
        baseLines,
        hunk.oldStart,
        hunk.lines,
      );
      out.push(
        "@@",
        ...before.map((line) => `<${line}`),
        ...hunk.lines,
        ...after.map((line) => `>${line}`),
      );
    }
    hunk = undefined;
  };
  for (const line of asText(await diff(["--unified=3"])).split("\n")) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(line);
    if (header !== null) {
      endHunk();
      const [, start, count] = header;
      // A hunk with no old lines names the line before it.
      hunk = {
        lines: [],
        oldStart: Number(start) + (count === "0" ? 1 : 0),
      };
    } else if (hunk !== undefined) {
      hunk.lines.push(line);
    } else if (!line.startsWith("index ")) {
      // `diff --git`, `---`, `+++` and mode lines; not blob ids, which name
      // the whole file on each side.
      out.push(line);
    }
  }
  endHunk();
  return sha256(asBytes(out.join("\n")));
};

/**
 * The fewest lines of the base around a hunk's old lines (context and
 * removed), as many on each side, that make them appear just once in the
 * base: the same edit at another copy of the same lines is another change,
 * and so is main changing any of those lines later.
 */
const uniqueContext = (
  baseLines: readonly string[],
  oldStart: number,
  hunkLines: readonly string[],
): { after: string[]; before: string[] } => {
  const length = hunkLines.filter(
    (line) => line.startsWith(" ") || line.startsWith("-"),
  ).length;
  const start = oldStart - 1;
  if (length === 0) {
    return { after: [], before: [] };
  }
  const copies = (from: number, to: number): number => {
    const block = baseLines.slice(from, to);
    let found = 0;
    for (let at = 0; at + block.length <= baseLines.length; at += 1) {
      if (block.every((line, offset) => baseLines[at + offset] === line)) {
        found += 1;
      }
    }
    return found;
  };
  for (let grow = 0; ; grow += 1) {
    const from = Math.max(0, start - grow);
    const to = Math.min(baseLines.length, start + length + grow);
    if (copies(from, to) === 1 || (from === 0 && to === baseLines.length)) {
      return {
        after: baseLines.slice(start + length, to),
        before: baseLines.slice(from, start),
      };
    }
  }
};

/** The sha256 of `path` at `commit`, or `-` where it is not there. */
const contentsHash = async (
  commit: string,
  path: string,
  repo: string,
): Promise<string> => {
  const bytes = await blob(commit, path, repo);
  return bytes === undefined ? "-" : sha256(bytes);
};

/** `path` at `commit` (a commit or a tree), or undefined where it is not. */
const blob = async (
  commit: string,
  path: string,
  repo: string,
): Promise<Uint8Array | undefined> => {
  const { code, stdout } = await git(
    ["cat-file", "blob", `${commit}:${path}`],
    repo,
  );
  return code === 0 ? stdout : undefined;
};
