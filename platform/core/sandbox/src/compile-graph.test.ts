import { describe, expect, it } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { compileGraph, dependencyName, writeGraphs } from "./compile-graph";
import { graphFileOf, graphSchema } from "./graph";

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

  it("gives each own package its policy's grants, and each dependency what they grant it by name", async () => {
    const root = await tree({
      "app/main.ts": `import { createRequire } from "node:module"; const load = createRequire(import.meta.url); export const run = () => load("dep");`,
      "app/node_modules/.bun/dep@1.0.0/node_modules/dep/index.js": `exports.a = 1;`,
      "app/node_modules/.bun/dep@1.0.0/node_modules/dep/package.json": `{"name": "dep", "policy": {"eval": {"x": {"files": {"index.js": 1}, "why": ""}}}}`,
      "app/node_modules/dep": "",
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {
          dependencies: {
            dep: { env: { CI: { why: "" } }, network: { why: "" } },
          },
          env: { HOME: { files: { "main.ts": 1 }, why: "" } },
          layer: "app",
        },
        type: "module",
      }),
    });
    await rm(join(root, "app/node_modules/dep"));
    await symlink(
      join(root, "app/node_modules/.bun/dep@1.0.0/node_modules/dep"),
      join(root, "app/node_modules/dep"),
    );

    const graph = compileGraph(root, ["app/main.ts"]);

    // A `require` that `createRequire` made loads through the graph.
    expect(graph.modules["app/main.ts"]?.resolved).toEqual({
      dep: "app/node_modules/.bun/dep@1.0.0/node_modules/dep/index.js",
    });
    expect(graph.packages).toEqual({
      app: {
        dependency: false,
        grants: { env: { HOME: { files: { "main.ts": 1 } } } },
      },
      "app/node_modules/.bun/dep@1.0.0/node_modules/dep": {
        dependency: true,
        grants: { env: ["CI"], eval: false, network: true, programs: [] },
        name: "dep",
      },
    });
  });

  it("counts no grant from a package only a dependency imports", async () => {
    const root = await tree({
      "app/main.ts": `import { read } from "dep"; export const run = () => read();`,
      "app/node_modules/.bun/dep@1.0.0/node_modules/dep/index.js": `export const read = () => globalThis.never && import("../../../../../../other/x.js");`,
      "app/node_modules/.bun/dep@1.0.0/node_modules/dep/package.json": `{"name": "dep", "type": "module"}`,
      "app/node_modules/dep": "",
      "app/package.json": `{"name": "app", "policy": {}, "type": "module"}`,
      "other/package.json": JSON.stringify({
        name: "other",
        policy: { dependencies: { dep: { env: { SECRET: { why: "" } } } } },
        type: "module",
      }),
      "other/x.js": `export {};`,
    });
    await rm(join(root, "app/node_modules/dep"));
    await symlink(
      join(root, "app/node_modules/.bun/dep@1.0.0/node_modules/dep"),
      join(root, "app/node_modules/dep"),
    );

    const graph = compileGraph(root, ["app/main.ts"]);

    expect(Object.keys(graph.packages)).toContain("other");
    expect(
      graph.packages["app/node_modules/.bun/dep@1.0.0/node_modules/dep"],
    ).toMatchObject({ grants: { env: [] }, name: "dep" });
  });

  it("names a dependency by the store folder Bun installed it in", () => {
    expect(
      dependencyName(
        "a/node_modules/.bun/@s+p@1.0.0+0123456789abcdef/node_modules/@s/p/sub",
      ),
    ).toBe("@s/p");
    expect(
      dependencyName("node_modules/.bun/zod@4.1.0/node_modules/zod/v4/core"),
    ).toBe("zod");
    // Not where Bun installs a package: one a package carries, an npm
    // alias's, or a hoisted install's.
    expect(
      dependencyName(
        "node_modules/.bun/evil@1.0.0/node_modules/evil/node_modules/rolldown",
      ),
    ).toBeUndefined();
    expect(
      dependencyName(
        "node_modules/.bun/evil@1.0.0/node_modules/evil/x/node_modules/.bun/rolldown@1.0.0/node_modules/rolldown",
      ),
    ).toBeUndefined();
    expect(
      dependencyName("node_modules/.bun/evil@1.0.0/node_modules/rolldown"),
    ).toBeUndefined();
    expect(dependencyName("node_modules/zod")).toBeUndefined();
    // A tarball's, named from its own package.json.
    expect(
      dependencyName(
        "node_modules/.bun/dbus-next@+tmp+evil.tgz+0123/node_modules/dbus-next",
      ),
    ).toBeUndefined();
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

describe("writeGraphs", () => {
  it("writes each entry's graph to its own file, holding only the modules that entry reaches", async () => {
    const root = await tree({
      "app/big.ts": `export const big = 1;`,
      "app/build.ts": `import { big } from "./big.ts"; export { big };`,
      "app/package.json": `{"name": "app", "type": "module"}`,
      "app/run.ts": `export const run = 1;`,
    });
    const graphs = join(root, "graphs");

    writeGraphs(root, ["app/build.ts", "app/run.ts"], graphs);

    const read = async (entry: string) =>
      graphSchema.parse(
        JSON.parse(await readFile(graphFileOf(graphs, entry), "utf8")),
      );
    const build = await read("app/build.ts");
    expect(build.entries).toEqual(["app/build.ts"]);
    expect(Object.keys(build.modules).toSorted()).toEqual([
      "app/big.ts",
      "app/build.ts",
    ]);
    const run = await read("app/run.ts");
    expect(run.entries).toEqual(["app/run.ts"]);
    expect(Object.keys(run.modules)).toEqual(["app/run.ts"]);
  });
});
