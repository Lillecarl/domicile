import { describe, expect, it } from "bun:test";

import { verdict } from "./verdict";

const FINDING = {
  path: ".github/workflows/e2e.yml",
  rule: "sensitive-path",
  why: "CI.",
};

describe("verdict", () => {
  it("passes a change with no findings", () => {
    expect(verdict([], false)).toMatchObject({
      description: "Nothing needs approval",
      state: "success",
    });
  });

  it("fails a change with findings until it is approved", () => {
    expect(verdict([FINDING], false)).toMatchObject({
      description: "1 finding needs a signed approval",
      state: "failure",
    });
    expect(verdict([FINDING, FINDING], false).description).toBe(
      "2 findings need a signed approval",
    );
    expect(verdict([FINDING], true)).toMatchObject({
      description: "Approved: 1 finding",
      state: "success",
    });
  });

  it("lists each finding in the summary", () => {
    expect(verdict([FINDING], false).summary).toContain(
      "| `sensitive-path` | `.github/workflows/e2e.yml` | CI. |",
    );
  });
});
