import { describe, expect, it } from "bun:test";

import { splitEnding } from "./split-ending";

describe("splitEnding", () => {
  it("splits before the last dot", () => {
    expect(splitEnding("photo.png")).toStrictEqual(["photo", ".png"]);
    expect(splitEnding("backup.tar.gz")).toStrictEqual(["backup.tar", ".gz"]);
  });

  it("finds no ending in a name without one", () => {
    expect(splitEnding("README")).toStrictEqual(["README", ""]);
    expect(splitEnding(".bashrc")).toStrictEqual([".bashrc", ""]);
  });

  it("finds no ending where it is too long to be one", () => {
    expect(splitEnding("v1.2 of the quarterly report")).toStrictEqual([
      "v1.2 of the quarterly report",
      "",
    ]);
  });
});
