import type { FileMode } from "./file-mode";
import { runCommand } from "./run-command";

/** The mode at `head` of each file `head` changes since its merge base with `base`. */
export const fileModes = async (
  base: string,
  head: string,
  run: typeof runCommand = runCommand,
): Promise<FileMode[]> => {
  // `-z --raw`: `:<old mode> <new mode> <old blob> <new blob> <status>`, then the path.
  const fields = (
    await run([
      "git",
      "diff",
      "--raw",
      "-z",
      "--no-renames",
      `${base}...${head}`,
    ])
  ).split("\0");
  return fields.flatMap((field, index) => {
    const path = fields[index + 1];
    const mode = field.split(" ")[1];
    return field.startsWith(":") && path !== undefined && mode !== undefined
      ? [{ mode, path }]
      : [];
  });
};
