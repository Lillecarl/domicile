import type { ChangedContent } from "./changed-content";
import type { ChangedFile } from "./changed-file";
import { runCommand } from "./run-command";

/** The text of each file before (at the merge base) and after (at `head`) the change. */
export const changedContents = async (
  base: string,
  head: string,
  files: readonly ChangedFile[],
  run: typeof runCommand = runCommand,
): Promise<ChangedContent[]> => {
  const mergeBase = (await run(["git", "merge-base", base, head])).trim();
  return Promise.all(
    files.map(async (file) => {
      const after = await textAt(head, file.path, run);
      const before = await textAt(mergeBase, file.oldPath ?? file.path, run);
      return {
        path: file.path,
        ...(after === undefined ? {} : { after }),
        ...(before === undefined ? {} : { before }),
      };
    }),
  );
};

/** A file's text at a commit, or `undefined` when the commit has no such file. */
const textAt = async (
  commit: string,
  path: string,
  run: typeof runCommand,
): Promise<string | undefined> => {
  const listed = await run([
    "git",
    // A name such as `:/x` is a pathspec that names another place.
    "--literal-pathspecs",
    "ls-tree",
    "--name-only",
    "-z",
    commit,
    "--",
    path,
  ]);
  return listed === "" ? undefined : run(["git", "show", `${commit}:${path}`]);
};
