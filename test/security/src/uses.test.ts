import { describe, expect, it } from "bun:test";

import { readsUses, usesInFile } from "./uses";

describe(usesInFile, () => {
  it("places each use on its line, with the line's text", () => {
    expect(
      usesInFile(
        "pkg/src/a.ts",
        'const a = 1;\n  process.env.HOME;\nBun.spawn([\n  "git",\n]);\n',
      ),
    ).toEqual([
      {
        at: 15,
        entry: "HOME",
        key: "env",
        line: 2,
        path: "pkg/src/a.ts",
        text: "process.env.HOME;",
      },
      {
        at: 33,
        entry: "git",
        key: "programs",
        line: 3,
        path: "pkg/src/a.ts",
        text: "Bun.spawn([",
      },
    ]);
  });

  it("reads only code run from a string in tests and the website", () => {
    const text = 'process.env.HOME;\nfetch(url);\neval("1");\n';
    for (const path of ["pkg/src/a.test.ts", "pkg/tests/b.ts", "site/a.ts"]) {
      expect(usesInFile(path, text).map(({ key }) => key)).toEqual(["eval"]);
    }
  });

  it("reads Rust, C++ and GN, and nothing else", () => {
    expect(readsUses("a.rs")).toBe(true);
    expect(readsUses("a.cc")).toBe(true);
    expect(readsUses("BUILD.gn")).toBe(true);
    expect(readsUses("a.tsx")).toBe(true);
    expect(readsUses("a.md")).toBe(false);
    expect(usesInFile("a.md", "process.env.HOME")).toEqual([]);
  });
});
