import { describe, expect, it } from "bun:test";

import { intoDefaultBranch, mergesInto, verdict } from "./verdict";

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

describe("intoDefaultBranch", () => {
  it("leaves a pull request into the default branch to the findings", () => {
    expect(intoDefaultBranch("main", "main")).toBeUndefined();
  });

  it("fails a pull request into any other branch, whatever its findings", () => {
    expect(intoDefaultBranch("evil", "main")).toMatchObject({
      description: "Not into main: only pull requests into main can pass",
      state: "failure",
    });
  });
});

describe("mergesInto", () => {
  it("fails a pull request that doesn't merge cleanly, naming the branch to merge in", () => {
    expect(mergesInto("main")).toMatchObject({
      description: "Does not merge cleanly into main: merge main into it",
      state: "failure",
    });
  });
});

describe("descriptions", () => {
  // post.sh posts a description only when it reads as this plain text, since
  // the job that judged it parsed pull requests' code.
  const POSTABLE = /^[A-Za-z0-9 :,.]{1,140}$/;

  it("posts every description the gate can give", () => {
    const all = [
      verdict({ held: [], refused: [] }, false),
      verdict({ held: [HELD], refused: [] }, false),
      verdict({ held: [HELD, HELD], refused: [] }, false),
      verdict({ held: [HELD], refused: [] }, true),
      verdict({ held: [HELD], refused: [REFUSED] }, true),
      verdict({ held: [], refused: [REFUSED, REFUSED] }, false),
      intoDefaultBranch("evil", "main"),
      mergesInto("main"),
    ];
    for (const v of all) {
      expect(v?.description).toMatch(POSTABLE);
    }
  });

  it("matches the filter post.sh applies", async () => {
    const post = await Bun.file(
      new URL("../scripts/post.sh", import.meta.url),
    ).text();
    expect(post).toContain(`test("${POSTABLE.source}")`);
  });
});
