import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Finding } from "./finding";
import { heldFingerprint } from "./held-fingerprint";

let repo: string;
let cwd: string;
const git = async (...args: string[]): Promise<string> =>
  (await Bun.$`git -C ${repo} ${args}`.quiet().text()).trim();
const commit = async (
  files: Record<string, string | Uint8Array>,
  message: string,
): Promise<string> => {
  for (const [path, body] of Object.entries(files)) {
    await writeFile(join(repo, path), body);
  }
  await git("add", "-A");
  await git("commit", "-q", "--allow-empty", "-m", message);
  return git("rev-parse", "HEAD");
};

// Twelve lines, with two identical blocks, so an edit has context and a twin.
const BLOCK = [
  "job:",
  "  runs-on: ubuntu",
  "  permissions:",
  "    contents: read",
];
const lines = (...parts: string[][]): string => `${parts.flat().join("\n")}\n`;
const ORIGINAL = lines(["# top", "", "", ""], BLOCK, BLOCK);
const FINDING: Finding = {
  path: "w.yml",
  rule: "sensitive-path",
  why: "a workflow",
} as Finding;
const fingerprint = (base: string, head: string) => {
  process.chdir(repo);
  return heldFingerprint([FINDING], base, head);
};

beforeEach(async () => {
  cwd = process.cwd();
  repo = await mkdtemp(join(tmpdir(), "held-fingerprint-"));
  await git("init", "-q", "-b", "main");
  await git("config", "user.email", "t@t");
  await git("config", "user.name", "t");
  await git("config", "commit.gpgsign", "false");
});
afterEach(async () => {
  process.chdir(cwd);
  await rm(repo, { force: true, recursive: true });
});

// The pull request: the second block's `read` becomes `write`, on `root`.
const pullRequest = async (
  root: string,
  file: string | Uint8Array,
): Promise<string> => {
  await git("checkout", "-q", "--detach", root);
  return commit({ "w.yml": file }, "pull request");
};
const writeSecond = (file: string): string => {
  const at = file.lastIndexOf("contents: read");
  return `${file.slice(0, at)}contents: write${file.slice(at + "contents: read".length)}`;
};

