import { expect, test } from "bun:test";

import type { Skip, Tested } from "./log";
import {
  addEntry,
  formatEntry,
  noteEntry,
  parseEntry,
  removeEntry,
} from "./log";

const PASSED: Tested = {
  at: "2026-12-27T19:52:00Z",
  hardware: "lyra",
  how: "hand",
  note: "",
  result: "passed",
  version: "stable 82e61d5",
  who: "cprussin",
};
const FAILED: Tested = {
  ...PASSED,
  note: "Springs back · every time",
  result: "failed",
};
const SKIPPED: Skip = {
  at: PASSED.at,
  note: "",
  result: "skipped",
  who: "cprussin",
};
const SKIPPED_LINE = "  - **Skipped** · 2026-12-27 19:52 UTC · cprussin";
const PASSED_LINE =
  "  - **Passed** · 2026-12-27 19:52 UTC · cprussin, by hand · stable 82e61d5 · lyra";
const FAILED_LINE = `${PASSED_LINE.replace("Passed", "Failed")} · Springs back · every time`;

test("writes an entry as a line and reads it back", () => {
  expect(formatEntry(PASSED)).toBe(PASSED_LINE);
  expect(parseEntry(PASSED_LINE)).toEqual(PASSED);
  expect(formatEntry(FAILED)).toBe(FAILED_LINE);
  expect(parseEntry(FAILED_LINE)).toEqual(FAILED);
  const agent: Tested = { ...PASSED, how: "agent" };
  expect(parseEntry(formatEntry(agent))).toEqual(agent);
});

test("writes a skip with no version or hardware, and reads it back", () => {
  expect(formatEntry(SKIPPED)).toBe(SKIPPED_LINE);
  expect(parseEntry(SKIPPED_LINE)).toEqual(SKIPPED);
  const noted: Skip = { ...SKIPPED, note: "No Chromecast · or Miracast TV" };
  expect(parseEntry(formatEntry(noted))).toEqual(noted);
});

test("a skip ticks the box, and removing it unticks it", () => {
  const skipped = addEntry("- [ ] a", "a", SKIPPED) ?? "";
  expect(skipped).toBe(`- [x] a\n${SKIPPED_LINE}`);
  expect(removeEntry(skipped, "a", SKIPPED_LINE)).toBe("- [ ] a");
});

test("reads no entry from other lines", () => {
  expect(parseEntry("- [ ] **A.** try a")).toBeUndefined();
  expect(parseEntry("  - **Passed** once")).toBeUndefined();
});

test("keeps an entry on one line, whatever is typed", () => {
  const line = formatEntry({
    ...PASSED,
    hardware: "lyra · docked",
    note: "one\ntwo",
  });
  expect(parseEntry(line)).toMatchObject({
    hardware: "lyra docked",
    note: "one two",
  });
});

const BODY = "intro\n- [ ] **A.** try a\r\n- [ ] **B.** try b\n\nfooter";

test("logs the newest entry first and ticks the box when it passed", () => {
  const failed = addEntry(BODY, "**B.** try b", FAILED);
  expect(failed).toBe(
    `intro\n- [ ] **A.** try a\r\n- [ ] **B.** try b\n${FAILED_LINE}\n\nfooter`,
  );
  expect(addEntry(failed ?? "", "**B.** try b", PASSED)).toBe(
    `intro\n- [ ] **A.** try a\r\n- [x] **B.** try b\n${PASSED_LINE}\n${FAILED_LINE}\n\nfooter`,
  );
  expect(addEntry(BODY, "**A.** try a", PASSED)).toBe(
    `intro\n- [x] **A.** try a\r\n${PASSED_LINE}\r\n- [ ] **B.** try b\n\nfooter`,
  );
});

test("unticks a passed check that fails later", () => {
  const passed = addEntry("- [ ] a", "a", PASSED) ?? "";
  expect(addEntry(passed, "a", FAILED)).toStartWith("- [ ] a\n");
});

test("keeps a tick made before the log, under what's logged after", () => {
  const body = addEntry("- [x] a", "a", FAILED) ?? "";
  expect(body).toBe(`- [ ] a\n${FAILED_LINE}\n  - **Tested** · no details`);
  expect(removeEntry(body, "a", FAILED_LINE)).toBe(
    "- [x] a\n  - **Tested** · no details",
  );
});

test("refuses a check that's missing or appears twice", () => {
  expect(addEntry(BODY, "nope", PASSED)).toBeUndefined();
  expect(addEntry("- [ ] a\n- [x] a", "a", PASSED)).toBeUndefined();
});

test("removes an entry and goes back to the one before it", () => {
  const body = `- [x] a\n${PASSED_LINE}\n${FAILED_LINE}\n- [ ] b`;
  const removed = removeEntry(body, "a", PASSED_LINE);
  expect(removed).toBe(`- [ ] a\n${FAILED_LINE}\n- [ ] b`);
  expect(removeEntry(removed ?? "", "a", FAILED_LINE)).toBe("- [ ] a\n- [ ] b");
  expect(removeEntry(body, "b", PASSED_LINE)).toBeUndefined();
});

test("rewrites an entry's note alone", () => {
  expect(
    noteEntry(`- [x] a\n${PASSED_LINE}`, "a", PASSED_LINE, "slow Wi-Fi"),
  ).toBe(`- [x] a\n${PASSED_LINE} · slow Wi-Fi`);
});
