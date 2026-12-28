import { describe, expect, it } from "bun:test";

import { firstUri } from "./uri-list";

describe("firstUri", () => {
  it("reads the first address, past the comments", () => {
    expect(
      firstUri("# from a page\r\nhttps://a.example/\r\nhttps://b.example/"),
    ).toBe("https://a.example/");
  });

  it("finds none in a drag of text", () => {
    expect(firstUri("")).toBeUndefined();
  });
});
