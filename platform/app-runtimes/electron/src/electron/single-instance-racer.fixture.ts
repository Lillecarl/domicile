// An instance for a test: asks for the lock of the app whose `userData` is its
// first argument at the time of its second, and says whether it got it. It
// stays up until its stdin ends, as an instance that holds the lock does.

import { createSingleInstanceLock } from "./single-instance.ts";

const [, , userData = "", at] = process.argv;
const lock = createSingleInstanceLock(
  () => userData,
  () => undefined,
);
while (Date.now() < Number(at)) {
  // Both ask at once only without a turn between.
}
const got = lock.request({
  additionalData: undefined,
  argv: [],
  workingDirectory: "/",
});
process.stdout.write(got ? "got it" : "no");
process.stdin.on("end", () => process.exit(0)).resume();
