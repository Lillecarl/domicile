// A harness that waits on its page until it is stopped, for
// `tests/test-a-stopped-harness-is-not-a-failure.sh`. Says `waiting` once its
// page is open and a check is waiting on it.
//
//   bun src/stopped-fixture.ts <marker> [--chromium <path>]

import { parseArgs } from "node:util";

import { launched, said } from "@domicile-desktop/test-harness-stories/harness";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { chromium: { type: "string" } },
});
const [marker] = positionals;
if (marker === undefined) {
  throw new Error(
    "stopped-fixture: give a marker for the browser's command line",
  );
}
const browser = await launched({
  executablePath: values.chromium,
  harness: "test-harness-popovers",
  // Unknown to Chromium, so harmless, and lets the check find the browser.
  options: { args: [`--${marker}`] },
  variable: "DOMICILE_POPOVER_CHROMIUM",
});
const page = await browser.newPage();
const waited = page.waitForFunction(() => false, undefined, { timeout: 0 });
said("waiting");
await waited;
said("FAIL: the wait ended");
process.exit(1);
