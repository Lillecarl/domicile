import { describe, expect, it } from "bun:test";

import { codeLayout } from "./code-layout";

const aside = (path: string, ...lines: string[]) => [
  ...codeLayout(path, lines.join("\n")).aside,
];

describe("codeLayout", () => {
  it("sets aside lines that hold only comments, or nothing", () => {
    expect(
      aside(
        "a.ts",
        "// why",
        "",
        "f(); // why",
        "/**",
        " * why",
        " */",
        "g();",
      ),
    ).toEqual([1, 2, 4, 5, 6]);
    expect(aside("a.rs", "/// Reads it.", "fn f() {}", "/* a", "b */")).toEqual(
      [1, 3, 4],
    );
    expect(aside("a.cc", "// why", "int a;")).toEqual([1]);
  });

  it("keeps code beside, in or after what looks like a comment", () => {
    const inside = "// ${evil()}";
    expect(aside("a.ts", "f(`", inside, "/** a", " * b */", "`);")).toEqual([]);
    expect(aside("a.ts", "/* why", " */ evil();")).toEqual([1]);
    expect(aside("a.rs", 'const A: &str = "', "// b", '";')).toEqual([]);
  });

  it("keeps C++ after a comment's opener in a directive's string", () => {
    for (const directive of [
      '#define A "a /* b"',
      "#define A '/*'",
      '#error "/*"',
      '#define A R"(/*)"',
    ]) {
      expect(
        aside("a.cc", directive, "int a = evil();", '"s"', "/* end */"),
      ).not.toContain(2);
    }
  });

  it("sets nothing aside in C++ whose lines are joined, or hold a CR or NUL", () => {
    for (const lines of [
      ["/* a *\\", "/", "evil();", "/* end */"],
      ['#define A "a \\ ', ' /* b"', "evil();", "/* end */"],
      ["// a ??/", "b"],
      ["// a\revil();"],
      ["/* a", "*/", "// a \0", "b"],
    ]) {
      expect(aside("a.cc", ...lines)).toEqual([]);
    }
  });

  it("keeps a comment a tool reads", () => {
    expect(aside("a.ts", "// @ts-ignore", "//# sourceMappingURL=x")).toEqual(
      [],
    );
  });

  it("sets nothing aside in a file it can't parse whole", () => {
    expect(aside("a.sh", "# why", "")).toEqual([]);
    expect(aside("a.ts", "// why", "f(")).toEqual([]);
  });

  it("says where the longest call on a line ends", () => {
    const { callEnds } = codeLayout(
      "a.ts",
      'run(")", [\n  "]",\n  f(),\n]);\nnew A();',
    );
    expect([...callEnds]).toEqual([
      [5, 5],
      [1, 4],
      [3, 3],
    ]);
  });
});
