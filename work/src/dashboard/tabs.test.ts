import { expect, test } from "bun:test";

import { TABS, tabOf } from "./Dashboard";

test("each tab is linkable by its hash; anything else opens the first", () => {
  expect(TABS).toEqual(["work", "everything", "verify"]);
  for (const t of TABS) {
    expect(tabOf(`#${t}`)).toBe(t);
  }
  expect(tabOf("")).toBe("work");
  expect(tabOf("#nope")).toBe("work");
});
