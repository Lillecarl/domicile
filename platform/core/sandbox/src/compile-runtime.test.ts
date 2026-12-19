import { describe, expect, it } from "bun:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writeRuntime } from "./compile-runtime";

/** A directory holding `files`, by their names. */
const directory = async (files: Record<string, string>) => {
  const root = await mkdtemp(join(tmpdir(), "sandbox-runtime-"));
  await Promise.all(
    Object.entries(files).map(([name, text]) =>
      writeFile(join(root, name), text),
    ),
  );
  return root;
};

describe("writeRuntime", () => {
  it("writes the loader and each file it reaches as JavaScript, importing each other's .js", async () => {
    const sources = await directory({
      "a.ts": `export type A = number; export const a: A = 1; export * from "./b.ts";`,
      "b.ts": `export const b = (x: string): string => x;`,
      "loader.ts": `import { join } from "node:path"; import type { A } from "./a.ts"; import { a } from "./a.ts"; const lazy = () => import("./b.ts"); const dynamic = (s: string) => import(s); export const all: A[] = [a]; void [join, lazy, dynamic];`,
      "unreached.ts": `export const unreached = 1;`,
    });
    const output = join(sources, "dist");

    const written = writeRuntime(sources, output);

    expect(written.toSorted()).toEqual(["a.js", "b.js", "loader.js"]);
    const loader = await readFile(join(output, "loader.js"), "utf8");
    expect(loader).toContain(`from "./a.js"`);
    expect(loader).toContain(`import("./b.js")`);
    expect(loader).not.toContain(".ts");
    expect(loader).not.toContain(": A");
    expect(await readFile(join(output, "a.js"), "utf8")).toContain(
      `from "./b.js"`,
    );
  });

  it("refuses a relative import the written runtime wouldn't find", async () => {
    const sources = await directory({
      "loader.ts": `import { x } from "../elsewhere/x.ts"; void x;`,
    });

    expect(() => writeRuntime(sources, join(sources, "dist"))).toThrow(
      "../elsewhere/x.ts",
    );
  });

  it("refuses a TypeScript file of another package, which would load Node's stripper", async () => {
    const sources = await directory({
      "loader.ts": `import { x } from "@scope/pkg/src/x.ts"; void x;`,
    });

    expect(() => writeRuntime(sources, join(sources, "dist"))).toThrow(
      "@scope/pkg/src/x.ts",
    );
  });

  it("refuses a file Bun's transpiler gives require from import.meta, which Node lacks", async () => {
    const sources = await directory({
      "loader.ts": `export const path = require("node:path");`,
    });

    expect(() => writeRuntime(sources, join(sources, "dist"))).toThrow(
      "createRequire",
    );
  });

  it("writes the sandbox's own runtime", async () => {
    const output = await mkdtemp(join(tmpdir(), "sandbox-runtime-"));

    const written = writeRuntime(import.meta.dirname, output);

    expect(written).toContain("loader.js");
    expect(written).toContain("run-graph.js");
    expect(written).toContain("membrane.js");
  });
});
