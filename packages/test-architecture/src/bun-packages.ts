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

/** Every Bun package of the repository at `root`, from the files git
 * tracks. */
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
  const directories = tracked
    .filter((file) => /^packages\/[^/]+\/package\.json$/.test(file))
    .map((file) => path.dirname(file));
  const packageOf = (file: string) => /^packages\/[^/]+/.exec(file)?.[0];

  // Each package's files that a file elsewhere in the repository names by
  // its path from the root: a workflow, the flake, another package's build.
  const namedOutside = new Map<string, string[]>(
    directories.map((directory) => [directory, []]),
  );
  for (const [file, text] of texts) {
    if (/\.(md|mdx|txt)$/.test(file)) {
      continue;
    }
    for (const [name] of text.matchAll(
      /packages\/[a-z0-9-]+\/[^\s"'`):;,]+/g,
    )) {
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
