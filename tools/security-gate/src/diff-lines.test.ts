import { describe, expect, it } from "bun:test";

import { diffLines, uncountable } from "./diff-lines";

const diff = (path: string, body: string) =>
  `diff --git a/${path} b/${path}\nindex 1..2 100644\n--- a/${path}\n+++ b/${path}\n${body}`;

describe("diffLines", () => {
  it("numbers each added line on the new side and each removed one on the old", () => {
    expect(
      diffLines(
        diff(
          "a.ts",
          "@@ -10,3 +10,3 @@\n keep\n-old\n+new\n keep\n@@ -40 +40,2 @@\n x\n+y\n",
        ),
      ),
    ).toEqual([
      { hunk: 1, line: 11, sign: "-", text: "old" },
      { hunk: 1, line: 11, sign: "+", text: "new" },
      { hunk: 2, line: 41, sign: "+", text: "y" },
    ]);
  });

  it("reads nothing of the header as a line", () => {
    expect(diffLines("diff --git a/x b/x\n--- a/x\n+++ b/x\n")).toEqual([]);
  });
});

describe("uncountable", () => {
  it("is a rename, deletion, mode or binary change, or no hunk", () => {
    expect(uncountable("")).toBe(true);
    expect(
      uncountable(
        "diff --git a/x b/y\nsimilarity index 100%\nrename from x\nrename to y\n",
      ),
    ).toBe(true);
    expect(
      uncountable(`diff --git a/x b/x\nold mode 100644\nnew mode 100755\n`),
    ).toBe(true);
    expect(
      uncountable("diff --git a/x b/x\nBinary files a/x and b/x differ\n"),
    ).toBe(true);
    expect(
      uncountable(
        "diff --git a/l b/l\nnew file mode 120000\nindex 0..1\n--- /dev/null\n+++ b/l\n@@ -0,0 +1 @@\n+/etc\n",
      ),
    ).toBe(true);
    expect(
      uncountable(
        "diff --git a/n b/n\nnew file mode 100644\nindex 0..1\n--- /dev/null\n+++ b/n\n@@ -0,0 +1 @@\n+x\n",
      ),
    ).toBe(false);
    expect(uncountable(diff("x", "@@ -1 +1 @@\n-a\n+b\n"))).toBe(false);
  });

  it("reads only the header, not a hunk line that looks like one", () => {
    expect(
      uncountable(diff("x", "@@ -1 +1,2 @@\n a\n+old mode 100644\n")),
    ).toBe(false);
  });
});
