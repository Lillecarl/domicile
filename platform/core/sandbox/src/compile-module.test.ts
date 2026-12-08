import { describe, expect, it } from "bun:test";

import { compileModule } from "./compile-module";

describe("compileModule", () => {
  describe("an ES module", () => {
    it("compiles TypeScript to a record, keeping process.env.NODE_ENV for run time", () => {
      const compiled = compileModule(
        "/p/a.ts",
        `import { b } from "./b"; const n: number = 1; export const a = process.env.NODE_ENV + b + n;`,
        "module",
      );
      expect(compiled.kind).toBe("esm");
      expect(compiled.kind === "esm" && compiled.record.imports).toEqual([
        "./b",
      ]);
      expect(
        compiled.kind === "esm" && compiled.record.__syncModuleProgram__,
      ).toContain("process.env.NODE_ENV");
    });

    it("lists what it imports by name from each module, for a CommonJS one to export", () => {
      const compiled = compileModule(
        "/p/a.js",
        `import d, { x, y as z } from "./x"; import * as ns from "./ns"; export { w } from "./w"; export * from "./all"; ns.k(ns.l);`,
        "module",
      );
      expect(compiled.kind === "esm" && compiled.named).toEqual({
        "./all": [],
        "./ns": ["k", "l"],
        "./w": ["w"],
        "./x": ["x", "y"],
      });
    });

    it("lists the modules it imports by a written-out dynamic import", () => {
      const compiled = compileModule(
        "/p/a.ts",
        `const lazy = () => import("./lazy"); const any = (p: string) => import(p);`,
        "module",
      );
      expect(compiled.kind === "esm" && compiled.dynamic).toEqual(["./lazy"]);
    });

    it("refuses top-level await, which a compartment can't run", () => {
      expect(() =>
        compileModule("/p/main.ts", `await Promise.resolve();`, "module"),
      ).toThrow("/p/main.ts: top-level await");
    });

    it("refuses a direct eval, which a compartment can't run", () => {
      expect(() =>
        compileModule("/p/a.js", `export const f = (s) => eval(s);`, "module"),
      ).toThrow("/p/a.js: SES refuses");
    });
  });

  describe("a CommonJS module", () => {
    it("is a .js file in a CommonJS package with no import or export", () => {
      const compiled = compileModule(
        "/p/a.js",
        `const b = require("./b"); exports.a = b; // import("x") in a comment`,
        "commonjs",
      );
      expect(compiled.kind).toBe("cjs");
      expect(compiled.kind === "cjs" && compiled.imports).toEqual(["./b"]);
      expect(compiled.kind === "cjs" && compiled.exports).toContain("a");
    });

    it("is a .cjs file anywhere", () => {
      expect(
        compileModule("/p/a.cjs", `module.exports = 1;`, "module").kind,
      ).toBe("cjs");
    });

    it("is not a .js file with ES module syntax", () => {
      expect(
        compileModule("/p/a.js", `export const a = 1;`, "commonjs").kind,
      ).toBe("esm");
    });
  });

  it("parses JSON", () => {
    expect(compileModule("/p/a.json", `{"a": [1]}`, "module")).toEqual({
      kind: "json",
      value: { a: [1] },
    });
  });

  it("loads a data file as Bun does, never as code, whatever it holds", () => {
    const code = `globalThis.ran = true; export default "x";`;
    expect(compileModule("/p/a.txt", code, "module")).toEqual({
      kind: "json",
      value: code,
    });
    expect(compileModule("/p/a.toml", `a = 1`, "module")).toEqual({
      kind: "json",
      value: { a: 1 },
    });
    expect(compileModule("/p/a.yaml", `a: 1`, "module")).toEqual({
      kind: "json",
      value: { a: 1 },
    });
  });

  it("refuses a file that is neither code the sandbox runs nor data it knows", () => {
    expect(() => compileModule("/p/a.css", "a {}", "module")).toThrow(
      "/p/a.css: a .css file is neither",
    );
    expect(() => compileModule("/p/a.tsx", "<a />", "module")).toThrow(
      "no JSX yet",
    );
  });

  it("refuses an import with attributes, which can change a file's loader", () => {
    for (const code of [
      `import a from "./a.ts" with { type: "text" }; export { a };`,
      `export * from "./a.ts" with { type: "text" };`,
      `export const a = () => import("./a.ts", { with: { type: "text" } });`,
    ]) {
      expect(() => compileModule("/p/b.ts", code, "module")).toThrow(
        "/p/b.ts: an import with attributes",
      );
    }
  });

  it("refuses a module setting what Bun's transpiler stands in for", () => {
    expect(() =>
      compileModule("/p/a.ts", `var __dirname = ""; export {};`, "module"),
    ).toThrow("/p/a.ts: sets __dirname");
  });

  it("marks a native addon", () => {
    expect(compileModule("/p/a.node", "\u007fELF", "module")).toEqual({
      kind: "addon",
    });
  });
});
