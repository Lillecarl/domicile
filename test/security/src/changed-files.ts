import type { ChangedFile } from "./changed-file";
import { runCommand } from "./run-command";

/** The files `head` changes since its merge base with `base`, read from `git diff -z`. */
export const changedFiles = async (
  base: string,
  head: string,
  run: typeof runCommand = runCommand,
): Promise<ChangedFile[]> =>
  parseNameStatus(
    await run([
      "git",
      "diff",
      "--name-status",
      "-z",
      "--find-renames",
      `${base}...${head}`,
    ]),
  );

const parseNameStatus = (output: string): ChangedFile[] => {
  const fields = output.split("\0");
  const files: ChangedFile[] = [];
  let index = 0;
  while (index < fields.length - 1) {
    const status = field(fields, index);
    if (status.startsWith("R") || status.startsWith("C")) {
      files.push({
        oldPath: field(fields, index + 1),
        path: field(fields, index + 2),
      });
      index += 3;
    } else {
      files.push({ path: field(fields, index + 1) });
      index += 2;
    }
  }
  return files;
};

const field = (fields: readonly string[], index: number): string => {
  const value = fields[index];
  if (value === undefined) {
    throw new Error(`git diff ended inside an entry at field ${index}`);
  } else {
    return value;
  }
};
