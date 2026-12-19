import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { AddedLine } from "./added-line";
import {
  holdsUncounted,
  uncountedCratesOf,
  uncountedPackagesOf,
} from "./package-of";
import { rootsOf } from "./package-uses";
import { runCommand } from "./run-command";
import type { PlacedUse } from "./uses";
import { readsUses, usesInFile } from "./uses";

/** The checkout's root and its tracked files. */
const tracked = async (): Promise<{ root: string; files: string[] }> => {
  const root = (
    await runCommand(["git", "rev-parse", "--show-toplevel"])
  ).trim();
  const files = (await runCommand(["git", "-C", root, "ls-files", "-z"]))
    .split("\0")
    .filter((file) => file !== "");
  return { files, root };
};

/** Every use in the checkout's tracked files that a reader in ./uses parses. */
export const treeUses = async (): Promise<PlacedUse[]> => {
  const { files, root } = await tracked();
  const crates = uncountedCratesOf(
    await Promise.all(
      files
        .filter((file) => /(?:^|\/)Cargo\.toml$/u.test(file))
        .map((file) =>
          file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ".",
        )
        .filter(holdsUncounted)
        .map(
          async (crate) =>
            [
              crate,
              await readFile(
                join(root, crate === "." ? "" : crate, "Cargo.toml"),
                "utf8",
              ),
            ] as const,
        ),
    ),
  );
  const packages = uncountedPackagesOf(
    await Promise.all(
      files
        .filter((file) => /(?:^|\/)package\.json$/u.test(file))
        .map(
          async (file) =>
            [
              file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ".",
              await readFile(join(root, file), "utf8"),
            ] as const,
        ),
    ),
    files.includes("bun.lock")
      ? await readFile(join(root, "bun.lock"), "utf8")
      : "",
  );
  const uncounted = new Set([...packages, ...crates]);
  return (
    await Promise.all(
      files
        .filter((file) => readsUses(file))
        .map(async (path) =>
          usesInFile(path, await readFile(join(root, path), "utf8"), uncounted),
        ),
    )
  ).flat();
};

/**
 * Every line of the checkout's tracked files that `read` matches, and the
 * directories holding a package.json or Cargo.toml: what the tree-* scripts
 * build their maps from.
 */
export const treeLines = async (
  read: RegExp,
): Promise<{ lines: AddedLine[]; roots: string[] }> => {
  const { files, root } = await tracked();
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
    roots: rootsOf(files),
  };
};
