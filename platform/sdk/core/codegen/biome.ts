// Generated files go through Biome before they are written, so a checked-in
// one is what `biome check` leaves alone.

import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "../../../..");
const BIOME = path.join(ROOT, "node_modules/.bin/biome");

/**
 * `text` as `biome <command>` wants it at `target`. Run until it stops
 * changing: one pass can leave a chain biome breaks differently on the next,
 * and the checked-in file must be what a later `biome check` leaves alone.
 */
export const formatted = (
  target: string,
  command: readonly string[],
  text: string,
): string => {
  for (let pass = 0; pass < 5; pass += 1) {
    const next = formattedOnce(target, command, text);
    if (next === text) {
      return text;
    }
    text = next;
  }
  throw new Error(`biome ${command.join(" ")} never settled on ${target}`);
};

const formattedOnce = (
  target: string,
  command: readonly string[],
  text: string,
): string => {
  const biome = Bun.spawnSync(
    [BIOME, ...command, `--stdin-file-path=${target}`],
    { cwd: ROOT, stdin: new TextEncoder().encode(text) },
  );
  if (biome.exitCode === 0) {
    return biome.stdout.toString();
  } else {
    throw new Error(
      `biome ${command.join(" ")} failed: ${biome.stderr.toString()}`,
    );
  }
};
