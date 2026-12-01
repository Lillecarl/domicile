import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { AddedLine } from "./added-line";
import { runCommand } from "./run-command";

/**
 * Every line of the checkout's tracked files that `read` matches, and the
 * directories holding a package.json or Cargo.toml: what the tree-* scripts
 * build their maps from.
 */
export const treeLines = async (
  read: RegExp,
): Promise<{ lines: AddedLine[]; roots: string[] }> => {
  const root = (
    await runCommand(["git", "rev-parse", "--show-toplevel"])
  ).trim();
  const files = (await runCommand(["git", "-C", root, "ls-files", "-z"]))
    .split("\0")
    .filter((file) => file !== "");
  const lines = await Promise.all(
    files
      .filter((file) => read.test(file))
      .map(async (path) =>
        (await readFile(join(root, path), "utf8"))
          .split("\n")
          .map((line) => ({ line, path })),
      ),
  );
  return {
    lines: lines.flat(),
    roots: files
      .filter(
        (file) =>
          file.endsWith("/package.json") || file.endsWith("/Cargo.toml"),
      )
      .map((file) => dirname(file)),
  };
};
