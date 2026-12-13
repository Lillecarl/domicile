import { describe, expect, it } from "bun:test";

import { cardTitles } from "./card-titles";

describe("cardTitles", () => {
  it("lists every title that fits", () => {
    expect(cardTitles([])).toEqual({ more: 0, shown: [] });
    expect(cardTitles(["a", "b", "c", "d", "e"])).toEqual({
      more: 0,
      shown: ["a", "b", "c", "d", "e"],
    });
  });

  it("keeps the last line for how many more there are", () => {
    expect(cardTitles(["a", "b", "c", "d", "e", "f"])).toEqual({
      more: 2,
      shown: ["a", "b", "c", "d"],
    });
    expect(cardTitles(["a", "b", "c", "d", "e", "f", "g", "h", "i"])).toEqual({
      more: 5,
      shown: ["a", "b", "c", "d"],
    });
  });
});