describe("heldFingerprint", () => {
  it("keeps through a rebase onto main changing the file elsewhere", async () => {
    const root = await commit({ "w.yml": ORIGINAL }, "root");
    const before = await pullRequest(root, writeSecond(ORIGINAL));
    const moved = ORIGINAL.replace("# top", "# top, renamed\n# and a line");
    const main = await (async () => {
      await git("checkout", "-q", "--detach", root);
      return commit({ "w.yml": moved }, "main");
    })();
    const rebased = await pullRequest(main, writeSecond(moved));
    expect(await fingerprint(main, rebased)).toBe(
      await fingerprint(root, before),
    );
  });

  it("ends when the change itself changes", async () => {
    const root = await commit({ "w.yml": ORIGINAL }, "root");
    const one = await pullRequest(root, writeSecond(ORIGINAL));
    const other = await pullRequest(
      root,
      writeSecond(ORIGINAL).replace("contents: write", "contents: none"),
    );
    expect(await fingerprint(root, other)).not.toBe(
      await fingerprint(root, one),
    );
  });

  it("ends when main changes the lines around the change", async () => {
    const root = await commit({ "w.yml": ORIGINAL }, "root");
    const before = await pullRequest(root, writeSecond(ORIGINAL));
    const at = ORIGINAL.lastIndexOf("  runs-on: ubuntu");
    const near = `${ORIGINAL.slice(0, at)}  runs-on: self-hosted${ORIGINAL.slice(at + "  runs-on: ubuntu".length)}`;
    await git("checkout", "-q", "--detach", root);
    const main = await commit({ "w.yml": near }, "main");
    const rebased = await pullRequest(main, writeSecond(near));
    expect(await fingerprint(main, rebased)).not.toBe(
      await fingerprint(root, before),
    );
  });

  it("ends when the same edit moves to an identical block", async () => {
    const root = await commit({ "w.yml": ORIGINAL }, "root");
    const second = await pullRequest(root, writeSecond(ORIGINAL));
    const first = await pullRequest(
      root,
      ORIGINAL.replace("contents: read", "contents: write"),
    );
    expect(await fingerprint(root, first)).not.toBe(
      await fingerprint(root, second),
    );
  });

  it("counts a binary file by its contents on each side", async () => {
    const root = await commit({ "w.yml": new Uint8Array([0, 1, 2]) }, "root");
    const one = await pullRequest(root, new Uint8Array([0, 9, 2]));
    const other = await pullRequest(root, new Uint8Array([0, 8, 2]));
    expect(await fingerprint(root, other)).not.toBe(
      await fingerprint(root, one),
    );
  });

  it("tells an added file from the same file edited", async () => {
    const empty = await commit({}, "empty");
    const added = await pullRequest(empty, writeSecond(ORIGINAL));
    await git("checkout", "-q", "--detach", empty);
    const root = await commit({ "w.yml": ORIGINAL }, "root");
    const edited = await pullRequest(root, writeSecond(ORIGINAL));
    expect(await fingerprint(empty, added)).not.toBe(
      await fingerprint(root, edited),
    );
  });
  it("keeps for a head not rebased, as it lands on main", async () => {
    const root = await commit({ "w.yml": ORIGINAL }, "root");
    const head = await pullRequest(root, writeSecond(ORIGINAL));
    await git("checkout", "-q", "--detach", root);
    const main = await commit(
      { "w.yml": ORIGINAL.replace("# top", "# top, renamed") },
      "main",
    );
    expect(await fingerprint(main, head)).toBe(await fingerprint(root, head));
  });

  it("ends when an old base lands the edit on another identical block", async () => {
    // Main adds a copy of the block the head, branched before it, edits.
    // Merged, the head's edit lands on the first copy; the signed head edited
    // the second.
    const gap = ["", "", ""];
    const one = lines(["# top", "", "", ""], BLOCK, gap);
    const two = lines(["# top", "", "", ""], BLOCK, gap, BLOCK, gap);
    const root = await commit({ "w.yml": one }, "root");
    const attack = await pullRequest(
      root,
      one.replace("contents: read", "contents: write"),
    );
    await git("checkout", "-q", "--detach", root);
    const main = await commit({ "w.yml": two }, "main");
    const signed = await pullRequest(main, writeSecond(two));
    // It merges cleanly: this is not the conflict case.
    expect(
      (
        await Bun.$`git -C ${repo} merge-tree --write-tree ${main} ${attack}`
          .quiet()
          .nothrow()
      ).exitCode,
    ).toBe(0);
    expect(await fingerprint(main, attack)).not.toBe(
      await fingerprint(main, signed),
    );
  });

  it("reads bytes that aren't UTF-8 as they are", async () => {
    const root = await commit({ "w.yml": ORIGINAL }, "root");
    const prefix = new TextEncoder().encode("x=");
    const one = await pullRequest(
      root,
      new Uint8Array([...prefix, 0x80, 0x0a]),
    );
    const other = await pullRequest(
      root,
      new Uint8Array([...prefix, 0xe1, 0x80, 0x0a]),
    );
    expect(await fingerprint(root, other)).not.toBe(
      await fingerprint(root, one),
    );
  });

  it("counts a head that conflicts with main by its head", async () => {
    const root = await commit({ "w.yml": ORIGINAL }, "root");
    const head = await pullRequest(root, writeSecond(ORIGINAL));
    await git("checkout", "-q", "--detach", root);
    const main = await commit(
      { "w.yml": ORIGINAL.replace(/read\n$/, "none\n") },
      "main",
    );
    const other = await pullRequest(
      root,
      writeSecond(ORIGINAL).replace("# top", "# changed"),
    );
    expect(await fingerprint(main, other)).not.toBe(
      await fingerprint(main, head),
    );
  });
  it("ends when main later moves which copy of a block comes first", async () => {
    // Jobs a, lint, b and d share a step block. The signed head edits lint's;
    // main then drops a and adds c, and a head editing b's instead must not
    // match.
    const job = (name: string) => [`${name}:`, ...BLOCK.slice(1), "", ""];
    const file = (...names: string[]) => lines(...names.map(job));
    const replaceIn = (text: string, name: string) => {
      const at = text.indexOf(`${name}:`);
      const read = text.indexOf("contents: read", at);
      return `${text.slice(0, read)}contents: write${text.slice(read + "contents: read".length)}`;
    };
    const root = await commit({ "w.yml": file("a", "lint", "b", "d") }, "root");
    const signed = await pullRequest(
      root,
      replaceIn(file("a", "lint", "b", "d"), "lint"),
    );
    const signedFingerprint = await fingerprint(root, signed);
    await git("checkout", "-q", "--detach", root);
    const main = await commit({ "w.yml": file("lint", "b", "c", "d") }, "main");
    const moved = await pullRequest(
      main,
      replaceIn(file("lint", "b", "c", "d"), "b"),
    );
    expect(await fingerprint(main, moved)).not.toBe(signedFingerprint);
    const kept = await pullRequest(
      main,
      replaceIn(file("lint", "b", "c", "d"), "lint"),
    );
    expect(await fingerprint(main, kept)).toBe(signedFingerprint);
  });
  it("reads a held file's name as a name, not a pattern", async () => {
    const name = ":(exclude)*.ts";
    const held = { ...FINDING, path: name } as Finding;
    const root = await commit({ [name]: "a\n" }, "root");
    await git("checkout", "-q", "--detach", root);
    const one = await commit({ [name]: "b\n" }, "one");
    await git("checkout", "-q", "--detach", root);
    const other = await commit({ [name]: "c\n" }, "other");
    process.chdir(repo);
    expect(await heldFingerprint([held], root, other)).not.toBe(
      await heldFingerprint([held], root, one),
    );
  });
});
