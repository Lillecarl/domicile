// What the terminals and the measurement tell each other, in one directory.

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import type { Condition } from "./plan";

const Terminal = z.object({
  columns: z.number(),
  rows: z.number(),
});

/** A terminal ready to change. Its size must stay as it is to compare. */
export type Terminal = z.infer<typeof Terminal>;

/** The file that says which terminals change now. */
export const CHANGING = "changing.json";

export const announce = (
  directory: string,
  number: number,
  terminal: Terminal,
): void => {
  writeFileSync(at(directory, number), JSON.stringify(terminal));
};

export const readTerminal = (directory: string, number: number): Terminal => {
  const path = at(directory, number);
  if (!existsSync(path)) {
    const program = join(import.meta.dir, "terminal.ts");
    throw new Error(
      `terminal ${number.toString()} isn't running: start it with bun ${program} ${directory} ${number.toString()}`,
    );
  }
  return Terminal.parse(JSON.parse(readFileSync(path, "utf8")));
};

export const change = (directory: string, condition: Condition): void => {
  // Renamed into place, so no terminal reads it half written.
  const next = join(directory, "next.json");
  writeFileSync(next, JSON.stringify(condition));
  renameSync(next, join(directory, CHANGING));
};

export const changingNow = (directory: string): Condition =>
  z
    .array(z.number())
    .parse(JSON.parse(readFileSync(join(directory, CHANGING), "utf8")));

const at = (directory: string, number: number): string =>
  join(directory, `terminal-${number.toString()}.json`);
