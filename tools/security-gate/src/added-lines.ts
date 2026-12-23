import type { AddedLine } from "./added-line";
import { runCommand } from "./run-command";

/**
 * Every line `head` adds since its merge base with `base`. A renamed file adds
 * all of its lines: they may count at its new path and not at its old one.
 */
export const addedLines = async (
  base: string,
  head: string,
  run: typeof runCommand = runCommand,
): Promise<AddedLine[]> =>
  parseAdded(
    await run([
      "git",
      "diff",
      "-U0",
      "--no-prefix",
      "--no-color",
      "--no-renames",
      `${base}...${head}`,
    ]),
  );

/** The files `head` changes that git reads as binary (it counts no lines in them), at their new paths. */
export const binaryFiles = async (
  base: string,
  head: string,
  run: typeof runCommand = runCommand,
): Promise<string[]> =>
  parseBinaries(
    await run([
      "git",
      "diff",
      "--numstat",
      "-z",
      "--find-renames",
      `${base}...${head}`,
    ]),
  );

/** `-z` numstat: `<added>\t<deleted>\t<path>`, or for a rename `<added>\t<deleted>\t` then the old and new paths. */
const parseBinaries = (output: string): string[] => {
  const fields = output.split("\0");
  const binaries: string[] = [];
  let index = 0;
  while (index < fields.length - 1) {
    const entry = fields[index];
    if (entry === undefined) {
      throw new Error(
        `git diff --numstat ended inside an entry at field ${index}`,
      );
    }
    const [added, deleted, path] = entry.split("\t");
    const renamed = path === "";
    const newPath = renamed ? fields[index + 2] : path;
    if (added === "-" && deleted === "-" && newPath !== undefined) {
      binaries.push(newPath);
    }
    index += renamed ? 3 : 1;
  }
  return binaries;
};

const parseAdded = (diff: string): AddedLine[] => {
  const added: AddedLine[] = [];
  let path: string | undefined;
  let inHunk = false;
  let number = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      path = undefined;
      inHunk = false;
    } else if (!inHunk && line.startsWith("+++ ")) {
      const name = line.slice("+++ ".length);
      path = name === "/dev/null" ? undefined : unquote(name);
    } else if (line.startsWith("@@ ")) {
      inHunk = true;
      // `@@ -a,b +c,d @@`: with -U0, every line of the hunk is added from c on.
      number = Number(/ \+(\d+)/u.exec(line)?.[1] ?? 0);
    } else if (inHunk && path !== undefined && line.startsWith("+")) {
      added.push({ line: line.slice(1), number, path });
      number += 1;
    }
  }
  return added;
};

const ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  "\\": "\\",
  a: "\x07",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
};

/** Undoes git's C-style quoting of a path with unusual characters in it. */
const unquote = (name: string): string =>
  name.startsWith('"') && name.endsWith('"')
    ? new TextDecoder().decode(
        new Uint8Array(
          [
            ...name.slice(1, -1).matchAll(/\\([0-7]{3})|\\(.)|([^\\])/gsu),
          ].flatMap(([, octal, escaped, plain]) => {
            if (octal !== undefined) {
              return [Number.parseInt(octal, 8)];
            } else if (escaped === undefined) {
              return [...new TextEncoder().encode(plain)];
            } else {
              return [...new TextEncoder().encode(ESCAPES[escaped] ?? escaped)];
            }
          }),
        ),
      )
    : name;
