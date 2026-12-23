import { describe, expect, it } from "bun:test";

import { addedLines, binaryFiles } from "./added-lines";

describe("addedLines", () => {
  it("reads each added line with its file, quoted names included", async () => {
    const run = (args: readonly string[]): Promise<string> => {
      expect(args).toEqual([
        "git",
        "diff",
        "-U0",
        "--no-prefix",
        "--no-color",
        "--no-renames",
        "base...head",
      ]);
      return Promise.resolve(
        [
          "diff --git a.ts a.ts",
          "--- a.ts",
          "+++ a.ts",
          "@@ -1 +1,2 @@",
          "-old",
          "+new one",
          "++plus",
          "diff --git gone.ts gone.ts",
          "+++ /dev/null",
          'diff --git "odd\\tname.ts" "odd\\tname.ts"',
          '+++ "odd\\tname.ts"',
          "@@ -0,0 +1 @@",
          "+x",
          "",
        ].join("\n"),
      );
    };
    expect(await addedLines("base", "head", run)).toEqual([
      { line: "new one", number: 1, path: "a.ts" },
      { line: "+plus", number: 2, path: "a.ts" },
      { line: "x", number: 1, path: "odd\tname.ts" },
    ]);
  });
});

describe("binaryFiles", () => {
  it("lists the files git counts no lines in, at their new path", async () => {
    const run = (args: readonly string[]): Promise<string> => {
      expect(args).toEqual([
        "git",
        "diff",
        "--numstat",
        "-z",
        "--find-renames",
        "base...head",
      ]);
      return Promise.resolve(
        "3\t1\ta.ts\0-\t-\tpayload.bin\0-\t-\t\0old.bin\0new.bin\0",
      );
    };
    expect(await binaryFiles("base", "head", run)).toEqual([
      "payload.bin",
      "new.bin",
    ]);
  });
});
