import { describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { env } from "node:process";

import { sandboxedEnv } from "../sandboxed-env";

/** A directory holding `files`, by their paths in it. */
const tree = async (files: Record<string, string>) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "sandbox-run-")));
  await Promise.all(
    Object.entries(files).map(async ([path, text]) => {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }),
  );
  return root;
};

/** Runs `entry`, a path under `root`, as a Domicile install's wrappers run one. */
const runSandboxed = async (
  root: string,
  entry: string | undefined,
  args: readonly string[] = [],
  sandboxed = true,
) => {
  const child = Bun.spawn(
    ["bun", ...(entry === undefined ? [] : [join(root, entry)]), ...args],
    {
      env: {
        ...env,
        ...(sandboxed ? await sandboxedEnv(root, ["app/main.ts"]) : {}),
      },
      stderr: "pipe",
      stdout: "pipe",
    },
  );
  return {
    code: await child.exited,
    stderr: await new Response(child.stderr).text(),
    stdout: await new Response(child.stdout).text(),
  };
};

const APP = {
  "app/data.json": `{"a": 1}`,
  "app/lazy.mjs": `export const value = 42;`,
  "app/lazy.ts": `export const lazy = "lazy";`,
  "app/lib/index.mjs": `export default function () {}`,
  "app/loads.cjs": `exports.load = () => import("./lazy.mjs").then((m) => m.value + ":" + require.resolve("fs"));`,
  "app/main.ts": `
import { EventEmitter } from "node:events";
import Module from "node:module";
import cjs, { named } from "dep";
import { seen } from "esm-dep";
import data from "./data.json";
(globalThis as Record<string, unknown>).fromApp = true;
const outside = process.argv[2];
const run = async () => {
  console.log(JSON.stringify({
    argv: process.argv.slice(2),
    cjsDefault: typeof cjs,
    data,
    depSees: seen(),
    dir: import.meta.dir,
    emitter: typeof EventEmitter,
    frozen: Object.isFrozen(Array.prototype),
    lazy: (await import("./lazy")).lazy,
    module: typeof Module,
    named,
    now: typeof Date.now(),
    outside: outside === undefined ? undefined : (await import(outside)).outside,
  }));
};
run().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
`,
  "app/my-file.mjs": `export default function () {}`,
  "app/names.mjs": `export var Named = class {}; export let arrow = () => 1; export var made = function () {}; made = made;`,
  "app/node_modules/dep/index.js": `const { EventEmitter } = require("events"); const pkg = require("./package.json"); exports.named = pkg.name + typeof EventEmitter;`,
  "app/node_modules/dep/package.json": `{"name": "dep"}`,
  "app/node_modules/esm-dep/index.js": `export const seen = () => globalThis.fromApp;`,
  "app/node_modules/esm-dep/package.json": `{"name": "esm-dep", "type": "module"}`,
  "app/package.json": `{"name": "app", "type": "module"}`,
  "app/source.mjs": `export function source() { return import.meta.resolve ? import("./x.js") : import.meta.url; }`,
  "loose.ts": `console.log(Object.isFrozen(Array.prototype));`,
  "outside.mjs": `await new Promise((resolve) => setTimeout(resolve, 1)); export const outside = Object.isFrozen(Array.prototype) ? "frozen" : "loose";`,
};

