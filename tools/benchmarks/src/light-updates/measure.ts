import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { isDeepStrictEqual, parseArgs } from "node:util";

import {
  conditions,
  measure,
  readablePackages,
  readClients,
  watchFrames,
} from "./machine";
import { nameOf, passes } from "./plan";
import type { Sample } from "./report";
import { markdown, rowsOf } from "./report";
import { change, readTerminal } from "./terminals";

/**
 * Measures the desktop with its terminals still, then changing a character
 * ten times a second. See the README's "Light updates on real hardware".
 */
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    desktop: { type: "string" },
    rounds: { default: "2", type: "string" },
    seconds: { default: "30", type: "string" },
    settle: { default: "10", type: "string" },
    terminals: { default: "1", type: "string" },
  },
});
const [directory] = positionals;
if (directory === undefined || values.desktop === undefined) {
  throw new Error(
    "usage: measure.ts <directory> --desktop <its name and version> [--terminals 1] [--rounds 2] [--seconds 30] [--settle 10]",
  );
}

const ROOT = "/";

const count = (name: "rounds" | "seconds" | "settle" | "terminals"): number => {
  const value = Number(values[name]);
  if (Number.isInteger(value) && value > 0) {
    return value;
  } else {
    throw new Error(`--${name} is not a count: ${values[name]}`);
  }
};
const terminals = count("terminals");
const seconds = count("seconds");
const settle = count("settle");
const readTerminals = () =>
  Array.from({ length: terminals }, (_, index) =>
    readTerminal(directory, index + 1),
  );

const plan = passes(terminals, count("rounds")).flatMap((pass, index) =>
  pass.map((condition) => ({ condition, pass: index })),
);
const layout = readTerminals();
if (readClients(ROOT).size === 0) {
  throw new Error(
    "no process here says how busy it keeps the graphics card: the driver may not, or this may need root",
  );
}
const before = conditions(ROOT);
const packages = readablePackages(ROOT);
const frames = watchFrames(ROOT);

// This terminal is on the desktop too, so it stays still until the end.
process.stdout.write(
  `Measuring for about ${Math.ceil((plan.length * (seconds + settle)) / 60).toString()} minutes. Leave the computer alone.\n`,
);
const samples: Sample[] = [];
try {
  for (const { condition, pass } of plan) {
    change(directory, condition);
    await wait(settle * 1000);
    const measured = await measure(ROOT, seconds, packages, frames);
    if (!isDeepStrictEqual(readTerminals(), layout)) {
      throw new Error("a terminal changed size, so nothing compares");
    }
    samples.push({ condition, pass, ...measured });
  }
} finally {
  change(directory, []);
  frames?.stop();
}
if (!isDeepStrictEqual(conditions(ROOT), before)) {
  throw new Error("the charger or the power profile changed while measuring");
}

const rows = rowsOf(samples);
const results = join(directory, "results.json");
writeFileSync(
  results,
  JSON.stringify(
    {
      computer: before,
      desktop: values.desktop,
      rows,
      samples: samples.map((sample) => ({
        ...sample,
        condition: nameOf(sample.condition),
      })),
      seconds,
      settle,
      terminals: layout,
    },
    null,
    2,
  ),
);
process.stdout.write(`\n${markdown(rows)}\n\nWritten to ${results}\n`);
