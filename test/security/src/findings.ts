/**
 * Prints what the gate finds in a change, for `approve` to show before you
 * sign, so it never waits on the gate's run. Run in a repository holding both
 * commits; the policy is the one in `--checkout`, a checkout of main.
 *
 *   bun src/findings.ts --checkout <main> --base <commit> --head <commit>
 *
 * Prints `{"head", "fingerprint", "findings": [{rule, path, why, verify}]}`, where
 * `fingerprint` is what an approval signs (./held-fingerprint).
 */
import { parseArgs } from "node:util";

import { findingsBetween, reportOf } from "./findings-between";
import { heldFingerprint } from "./held-fingerprint";

const { values } = parseArgs({
  options: {
    base: { type: "string" },
    checkout: { type: "string" },
    head: { type: "string" },
  },
  strict: true,
});
const { base, checkout, head } = values;
if (base === undefined || checkout === undefined || head === undefined) {
  throw new Error("--checkout, --base and --head are required");
}
const findings = await findingsBetween(base, head, { checkout });
process.stdout.write(
  `${JSON.stringify({
    ...reportOf(head, findings),
    fingerprint: await heldFingerprint(findings, base, head),
  })}\n`,
);
