import type { ChangedFile } from "./changed-file";
import { runCommand } from "./run-command";
import { sameKind } from "./same-kind";

/**
 * The files `head` changes since its merge base with `base`, read from
 * `git diff -z`. A rename from a path other rules read is a file removed and
 * one added, so nothing it held there counts as already judged.
 */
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
      const oldPath = field(fields, index + 1);
      const path = field(fields, index + 2);
      files.push(
        ...(sameKind(oldPath, path)
          ? [{ oldPath, path }]
          : [{ path: oldPath }, { path }]),
      );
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
