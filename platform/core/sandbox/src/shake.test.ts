import { describe, expect, it } from "bun:test";

import { parse } from "@babel/parser";

import type { GraphModule } from "./graph.ts";
import { ALL, modulesRun, usesOf } from "./shake.ts";
import type { SyntaxNode } from "./syntax.ts";

const uses = (code: string) =>
  usesOf(parse(code, { sourceType: "module" }).program as SyntaxNode);

const membersOf = (code: string) => uses(code).bindings[0]?.members;

describe("usesOf", () => {
  it("reads the members a module reads off a binding by name", () => {
    expect(
      membersOf(
        `import * as ns from "s"; ns.a(); ns.b; const { c, d: e } = ns;`,
      ),
    ).toEqual(["a", "b", "c", "d"]);
  });

  it("takes a binding used any other way as used whole", () => {
    for (const use of [
      "ns[key]",
      "f(ns)",
      "const { a, ...rest } = ns",
      "const { [k]: a } = ns",
      "const copy = ns",
      "typeof ns",
    ]) {
      expect(membersOf(`import * as ns from "s"; ${use};`)).toBe(ALL);
    }
  });

  it("tells a re-exported binding from one the module's own code reads", () => {
    const passed = uses(`import * as ns from "s"; export { ns, ns as other };`);
    expect(passed.bodied).toBe(false);
    expect(passed.bindings).toEqual([
      { imported: ALL, members: [], passes: ["ns", "other"], source: "s" },
    ]);
    expect(uses(`import { a } from "s"; export { a }; a();`).bodied).toBe(true);
  });

  it("lists re-exports, `export *` and imports run for their effects", () => {
    expect(
      uses(
        `import "run"; export * from "star"; export * as ns from "n"; export { a as b } from "x";`,
      ),
    ).toEqual({
      bindings: [],
      bodied: false,
      reexports: [
        { exported: "ns", imported: ALL, source: "n" },
        { exported: "b", imported: "a", source: "x" },
      ],
      runs: ["run"],
      stars: ["star"],
    });
  });
});

/** An ES module of `pkg` with `code`, whose links resolve as `resolved`. */
const esm = (
  pkg: string,
  code: string,
  record: { exports: string[]; imports: string[]; reexports: string[] },
  resolved: Record<string, string>,
): GraphModule => ({
  builtins: {},
  compiled: {
    dynamic: [],
    kind: "esm",
    named: {},
    record: { __syncModuleProgram__: "", ...record },
    uses: uses(code),
  },
  missing: [],
  package: pkg,
  resolved,
});

describe("modulesRun", () => {
  it("runs what a module runs, which can't stand in, needs: here, one with a CommonJS module's names", () => {
    const modules = new Map<string, GraphModule>([
      [
        "e.js",
        esm(
          "app",
          `export * from "a";`,
          { exports: [], imports: ["a"], reexports: ["a"] },
          { a: "p/a.js" },
        ),
      ],
      [
        "p/a.js",
        esm(
          "p",
          `import { x } from "b"; export const y = x.length; export * from "c";`,
          { exports: ["y"], imports: ["b", "c"], reexports: ["c"] },
          { b: "p/b.js", c: "p/c.cjs" },
        ),
      ],
      [
        "p/b.js",
        esm(
          "p",
          `export const x = "hi";`,
          { exports: ["x"], imports: [], reexports: [] },
          {},
        ),
      ],
      [
        "p/c.cjs",
        {
          builtins: {},
          compiled: {
            dynamic: [],
            exports: [],
            functor: "",
            imports: [],
            kind: "cjs",
            reexports: [],
          },
          missing: [],
          package: "p",
          resolved: {},
        },
      ],
    ]);
    expect(
      [
        ...modulesRun(["e.js"], modules, (path) => path.startsWith("p/")),
      ].toSorted(),
    ).toEqual(["e.js", "p/a.js", "p/b.js", "p/c.cjs"]);
  });
});
