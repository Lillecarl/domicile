import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import {
  markdown,
  parseRun,
  provenance,
  summarize,
  unpublishable,
} from "./summary";

/**
 * Summarizes every run's JSON under the directory given, recursively: prints
 * markdown tables and writes `summary.json` beside the runs.
 */
const [directory, asked, listed, ended] = process.argv.slice(2);
if (directory === undefined) {
  throw new Error(
    "usage: main.ts <directory of run JSON> [runs per group] [desktops asked for, as a JSON list] [the measuring job's result]",
  );
}
const expected = asked === undefined ? undefined : Number(asked);
if (expected !== undefined && !(Number.isInteger(expected) && expected > 0)) {
  throw new Error(`runs per group is not a count: ${String(asked)}`);
}

const desktops = listed === undefined ? undefined : JSON.parse(listed);
if (
  desktops !== undefined &&
  !(
    Array.isArray(desktops) &&
    desktops.every((desktop) => typeof desktop === "string")
  )
) {
  throw new Error(`desktops is not a JSON list of names: ${String(listed)}`);
}
if (desktops !== undefined && new Set(desktops).size !== desktops.length) {
  throw new Error(`a desktop is listed twice: ${String(listed)}`);
}

const files = readdirSync(directory, { encoding: "utf8", recursive: true });
// A night that stopped before its end says why (the workflow writes it):
// such a night is never published, whatever runs it finished.
const stopped = files
  .filter((file) => basename(file) === "night-stopped.txt")
  .toSorted()
  .map((file) =>
    readFileSync(join(directory, file), "utf8").trim().replace(/\s+/g, " "),
  );

const runs = files
  .filter((file) => file.endsWith(".run.json"))
  .toSorted()
  .map((file) => parseRun(readFileSync(join(directory, file), "utf8")));

if (runs.length === 0) {
  throw new Error(`no *.run.json under ${directory}`);
}

const rows = summarize(runs);
// Whether these are results to publish rides with them, not only in the
// markdown: a reader of the JSON alone sees it too.
// How the job that measured ended (GitHub's `needs.<job>.result`): a night
// canceled or timed out after its last result was uploaded is still not
// one to publish.
const jobResult = ended;
const reasons = unpublishable(rows, expected, desktops, stopped, jobResult);
// The overview trace measures nothing: summarizing it is a mistake, which
// fails the job.
const overviewOnly =
  rows.length > 0 && rows.every((row) => row.workload === "overview");
writeFileSync(
  join(directory, "summary.json"),
  JSON.stringify(
    {
      // What the night was asked for, beside what it found: a desktop or
      // run count left out shows here.
      asked: { desktops: desktops ?? null, runs: expected ?? null },
      // The Bun that made this file: re-derive it with the same one.
      bun: process.versions.bun ?? null,
      // The commit the runs' code came from: re-derive this file there.
      commit: runs.find((run) => run.commit !== undefined)?.commit ?? null,
      // How the measuring job ended, as given: re-derive with the same.
      jobResult: jobResult ?? null,
      publishable: reasons.length === 0,
      reasons,
      rows,
      // The workflow's run number: a gap between published nights' numbers
      // shows a night that isn't among them.
      runNumber:
        runs.find((run) => run.runNumber !== undefined)?.runNumber ?? null,
    },
    null,
    2,
  ),
);
// What code and engine made these numbers, first: a reader of the log
// alone sees which build the tables are of.
// biome-ignore lint/suspicious/noConsole: the summary is the output
console.log(
  `${provenance(rows)} Asked for: ${desktops === undefined ? "desktops not given" : (desktops as string[]).join(", ")}; ${expected === undefined ? "runs not given" : `${String(expected)} runs each`}.\n`,
);
// biome-ignore lint/suspicious/noConsole: the summary is the output
console.log(markdown(rows, expected, desktops, stopped, jobResult));
if (overviewOnly) {
  throw new Error(
    "only the overview trace, which measures nothing: summarizing it is a mistake",
  );
}
