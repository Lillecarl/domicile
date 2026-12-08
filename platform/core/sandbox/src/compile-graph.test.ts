import { describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { compileGraph } from "./compile-graph";

/** A directory holding `files`, by their paths in it. */
const tree = async (files: Record<string, string>) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "sandbox-graph-")));
  await Promise.all(
    Object.entries(files).map(async ([path, text]) => {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }),
  );
  return root;
};

describe("compileGraph", () => {
  it("compiles every module the entries reach, each with its package and what its imports resolve to", async () => {
    const root = await tree({
      "app/node_modules/dep/data.json": `{"a": 1}`,
      "app/node_modules/dep/index.js": `const data = require("./data.json"); try { require("absent"); } catch {} module.exports = { data };`,
      "app/node_modules/dep/package.json": `{"name": "dep"}`,
      "app/package.json": `{"name": "app", "type": "module"}`,
      "app/src/lazy.ts": `export const lazy = 1;`,
      "app/src/main.ts": `import { readFileSync } from "node:fs"; import { data, extra } from "dep"; export const run = () => [readFileSync, data, extra, import("./lazy")];`,
    });

    const graph = compileGraph(root, ["app/src/main.ts"]);

    expect(graph.entries).toEqual(["app/src/main.ts"]);
    expect(Object.keys(graph.modules).toSorted()).toEqual([
      "app/node_modules/dep/data.json",
      "app/node_modules/dep/index.js",
      "app/src/lazy.ts",
      "app/src/main.ts",
    ]);
    const main = graph.modules["app/src/main.ts"];
    expect(main?.package).toBe("app");
    expect(main?.builtins).toEqual({ "node:fs": "node:fs" });
    expect(main?.resolved).toEqual({
      "./lazy": "app/src/lazy.ts",
      dep: "app/node_modules/dep/index.js",
    });
    const dep = graph.modules["app/node_modules/dep/index.js"];
    expect(dep?.package).toBe("app/node_modules/dep");
    expect(dep?.missing).toEqual(["absent"]);
    expect(dep?.compiled.kind === "cjs" && dep.compiled.exports).toEqual(
      expect.arrayContaining(["data", "extra"]),
    );
  });

  it("refuses a module outside the root", async () => {
    const outside = await tree({ "out.ts": `export const out = 1;` });
    const root = await tree({
      "app/main.ts": `import { out } from ${JSON.stringify(join(outside, "out.ts"))}; export { out };`,
      "app/package.json": `{"name": "app", "type": "module"}`,
    });

    expect(() => compileGraph(root, ["app/main.ts"])).toThrow(
      `app/main.ts imports ${join(outside, "out.ts")}, which is outside ${root}`,
    );
  });
});
