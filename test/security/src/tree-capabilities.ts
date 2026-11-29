/**
 * Prints the capability map of the checkout this runs in: what
 * capabilities.json holds.
 *
 *   bun test/security/src/tree-capabilities.ts > test/security/capabilities.json
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { capabilityMap } from "./capability-findings";
import { runCommand } from "./run-command";

const root = (await runCommand(["git", "rev-parse", "--show-toplevel"])).trim();
const files = (await runCommand(["git", "-C", root, "ls-files", "-z"]))
  .split("\0")
  .filter((f) => f !== "");
const roots = files
  .filter(
    (file) => file.endsWith("/package.json") || file.endsWith("/Cargo.toml"),
  )
  .map((file) => dirname(file));
const lines = await Promise.all(
  files
    .filter((file) =>
      /\.(?:ts|tsx|js|jsx|mjs|cjs|rs|cc|cpp|h|mm|gni)$|(?:^|\/)BUILD\.gn$/u.test(
        file,
      ),
    )
    .map(async (path) =>
      (await readFile(join(root, path), "utf8"))
        .split("\n")
        .map((line) => ({ line, path })),
    ),
);
process.stdout.write(
  `${JSON.stringify(capabilityMap(lines.flat(), roots), undefined, 2)}\n`,
);
