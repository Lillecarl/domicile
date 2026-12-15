import { describe, expect, it } from "bun:test";

import { hiddenTextFindings } from "./hidden-text";

const flagged = (
  added: readonly { path: string; line: string }[],
  modes: readonly { path: string; mode: string }[] = [],
) => hiddenTextFindings({ added, modes }).map((f) => `${f.rule} ${f.path}`);

describe("hiddenTextFindings", () => {
  it("flags bidi controls and invisible characters", () => {
    expect(
      flagged([
        { line: "const isAdmin = false; /* ‮ } ⁦ */", path: "a.ts" },
        { line: "const x​ = 1;", path: "b.rs" },
        { line: "const ok = 'café ✓';", path: "c.ts" },
      ]),
    ).toEqual(["hidden-text a.ts", "hidden-text b.rs"]);
  });

  it("flags characters that show as nothing, or carry a payload unseen", () => {
    expect(
      flagged(
        [
          "\u00ad",
          "\u115f",
          "\u1160",
          "\u180e",
          "\u3164",
          "\uffa0",
          "\ufe00",
          "\ufe0f",
          "\u{e0001}",
          "\u{e007f}",
          "\u{e0100}",
          "\u{e01ef}",
          "\u034f",
          "\u17b4",
          "\u180b",
          "\u206a",
          "\ufff9",
          "\u{1d173}",
          "\u{1bca0}",
          "\ufff0",
          "\u{e0080}",
          "\u{e01f0}",
          "\u0080",
          "\u009f",
          "\u2800",
          "\u{13430}",
        ].map((hidden, index) => ({
          line: `const s = "a${hidden}";`,
          path: `${index}.ts`,
        })),
      ),
    ).toHaveLength(26);
  });

  it("flags a carriage return and other line ends besides a newline", () => {
    expect(
      flagged([
        { line: '// x\rsystem("id");', path: "a.cc" },
        { line: "echo harmless \\\r", path: "b.sh" },
        { line: "// x\u2028evil()", path: "c.js" },
        { line: "// x\u2029evil()", path: "d.js" },
        { line: "x\u0085y", path: "e.py" },
        { line: "int x = 1;", path: "f.cc" },
      ]),
    ).toEqual([
      "hidden-text a.cc",
      "hidden-text b.sh",
      "hidden-text c.js",
      "hidden-text d.js",
      "hidden-text e.py",
    ]);
  });

  it("flags a URL with a character outside ASCII in its host", () => {
    expect(
      flagged([
        { line: 'fetch("https://gіthub.com/x")', path: "a.ts" },
        { line: 'fetch("https://github.com/café")', path: "b.ts" },
        // Case-insensitive matching would fold "k" and "s" into non-ASCII letters.
        { line: 'url = "https://keys.openpgp.org/s";', path: "c.nix" },
      ]),
    ).toEqual(["lookalike-url a.ts"]);
  });

  it("flags a new symlink or submodule", () => {
    expect(
      flagged(
        [],
        [
          { mode: "120000", path: "link" },
          { mode: "160000", path: "vendor/thing" },
          { mode: "100755", path: "script.sh" },
        ],
      ),
    ).toEqual(["symlink link", "submodule vendor/thing"]);
  });
});
