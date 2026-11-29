import { describe, expect, it } from "bun:test";

import { fileModes } from "./file-modes";

describe("fileModes", () => {
  it("reads each changed file's new mode", async () => {
    const run = (args: readonly string[]): Promise<string> => {
      expect(args).toEqual([
        "git",
        "diff",
        "--raw",
        "-z",
        "--no-renames",
        "base...head",
      ]);
      return Promise.resolve(
        ":000000 120000 0000000 abc1234 A\0link\0:100644 100755 abc1234 def5678 M\0run.sh\0",
      );
    };
    expect(await fileModes("base", "head", run)).toEqual([
      { mode: "120000", path: "link" },
      { mode: "100755", path: "run.sh" },
    ]);
  });
});
