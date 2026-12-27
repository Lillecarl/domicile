import { describe, expect, it } from "bun:test";

import { nameOf, passes } from "./plan";

describe("passes", () => {
  it("measures each terminal, then all, then the same backwards", () => {
    expect(passes(2, 1)).toEqual([
      [[], [1], [2], [1, 2]],
      [[1, 2], [2], [1], []],
    ]);
  });

  it("doesn't measure a lone terminal twice", () => {
    expect(passes(1, 1)).toEqual([
      [[], [1]],
      [[1], []],
    ]);
  });

  it("repeats both for each round", () => {
    expect(passes(1, 3)).toHaveLength(6);
  });
});

describe("nameOf", () => {
  it("names the terminals that change", () => {
    expect([[], [2], [1, 2]].map(nameOf)).toEqual([
      "static",
      "terminal 2",
      "terminal 1 + 2",
    ]);
  });
});
