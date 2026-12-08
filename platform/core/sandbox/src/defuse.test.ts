import { describe, expect, it } from "bun:test";

import { defuse } from "./defuse";

/** What SES's evaluator refuses in a module's text, as `ses/src/transforms.js` tests it. */
const REFUSED = [
  /<!--|-->/,
  /(^|[^.]|\.\.\.)\bimport(\s*(?:\(|\.|\/[/*]))/m,
  /(^|[^.])\beval(\s*\()/m,
];

const refused = (code: string) => REFUSED.some((pattern) => pattern.test(code));

/** What `code`, a script whose last statement is `result = …`, sets `result` to. */
const resultOf = (code: string): unknown =>
  new Function(`let result; ${code}; return result;`)();

describe("defuse", () => {
  it.each([
    ["a string", `result = "<!-- a -->" + 'eval(1)' + "import('x')";`],
    [
      "a template",
      "const v = 1; result = `<!-- ${v} --> import.meta eval(${v})`;",
    ],
    [
      "a regular expression",
      `result = /import\\(|<!--|eval\\(/.test("eval(");`,
    ],
    [
      "a method named import",
      "result = { import(x) { return x + 1; } }.import(1);",
    ],
    [
      "a class method named eval",
      "result = new (class { eval(x) { return x * 2; } })().eval(2);",
    ],
    ["a comment", "// import('x') <!-- eval(1)\nresult = 3;"],
    [
      "a comment holding a line break other than \\n",
      "result = (() => { return /*\r import( */ 42; })();",
    ],
    [
      "a regular expression beside a local RegExp",
      "{ const RegExp = () => 0; result = String(/import(x)/); }",
    ],
    [
      "a string with escaped backslashes",
      `result = "\\\\import(" + "a\\\\-->";`,
    ],
    [
      "a class range and a lookbehind",
      'result = [/[<!-->]/.test(","), /(?<!--)a/.test("--a"), /import\\(/u.flags];',
    ],
  ])("leaves nothing SES refuses in %s, with the same value", (_, code) => {
    const defused = defuse(code, "script");
    expect(refused(code)).toBe(true);
    expect(refused(defused)).toBe(false);
    expect(resultOf(defused)).toEqual(resultOf(code));
  });

  it.each([
    [
      "a tagged template, whose tag reads the raw text",
      "result = String.raw`import(`;",
    ],
    ["an escaped keyword, whose escape would change", `result = "\\import(";`],
  ])("refuses what SES refuses in %s", (_, code) => {
    expect(() => defuse(code, "script")).toThrow();
  });

  it("leaves code SES accepts as it is", () => {
    const code = "const imported = 1; module.eval = 2; x.import(3);";
    expect(defuse(code, "script")).toBe(code);
  });

  it("reads a module's import and export syntax", () => {
    expect(
      refused(
        defuse(`import a from "a"; export const b = "<!--" + a;`, "module"),
      ),
    ).toBe(false);
  });
});
