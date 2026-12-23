import { describe, expect, it } from "bun:test";

import { changedFiles } from "./changed-files";

describe("changedFiles", () => {
  it("reads edits, renames and deletions, paths with spaces included", async () => {
    const run = (args: readonly string[]): Promise<string> => {
      expect(args).toEqual([
        "git",
        "diff",
        "--name-status",
        "-z",
        "--find-renames",
        "base...head",
      ]);
      return Promise.resolve(
        "M\0a file.ts\0R087\0old.ts\0new.ts\0D\0gone.ts\0",
      );
    };
    expect(await changedFiles("base", "head", run)).toEqual([
      { path: "a file.ts" },
      { oldPath: "old.ts", path: "new.ts" },
      { path: "gone.ts" },
    ]);
  });

  it("reads a rename onto a path other rules read as a removal and an addition", async () => {
    expect(
      await changedFiles("base", "head", () =>
        Promise.resolve("R100\0docs/a.json\0platform/a/package.json\0"),
      ),
    ).toEqual([{ path: "docs/a.json" }, { path: "platform/a/package.json" }]);
  });
});
