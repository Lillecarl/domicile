import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mergedOnto } from "./merged-onto";
import { runCommand } from "./run-command";

// A scratch repository: main and a branch off its first commit, each with a
// commit of its own, and a branch that changes the line main changed.
let repo = "";
const git = (...args: string[]): Promise<string> =>
  runCommand(["git", "-C", repo, ...args]).then((out) => out.trim());
const commit = async (file: string, text: string): Promise<string> => {
  await writeFile(join(repo, file), text);
  await git("add", ".");
  await git("commit", "-q", "-m", file);
  return git("rev-parse", "HEAD");
};

let first = "";
let main = "";
let branch = "";
let conflicting = "";
const inRepo = <T>(use: () => Promise<T>): Promise<T> => {
  const cwd = process.cwd();
  process.chdir(repo);
  return use().finally(() => process.chdir(cwd));
};

beforeAll(async () => {
  repo = await mkdtemp(join(tmpdir(), "domicile-gate-merge-"));
  await runCommand(["git", "init", "-q", "-b", "main", repo]);
  await git("config", "user.name", "t");
  await git("config", "user.email", "t@t");
  first = await commit("a.txt", "one\n");
  main = await commit("a.txt", "two\n");
  await git("checkout", "-q", "-b", "branch", first);
  branch = await commit("b.txt", "b\n");
  await git("checkout", "-q", "-b", "conflicting", first);
  conflicting = await commit("a.txt", "three\n");
});

afterAll(async () => {
  await rm(repo, { force: true, recursive: true });
});

describe("mergedOnto", () => {
  it("judges a head that has the base's tip as it is", async () => {
    expect(await inRepo(() => mergedOnto(first, main))).toBe(main);
  });

  it("merges a head made before the base moved, with both as parents", async () => {
    const merged = await inRepo(() => mergedOnto(main, branch));
    expect(merged).toBeDefined();
    expect(await git("rev-list", "--parents", "-n", "1", merged ?? "")).toBe(
      `${merged} ${main} ${branch}`,
    );
    expect(await git("show", `${merged}:a.txt`)).toBe("two");
    expect(await git("show", `${merged}:b.txt`)).toBe("b");
  });

  it("finds no merge where the two conflict", async () => {
    expect(await inRepo(() => mergedOnto(main, conflicting))).toBeUndefined();
  });
});
