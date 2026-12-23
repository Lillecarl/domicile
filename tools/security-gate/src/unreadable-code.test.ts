import { describe, expect, it } from "bun:test";

import { unreadableCodeFindings } from "./unreadable-code";

const flagged = (
  lines: readonly { path: string; line: string }[],
  binaries: string[] = [],
) =>
  unreadableCodeFindings({ added: lines, binaries }).map(
    (f) => `${f.rule} ${f.path}`,
  );

describe("unreadableCodeFindings", () => {
  it("flags a binary file, but not an image, video or font", () => {
    expect(
      flagged(
        [],
        [
          "tools/payload.bin",
          "docs/media/hero.png",
          "ui/src/fonts/inter.woff2",
        ],
      ),
    ).toEqual(["binary-file tools/payload.bin"]);
  });

  it("flags a grit condition in the engine's tree, which grit runs as Python", () => {
    expect(
      flagged([
        {
          line: '// <if expr="().__class__">',
          path: "platform/core/engine/src/ui/webui/resources/x.ts",
        },
        {
          line: "// <if ",
          path: "platform/core/engine/src/ui/webui/resources/y.ts",
        },
        { line: '<if expr="x">', path: "shells/x/src/a.ts" },
      ]),
    ).toEqual([
      "dynamic-code platform/core/engine/src/ui/webui/resources/x.ts",
      "dynamic-code platform/core/engine/src/ui/webui/resources/y.ts",
    ]);
  });

  it("flags code that is built at runtime or hidden in encodings", () => {
    expect(
      flagged([
        { line: 'eval "$code"', path: "a.sh" },
        { line: "eval(code)", path: "b.py" },
        { line: "const s = String.fromCharCode(104, 105);", path: "c.ts" },
        { line: "const s = atob(x);", path: "d.ts" },
        { line: 'const host = "\\x65vil";', path: "e.ts" },
        { line: `const blob = "${"QUJD".repeat(60)}";`, path: "f.rs" },
        { line: `const key = "${"ab".repeat(70)}";`, path: "g.nix" },
        { line: "x ".repeat(501), path: "h.mjs" },
      ]),
    ).toEqual([
      "dynamic-code a.sh",
      "dynamic-code b.py",
      "encoded-text c.ts",
      "encoded-text d.ts",
      "encoded-text e.ts",
      "encoded-blob f.rs",
      "encoded-blob g.nix",
      "minified h.mjs",
    ]);
  });

  it("passes ordinary code, escapes in a shell script, and code a policy lists", () => {
    expect(
      flagged([
        { line: "const f = new Function(body);", path: "x.ts" },
        { line: "eval(code)", path: "y.js" },
        { line: "const evaluate = (x: number) => x;", path: "a.ts" },
        { line: "printf '\\x1b[0m'", path: "b.sh" },
        { line: "A page never calls `eval(code)`.", path: "docs/CLI.md" },
        { line: `FILTER="${"Suite.*:".repeat(200)}"`, path: "unit-tests.sh" },
        {
          line: '  integrity: "sha512-' + "A".repeat(86) + '==",',
          path: "bun.lock",
        },
      ]),
    ).toEqual([]);
  });

  it("passes a generated file, which the gate makes from its source instead", () => {
    expect(
      flagged([
        {
          line: "eval(x)",
          path: "platform/core/engine/src/third_party/blink/renderer/modules/domicile/domicile_layer.js",
        },
      ]),
    ).toEqual([]);
  });

  it("flags a file name with a control character or undecodable bytes in it", () => {
    expect(flagged([{ line: "x", path: "odd\tname.ts" }])).toEqual([
      "unusual-name odd\tname.ts",
    ]);
    // Bytes that aren't UTF-8, as git's output decodes them.
    expect(flagged([{ line: "x", path: "odd\ufffdname.ts" }])).toEqual([
      "unusual-name odd\ufffdname.ts",
    ]);
  });

  it("reports a file once per rule", () => {
    expect(
      flagged([
        { line: "eval $a", path: "a.sh" },
        { line: "eval $b", path: "a.sh" },
      ]),
    ).toEqual(["dynamic-code a.sh"]);
  });
});