/** Modules whose loading differs between Bun's ES modules and CommonJS. */
const INTEROP = {
  "app/alias.ts": `const e = exports; e.y = 2;`,
  "app/bare.ts": `const { sep } = require("node:path"); module.exports = typeof sep;`,
  "app/cycle-a.cjs": `module.exports = function A() {}; module.exports.tag = "A"; module.exports.seen = require("./cycle-b.cjs");`,
  "app/cycle-b.cjs": `const a = require("./cycle-a.cjs"); module.exports = typeof a + ":" + a.tag;`,
  "app/data.json": `{"__esModule": true, "default": 5}`,
  "app/esm.mjs": `export default function f() {}`,
  "app/lazy.mjs": `export const value = 42;`,
  "app/lib/index.mjs": `export default function () {}`,
  "app/loads.cjs": `exports.load = () => import("./lazy.mjs").then((m) => m.value + ":" + require.resolve("fs"));`,
  "app/main.ts": `
import data from "./data.json";
import umd from "./umd.js";
import { fromTs } from "./typed.ts";
import { required } from "./requires.cjs";
import bare from "./bare.ts";
import exportsAlias from "./alias.ts";
import topThis from "./top-this.js";
import mjsModule from "./module-check.mjs";
import "./plain.ts";
import ownDir from "./own-dir.mjs";
import cycle from "./cycle-a.cjs";
import { source } from "./source.mjs";
import { load } from "./loads.cjs";
import { Named, arrow, made } from "./names.mjs";
import anonymous from "./my-file.mjs";
import indexed from "./lib/index.mjs";
load().then((loaded) => console.log(JSON.stringify({
  loaded,
  bare,
  cycle: (cycle as { seen?: unknown }).seen,
  data,
  names: [Named.name, arrow.name, made.name, anonymous.name, indexed.name],
  main: import.meta.main,
  fsUrl: import.meta.resolve("node:fs"),
  // Babel prints a compiled module again, so only spacing may differ.
  source: source.toString().replace(/\\s+/g, ""),
  locale: [(1234567.5).toLocaleString("en-US"), ["b", "a", "B", "ä"].sort((x, y) => x.localeCompare(y)), "i".toLocaleUpperCase("tr")],
  dirname: __dirname,
  exportsAlias,
  mjsModule,
  ownDir,
  plainSep: (globalThis as Record<string, unknown>).plainSep,
  topThis,
  filename: __filename,
  fromTs,
  required,
  requireType: typeof require,
  umd,
})));
`,
  "app/module-check.mjs": `module.exports = typeof module;`,
  "app/my-file.mjs": `export default function () {}`,
  "app/names.mjs": `export var Named = class {}; export let arrow = () => 1; export var made = function () {}; made = made;`,
  "app/own-dir.mjs": `import { sep } from "node:path"; const __dirname = "mine" + sep; export default __dirname;`,
  "app/package.json": `{"name": "app", "type": "module"}`,
  "app/plain.ts": `(globalThis as Record<string, unknown>).plainSep = require("node:path").sep;`,
  "app/requires.cjs": `const __importDefault = (m) => (m && m.__esModule ? m : { default: m }); exports.required = typeof __importDefault(require("./esm.mjs")).default;`,
  "app/source.mjs": `export function source() { return import.meta.resolve ? import("./x.js") : import.meta.url; }`,
  "app/top-this.js": `module.exports = this === module.exports;`,
  "app/typed.ts": `module.exports = { fromTs: __filename.endsWith("typed.ts") };`,
  "app/umd.js": `(function (root, factory) { if (typeof module === "object" && module.exports) { module.exports = factory(); } else { root.umd = factory(); } })(this, () => "umd");`,
};

describe("runSandboxed", () => {
  it("loads modules across ES modules, CommonJS and data as Bun does", async () => {
    const root = await tree(INTEROP);
    const bun = await runSandboxed(root, "app/main.ts", [], false);
    const sandboxed = await runSandboxed(root, "app/main.ts");
    expect(bun.stderr).toBe("");
    expect(sandboxed.stderr).toBe("");
    expect(JSON.parse(sandboxed.stdout)).toEqual(JSON.parse(bun.stdout));
  });

  it("refuses at build time a CommonJS module's namespace used whole", async () => {
    const root = await tree({
      "app/cjs.js": `exports.a = 1;`,
      "app/main.ts": `import * as ns from "./cjs.js"; console.log(Object.keys(ns));`,
      "app/package.json": `{"name": "app"}`,
    });
    await expect(sandboxedEnv(root, ["app/main.ts"])).rejects.toThrow(
      "namespace whole",
    );
  });

  it("runs each package of an entry in its own compartment, as Bun would run it", async () => {
    const root = await tree(APP);
    const { code, stderr, stdout } = await runSandboxed(root, "app/main.ts");
    expect(stderr).toBe("");
    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toEqual({
      argv: [],
      cjsDefault: "object",
      data: { a: 1 },
      dir: join(root, "app"),
      emitter: "function",
      frozen: true,
      lazy: "lazy",
      module: "function",
      named: "depfunction",
      now: "number",
    });
  });

  it("loads a module outside the graph, such as an Electron app's main, as Bun does", async () => {
    const root = await tree(APP);
    const { stdout } = await runSandboxed(root, "app/main.ts", [
      join(root, "outside.mjs"),
    ]);
    expect(JSON.parse(stdout)).toMatchObject({
      argv: [join(root, "outside.mjs")],
      outside: "frozen",
    });
  });

  it("fails as Bun would when the entry fails", async () => {
    const root = await tree({
      ...APP,
      "app/main.ts": `import { absent } from "./data.json"; console.log(absent);`,
    });
    const { code, stderr } = await runSandboxed(root, "app/main.ts");
    expect(code).toBe(1);
    expect(stderr).toContain("absent");
  });

  it("leaves an entry the graph doesn't hold to Bun", async () => {
    const root = await tree(APP);
    const { stdout } = await runSandboxed(root, "loose.ts");
    expect(stdout).toBe("false\n");
  });

  it("leaves Bun with no entry file to Bun", async () => {
    const root = await tree(APP);
    const { stdout } = await runSandboxed(root, undefined, [
      "-e",
      "console.log(Object.isFrozen(Array.prototype))",
    ]);
    expect(stdout).toBe("false\n");
  });
});
