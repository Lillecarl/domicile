/**
 * Prints what the gate finds in a change, for `approve` to show before you
 * sign, so it never waits on the gate's run. Run in a repository holding both
 * commits; the policy is the one in `--checkout`, a checkout of main.
 *
 *   bun src/findings.ts --checkout <main> --base <commit> --head <commit>
 *
 * Prints `{"head", "findings": [{rule, path, why, verify}]}`.
 */
import { parseArgs } from "node:util";

import { findingsBetween, reportOf } from "./findings-between";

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
process.stdout.write(
  `${JSON.stringify(reportOf(head, await findingsBetween(base, head, { checkout })))}\n`,
);
