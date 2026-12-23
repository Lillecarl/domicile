import { expect, test } from "bun:test";

import { setCheck, writeOutcome } from "./tick";

const BODY = "intro\n- [ ] **A.** try a\r\n- [x] **B.** try b\n- [ ] other";

test("ticks and unticks only the named check, keeping every other byte", () => {
  expect(setCheck(BODY, "**A.** try a", true)).toBe(
    "intro\n- [x] **A.** try a\r\n- [x] **B.** try b\n- [ ] other",
  );
  expect(setCheck(BODY, "**B.** try b", false)).toBe(
    "intro\n- [ ] **A.** try a\r\n- [ ] **B.** try b\n- [ ] other",
  );
});

test("refuses a check that's missing or appears twice", () => {
  expect(setCheck(BODY, "nope", true)).toBeUndefined();
  expect(setCheck("- [ ] a\n- [x] a", "a", true)).toBeUndefined();
});

test("tells a clean write from one that raced another edit", () => {
  expect(writeOutcome(["a", "b"], ["a", "b", "c"])).toBe("clean");
  expect(writeOutcome(["a", "b"], ["a", "b"])).toBe("pending");
  expect(writeOutcome(["a", "b"], ["b", "c", "d"])).toBe("raced");
  // The window slid past an old edit: only new ids count.
  expect(writeOutcome(["a", "b"], ["b", "c"])).toBe("clean");
});
