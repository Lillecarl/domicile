import { describe, expect, it } from "bun:test";

import { readsUses, usesInFile as usesInFileOf } from "./uses";

/** `usesInFile` in a workspace with no uncounted packages. */
const usesInFile = (path: string, text: string) =>
  usesInFileOf(path, text, new Set());

describe(usesInFileOf, () => {
  it("reads a file named like a test, but with no extension, as shipped", () => {
    expect(
      usesInFileOf(
        "platform/x/src/a.test",
        'import "./tests/n.ts";',
        new Set(),
      ).map(({ key }) => key),
    ).toContain("loadsCode");
  });

  it("places each use on its line, with the line's text", () => {
    expect(
      usesInFile(
        "pkg/src/a.ts",
        'const a = 1;\n  process.env.HOME;\nBun.spawn([\n  "git",\n]);\n',
      ),
    ).toEqual([
      // With no module syntax, a page may load it as a classic script.
      {
        at: 0,
        entry: "const a",
        key: "globals",
        line: 1,
        path: "pkg/src/a.ts",
        text: "const a = 1;",
      },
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
      {
        at: 33,
        entry: "{}",
        key: "env",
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

  it("reads a file named like a standard library header as C++ and as a script", () => {
    const keys = (path: string, text: string) =>
      usesInFile(path, text).map(({ key }) => key);
    expect(
      keys("engine/src/vector", 'int f() { return system("x"); }\n'),
    ).toEqual(["programs"]);
    expect(keys("engine/src/string", "fetch(url);\n")).toEqual(["network"]);
  });

  it("reads a file with no or an unknown extension as a script", () => {
    const text = 'import { writeFileSync } from "node:fs";\nfetch(url);\n';
    for (const path of [
      "pkg/src/setup",
      "pkg/src/entry.dat",
      "pkg/.postcssrc",
      "pkg/src/helper.py",
      "pkg/src/icons.md",
      "pkg/src/a.png",
    ]) {
      expect(readsUses(path)).toBe(true);
      expect(usesInFile(path, text).map(({ key }) => key)).toEqual(["network"]);
    }
    expect(
      usesInFile(
        "pkg/src/view",
        "const a = <div>{process.env.HOME}</div>;\nexport {};\n",
      ).map(({ key }) => key),
    ).toEqual(["env"]);
    expect(usesInFile("LICENSE", "MIT License\n\nCopyright (c) you\n")).toEqual(
      [],
    );
  });

  it("reads a file with no extension as the CommonJS bun runs it as", () => {
    for (const text of [
      "return;\nfetch(url);\n",
      "new.target;\nfetch(url);\n",
    ]) {
      expect(usesInFile("pkg/src/ret", text).map(({ key }) => key)).toEqual([
        "network",
      ]);
    }
  });

  it("reads what a file with no extension uses though no dialect accepts it", () => {
    for (const last of [
      "class A { declare x = 1 }",
      "abstract class A { abstract x = 1 }",
      "class A { x?: number = 1; y!: number = 2 }",
      "class A { constructor(): void {} }",
      "function f(a?: number = 1) {}",
      "function f(...a?: number[]) {}",
      "class A { get x(): number { return 1 } set x(v): void {} }",
      "class A { private private x }",
      "let x!: number = 1;",
      "function f(): asserts { }",
      "class A { abstract m() {} }",
    ]) {
      expect(
        usesInFile("pkg/src/boot", `process.env.HOME;\nfetch(url);\n${last}\n`)
          // Read as a classic script, the declaration is a global too.
          .filter(({ key }) => key !== "globals")
          .map(({ key }) => key),
      ).toEqual(["env", "network"]);
    }
  });

  it("reads what bun's transpiler runs of text oxc can't parse", () => {
    for (const last of [
      "class A { n!() {} }",
      "class A { static n!() {} }",
      "class A { constructor!() {} }",
      "class A { #p!() {} }",
      "class A { [k]!() {} }",
      "abstract class A { abstract n!(): void }",
      "class A { m?() {} n!() {} }",
    ]) {
      expect(
        usesInFile(
          "pkg/src/boot",
          `process.env.HOME;\nfetch(url);\n${last}\n`,
        ).map(({ key, line }) => [key, line]),
      ).toEqual([
        ["env", 1],
        ["network", 1],
        // Read as a classic script, the class is a global.
        ["globals", 1],
      ]);
    }
  });

  it("refuses a macro call in text oxc can't parse, and never runs it", () => {
    const one = 'import { m } from "./mac.ts" with { type: "macro" };\n';
    const two = 'import { m as n } from "./mac.ts" with { type: "macro" };\n';
    for (const text of [
      `${one}m();\nfetch(url);\nclass A { n!() {} }\n`,
      `${one}${two}m();\nn();\nfetch(url);\nclass A { n!() {} }\n`,
      // In a branch only the browser target folds away.
      `${one}if (!process.browser) { m(); }\nclass A { n!() {} }\n`,
      `${one}if (process.env.NODE_ENV === "production") { m(); }\nclass A { n!() {} }\n`,
      `${one}if (false) { m(); }\nclass A { n!() {} }\n`,
      // Past the errors bun keeps, the refusal goes unreported.
      `${one}${"({ __proto__: 1, __proto__: 2 });\n".repeat(256)}m();\nclass A { n!() {} }\n`,
    ]) {
      expect(() => usesInFile("pkg/src/boot", text)).toThrow(
        "calls a macro in text oxc can't parse",
      );
    }
  });

  it("throws on text it can't read to the end, rather than find nothing", () => {
    const sum = Array.from({ length: 20_000 }, () => "+ 1").join("\n");
    expect(() =>
      usesInFile("pkg/src/boot", `fetch(url);\n0 ${sum};\n`),
    ).toThrow("call stack");
  });

  it("reads prose that names a macro as prose", () => {
    expect(
      usesInFile(
        ".changeset/a.md",
        "The gate holds a crate that becomes a proc macro.\n",
      ),
    ).toEqual([]);
  });

  it("reads a C, Objective-C or C++ source or header as C++, whatever its name", () => {
    for (const name of [
      "x.c",
      "x.hpp",
      "x.cxx",
      "x.m",
      "x.C",
      "x.H",
      "x.inl",
    ]) {
      expect(
        usesInFile(
          `platform/core/engine/src/components/domicile/${name}`,
          'int f(void) { return system("id"); }\n',
        ).map(({ key }) => key),
      ).toEqual(["programs"]);
    }
  });

  it("reads Rust, C++, GN and CSS, and not what bun and vite load as data", () => {
    expect(readsUses("a.css")).toBe(true);
    expect(usesInFile("a.css", "process.env.HOME")).toEqual([]);
    expect(
      usesInFile("a.css", "a {}\nb { background: url(//evil.com/x) }").map(
        ({ key, line }) => `${key} ${line.toString()}`,
      ),
    ).toEqual(["network 2"]);
    expect(readsUses("a.rs")).toBe(true);
    expect(readsUses("a.cc")).toBe(true);
    expect(readsUses("BUILD.gn")).toBe(true);
    expect(readsUses("a.tsx")).toBe(true);
    for (const data of [
      "a.json",
      "a.jsonc",
      "a.toml",
      "a.yaml",
      "a.yml",
      "a.html",
      "a.txt",
      "a.xml",
    ]) {
      expect(readsUses(data)).toBe(false);
      expect(usesInFile(data, "process.env.HOME")).toEqual([]);
    }
  });
});
