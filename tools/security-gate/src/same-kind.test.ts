import { describe, expect, it } from "bun:test";

import { sameKind } from "./same-kind";

describe("sameKind", () => {
  it("tells a path the rules read from one they don't", () => {
    for (const [from, to] of [
      ["docs/a.json", "platform/a/package.json"],
      ["docs/a.patch", "platform/core/engine/patches/0001-a.patch"],
      ["docs/a.yml", ".github/workflows/a.yml"],
      ["docs/a.txt", "platform/a/src/a.ts"],
      ["docs/a.txt", "platform/a/Cargo.toml"],
      ["docs/a.txt", "patches/a.patch"],
    ] as const) {
      expect([from, to, sameKind(from, to)]).toEqual([from, to, false]);
      expect([to, from, sameKind(to, from)]).toEqual([to, from, false]);
    }
  });

  it("takes a manifest as new wherever it moves", () => {
    expect(sameKind("platform/a/package.json", "platform/b/package.json")).toBe(
      false,
    );
  });

  it("takes a move the same rules read on both sides as one file", () => {
    for (const [from, to] of [
      [
        "platform/core/engine/patches/0001-a.patch",
        "platform/core/engine/patches/0002-a.patch",
      ],
      ["platform/a/src/a.ts", "platform/a/src/b.ts"],
      ["docs/a.md", "docs/b.md"],
    ] as const) {
      expect([from, to, sameKind(from, to)]).toEqual([from, to, true]);
    }
  });
});
