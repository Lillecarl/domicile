import { describe, expect, it } from "bun:test";

import { verdict } from "./verdict";

const HELD = {
  path: ".github/workflows/e2e.yml",
  rule: "sensitive-path",
  why: "CI.",
};

const REFUSED = {
  path: "src/a.ts",
  rule: "hidden-text",
  why: "A bidi control.",
};

describe("verdict", () => {
  it("passes a change with no findings", () => {
    expect(verdict({ held: [], refused: [] }, false)).toMatchObject({
      description: "Nothing needs approval",
      state: "success",
    });
  });

  it("fails a change with held findings until it is approved", () => {
    expect(verdict({ held: [HELD], refused: [] }, false)).toMatchObject({
      description: "1 finding needs a signed approval",
      state: "failure",
    });
    expect(
      verdict({ held: [HELD, HELD], refused: [] }, false).description,
    ).toBe("2 findings need a signed approval");
    expect(verdict({ held: [HELD], refused: [] }, true)).toMatchObject({
      description: "Approved: 1 finding",
      state: "success",
    });
  });

  it("fails a change with a refused finding, whatever is signed", () => {
    expect(verdict({ held: [HELD], refused: [REFUSED] }, true)).toMatchObject({
      description: "1 problem to fix: no signature passes it",
      state: "failure",
    });
    expect(
      verdict({ held: [], refused: [REFUSED, REFUSED] }, false).description,
    ).toBe("2 problems to fix: no signature passes them");
  });

  it("lists each finding in the summary, a refused one with its fix", () => {
    const { summary } = verdict({ held: [HELD], refused: [REFUSED] }, false);
    expect(summary).toContain(
      "| `sensitive-path` | `.github/workflows/e2e.yml` | CI. |",
    );
    expect(summary).toContain(
      "| `hidden-text` | `src/a.ts` | A bidi control. | Remove the bidi control",
    );
  });
});
