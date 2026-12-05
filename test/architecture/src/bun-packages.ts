// The repository's Bun packages as the reach and cluster checks read them:
// each one's tracked text files, and what the rest of the repository names
// of it.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import type { File, Shipping } from "./reach";

/** A Bun package: its name, what it says ships, and its files. */
export type BunPackage = {
  readonly name: string;
  readonly shipping: Shipping;
  readonly files: readonly File[];
};

/** The directories of the Bun packages among `tracked`: each one the root
 * manifest's `workspaces` names that holds a package.json. */
export const bunPackageDirectories = (
  workspaces: readonly string[],
  tracked: readonly string[],
): string[] => {
  const globs = workspaces.map((pattern) => new Bun.Glob(pattern));
  return tracked
    .filter((file) => path.basename(file) === "package.json")
    .map((file) => path.dirname(file))
    .filter((directory) => globs.some((glob) => glob.match(directory)));
};

/** The root manifest's `workspaces` of the repository at `root`. */
export const workspacesOf = (root: string): string[] =>
  (
    JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
      readonly workspaces?: readonly string[];
    }
  ).workspaces?.slice() ?? [];

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every Bun package of the repository at `root` but the Rust crates, from
 * the files git tracks. */
export const bunPackages = (root: string): BunPackage[] => {
  const tracked = execFileSync("git", ["ls-files"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\n")
    .filter((file) => file !== "");
  const texts = new Map(
    tracked.flatMap((file): [string, string][] => {
      const text = readFileSync(path.join(root, file), "utf8");
      return text.includes("\0") ? [] : [[file, text]];
    }),
  );
  // A crate's package.json only holds its policy and dependencies: its code is
  // Rust, which the Rust checks read.
  const crates = new Set(
    tracked
      .filter((file) => path.basename(file) === "Cargo.toml")
      .map((file) => path.dirname(file)),
  );
  const directories = bunPackageDirectories(workspacesOf(root), tracked).filter(
    (directory) => !crates.has(directory),
  );
  // Longest first, so a nested package wins over one around it.
  const byLength = [...directories].sort((a, b) => b.length - a.length);
  const packageOf = (file: string) =>
    byLength.find((directory) => file.startsWith(`${directory}/`));
  const named = new RegExp(
    `(?<![\\w-])(?:${byLength.map(escapeRegExp).join("|")})/[^\\s"'\`):;,]+`,
    "g",
  );

  // Each package's files that a file elsewhere in the repository names by
  // its path from the root: a workflow, the flake, another package's build.
  const namedOutside = new Map<string, string[]>(
    directories.map((directory) => [directory, []]),
  );
  for (const [file, text] of texts) {
    if (/\.(md|mdx|txt)$/.test(file)) {
      continue;
    }
    for (const [name] of text.matchAll(named)) {
      const directory = packageOf(name);
      if (directory !== undefined && directory !== packageOf(file)) {
        namedOutside.get(directory)?.push(name);
      }
    }
  }

  return directories.map((directory) => {
    const prefix = `${directory}/`;
    const manifest = JSON.parse(
      texts.get(`${directory}/package.json`) ?? "{}",
    ) as Shipping["manifest"] & {
      readonly name?: string;
      readonly dependencies?: Record<string, string>;
      readonly devDependencies?: Record<string, string>;
    };
    return {
      files: [...texts]
        .filter(([file]) => file.startsWith(prefix))
        .map(([file, text]) => ({ path: file.slice(prefix.length), text })),
      name: manifest.name ?? directory,
      shipping: {
        directory,
        manifest,
        namedOutside: namedOutside.get(directory) ?? [],
        next:
          "next" in { ...manifest.dependencies, ...manifest.devDependencies },
      },
    };
  });
};
