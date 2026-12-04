/**
 * Prints what the gate finds in a change, for `approve` to show before you
 * sign, so it never waits on the gate's run. Run in a repository holding both
 * commits; the engine footprint is the one in `--checkout`, a checkout of
 * main, and the package policy is the one merging the head lands
 * (./merged-onto).
 *
 *   bun src/findings.ts --checkout <main> --base <commit> --head <commit> [--view]
 *
 * Prints `{"head", "fingerprint", "held": [{rule, path, why, verify}],
 * "refused": [{rule, path, why, fix}]}`, where `fingerprint` is what an
 * approval of the held findings signs (./held-fingerprint). With `--view`,
 * also `view`: what approve pages through (./approve-view).
 */
import { parseArgs } from "node:util";

import { addedLines } from "./added-lines";
import { approveView } from "./approve-view";
import { changedContents } from "./changed-contents";
import { changedFiles } from "./changed-files";
import { findingsBetween, reportOf } from "./findings-between";
import { heldFingerprint } from "./held-fingerprint";
import { mergedOnto } from "./merged-onto";
import { packageUses } from "./package-uses";
import { policyChanges } from "./policy-changes";
import { runCommand } from "./run-command";

const { values } = parseArgs({
  options: {
    base: { type: "string" },
    checkout: { type: "string" },
    head: { type: "string" },
    view: { type: "boolean" },
  },
  strict: true,
});
const { base, checkout, head, view } = values;
if (base === undefined || checkout === undefined || head === undefined) {
  throw new Error("--checkout, --base and --head are required");
}
// What merging it lands, as the gate judges it (./merged-onto).
const judged = await mergedOnto(base, head);
if (judged === undefined) {
  throw new Error(
    `${head} doesn't merge cleanly into ${base}: merge it in and fix the conflicts`,
  );
}
const findings = await findingsBetween(base, judged, { checkout });
const report = reportOf(head, findings);
const files = await changedFiles(base, judged);
const manifests = files.filter(({ path }) =>
  /(?:^|\/)package\.json$/u.test(path),
);
process.stdout.write(
  `${JSON.stringify({
    ...report,
    fingerprint: await heldFingerprint(findings.held, base, judged),
    ...(view === true
      ? {
          view: await approveView({
            base,
            changes: policyChanges(
              await changedContents(base, judged, manifests),
              await addedLines(base, judged),
              // What each changed package's code uses, to show beside each
              // entry its policy adds.
              await packageUses(
                judged,
                manifests.map(({ path }) =>
                  path.includes("/")
                    ? path.slice(0, path.lastIndexOf("/"))
                    : ".",
                ),
              ),
            ),
            files,
            findings: report.held,
            head: judged,
            refused: report.refused,
            run: runCommand,
          }),
        }
      : {}),
  })}\n`,
);
