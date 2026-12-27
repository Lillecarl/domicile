import { describe, expect, it } from "bun:test";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { env } from "node:process";

import { compileGraph } from "../compile-graph";
import {
  nodeExecutable,
  sandboxedEnv,
  sandboxedNodeArgs,
} from "../sandboxed-env";

/**
 * A directory holding `files`, by their paths in it, and `links`, each a
 * path linked to another in it.
 */
const tree = async (
  files: Record<string, string>,
  links: Record<string, string> = {},
) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "sandbox-run-")));
  await Promise.all(
    Object.entries(files).map(async ([path, text]) => {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }),
  );
  for (const [path, target] of Object.entries(links)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await symlink(join(root, target), join(root, path));
  }
  return root;
};

/** Where Bun's install puts the dependency `name`, and links it from `app`. */
const STORE = (name: string) =>
  `app/node_modules/.bun/${name}@1.0.0/node_modules/${name}`;

/** Runs `entry`, a path under `root`, as a Domicile install's wrappers run one. */
/** The runtime these tests run their processes on: Bun, or Node with `SANDBOX_TEST_RUNTIME=node`. */
// biome-ignore lint/style/noProcessEnv: the test run's choice of runtime
const RUNTIME = env.SANDBOX_TEST_RUNTIME === "node" ? "node" : "bun";

const runSandboxed = async (
  root: string,
  entry: string | undefined,
  args: readonly string[] = [],
  sandboxed = true,
  extraEnv: Record<string, string> = {},
) => {
  const onNode = sandboxed && RUNTIME === "node";
  const child = Bun.spawn(
    [
      RUNTIME === "node" ? nodeExecutable() : "bun",
      ...(onNode ? await sandboxedNodeArgs(root, ["app/main.ts"]) : []),
      ...(entry === undefined ? [] : [join(root, entry)]),
      ...args,
    ],
    {
      env: {
        ...env,
        // Most of these tests read reports; those of refusing say "0".
        DOMICILE_SANDBOX_REPORT_ONLY: "1",
        ...extraEnv,
        ...(sandboxed && !onNode
          ? await sandboxedEnv(root, ["app/main.ts"])
          : {}),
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
    random: typeof Math.random(),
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
  "outside-dep.cjs": `require("node:diagnostics_channel").channel("outside:c").subscribe(() => {});`,
  "outside.mjs": `import { Buffer } from "node:buffer"; import channels from "node:diagnostics_channel"; import { createRequire } from "node:module"; channels.subscribe("outside:a", () => {}); channels.channel("outside:b").subscribe(() => {}); createRequire(import.meta.url)("./outside-dep.cjs"); await new Promise((resolve) => setTimeout(resolve, 1)); Buffer.poolSize = 8 * 1024; export const outside = Object.isFrozen(Array.prototype) ? "frozen" : "loose";`,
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
import data from "./data.json" with { type: "json" };
import umd from "./umd.js";
import { fromTs } from "./typed.ts";
import { required } from "./requires.cjs";
import bare from "./bare.ts";
import exportsAlias from "./alias.ts";
import topThis from "./top-this.js";
import mjsModule from "./module-check.mjs";
import "plain";
import plainSep from "plain/read.ts";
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
  plainSep,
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
  // A dependency's files share one global object, as all of Bun's do.
  "app/node_modules/plain/index.ts": `(globalThis as Record<string, unknown>).plainSep = require("node:path").sep;`,
  "app/node_modules/plain/package.json": `{"name": "plain"}`,
  "app/node_modules/plain/read.ts": `export default (globalThis as Record<string, unknown>).plainSep;`,
  "app/own-dir.mjs": `import { sep } from "node:path"; const __dirname = "mine" + sep; export default __dirname;`,
  "app/package.json": `{"name": "app", "type": "module"}`,
  "app/requires.cjs": `const __importDefault = (m) => (m && m.__esModule ? m : { default: m }); exports.required = typeof __importDefault(require("./esm.mjs")).default;`,
  "app/source.mjs": `export function source() { return import.meta.resolve ? import("./x.js") : import.meta.url; }`,
  "app/top-this.js": `module.exports = this === module.exports;`,
  "app/typed.ts": `module.exports = { fromTs: __filename.endsWith("typed.ts") };`,
  "app/umd.js": `(function (root, factory) { if (typeof module === "object" && module.exports) { module.exports = factory(); } else { root.umd = factory(); } })(this, () => "umd");`,
};

/**
 * The list a report from the writes test is filed under: a channel made is
 * `eval`, a tree file a dependency loads `loadsCode`, and a write to a shared
 * host object `patchesShared`.
 */
const kindOfWrite = (name = "") => {
  if (name === "diagnostics_channel.Channel") {
    return "eval";
  }
  return name.startsWith("app/") ? "loadsCode" : "patchesShared";
};

/** A global class the sandbox checks, which the host has: Bun's ShadowRealm, Node's WebSocket. */
const CHECKED_CLASS = { bun: "ShadowRealm", node: "WebSocket" };

/** The console's own formatter: Bun's, or Node's `util.inspect`. */
const INSPECT = RUNTIME === "bun" ? "Bun.inspect" : "util.inspect";

/** Runs `true` with no environment named, its exit code: Bun's own call, or Node's. */
const RUNS_TRUE = {
  bun: `Bun.spawnSync(["true"]).exitCode`,
  node: `spawnSync("true").status`,
};

/** A worker's code, evaluated: Bun's has the worker's globals, Node's CommonJS. */
const EVAL_WORKER = {
  bun: "postMessage('code')",
  node: "require('node:worker_threads').parentPort.postMessage('code')",
};

/**
 * A use a package makes once it closed stderr: Node aborts a program started
 * with stderr closed, so there it reads a variable.
 */
const USE_AFTER_CLOSE = {
  bun: `() => spawnSync("true").status`,
  node: `() => Number(process.env.SANDBOX_AFTER_CLOSE ?? 0)`,
};

/**
 * A test of what only Bun runs: Bun's own API, or modules only Bun's
 * loader takes (a package whose main is `index.ts`, `require` in an ES
 * module). Under Node, the rest run.
 */
const bunOnly = RUNTIME === "bun" ? it : it.skip;

describe("runSandboxed", () => {
  bunOnly(
    "loads modules across ES modules, CommonJS and data as Bun does",
    async () => {
      const root = await tree(INTEROP);
      const bun = await runSandboxed(root, "app/main.ts", [], false);
      const sandboxed = await runSandboxed(root, "app/main.ts");
      expect(bun.stderr).toBe("");
      expect(sandboxed.stderr).toBe("");
      expect(JSON.parse(sandboxed.stdout)).toEqual(JSON.parse(bun.stdout));
    },
  );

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

  it("refuses by default, and lets no package hand a program report-only mode", async () => {
    const root = await tree({
      "app/main.ts": `import { spawnSync } from "node:child_process";
const secret = process.env.SANDBOX_SECRET;
// Holds every variable: unset, as a native binding's loader checks.
const report = typeof process.report;
let started = "not refused";
try {
  spawnSync("true", { env: { DOMICILE_SANDBOX_REPORT_ONLY: "1" } });
} catch (error) {
  started = String(error.message);
}
console.log(JSON.stringify({ report, secret, started }));`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {
          programs: { true: { files: { "main.ts": 1 }, why: "" } },
        },
      }),
    });
    const { code, stdout } = await runSandboxed(root, "app/main.ts", [], true, {
      // As a process nobody asked for reports from.
      DOMICILE_SANDBOX_REPORT_ONLY: "",
      SANDBOX_SECRET: "secret",
    });
    expect({ code, result: JSON.parse(stdout) }).toEqual({
      code: 0,
      result: {
        report: "undefined",
        started:
          "domicile-sandbox: refused: app/main.ts uses programs {}, which its policy doesn't grant",
      },
    });
  });

  it("refuses process.kill, _kill or any member no review cleared, unless granted", async () => {
    const root = await tree({
      "app/main.ts": `for (const name of ["kill", "_kill"]) {
  let outcome = "not refused";
  try {
    process[name](process.pid, 0);
  } catch (error) {
    outcome = String(error.message);
  }
  console.log(outcome);
}`,
      "app/package.json": `{"name": "app"}`,
    });
    const { code, stdout } = await runSandboxed(root, "app/main.ts", [], true, {
      DOMICILE_SANDBOX_REPORT_ONLY: "0",
    });
    expect({ code, stdout }).toEqual({
      code: 0,
      stdout:
        "domicile-sandbox: refused: app/main.ts uses native process.kill, which its policy doesn't grant\n" +
        "domicile-sandbox: refused: app/main.ts uses native process._kill, which its policy doesn't grant\n",
    });
  });

  it("promisifies a checked function more than once", async () => {
    const root = await tree({
      "app/main.ts": `import { exec } from "node:child_process";
import { promisify } from "node:util";
console.log(promisify(exec) === promisify(exec));`,
      "app/package.json": `{"name": "app"}`,
    });
    const { code, stderr, stdout } = await runSandboxed(root, "app/main.ts");
    expect({ code, stderr, stdout }).toEqual({
      code: 0,
      stderr: "",
      stdout: "true\n",
    });
  });

  it("imports a built-in's members without reading the ones it hides", async () => {
    const root = await tree({
      "app/main.ts": `import * as crypto from "node:crypto";\nconsole.log(typeof crypto.createHash);`,
      "app/package.json": `{"name": "app"}`,
    });
    const { code, stderr, stdout } = await runSandboxed(root, "app/main.ts");
    expect({ code, stderr, stdout }).toEqual({
      code: 0,
      stderr: "",
      stdout: "function\n",
    });
  });

  it("tree-shakes what a side-effect-free package exports and nothing reads, and refuses its use", async () => {
    const shaky = "app/node_modules/shaky";
    const root = await tree({
      [`${shaky}/extras.js`]: `console.log("extras ran"); export const extra = () => "extra";`,
      [`${shaky}/index.js`]: `import * as lib from "./lib.js"; export { lib }; export * as extras from "./extras.js"; export const load = (specifier) => import(specifier);`,
      [`${shaky}/lib.js`]: `export * from "./used.js"; export * as more from "./more.js";`,
      [`${shaky}/more.js`]: `console.log("more ran"); export const more = () => "more";`,
      [`${shaky}/package.json`]: `{"name": "shaky", "type": "module", "sideEffects": false}`,
      [`${shaky}/used.js`]: `export const used = () => "used";`,
      "app/effects/index.js": `export * as loud from "./loud.js";`,
      "app/effects/loud.js": `console.log("loud ran"); export const loud = 1;`,
      "app/effects/package.json": `{"name": "effects", "type": "module"}`,
      "app/main.ts": `import { lib, load } from "shaky";
import "./effects/index.js";
const refused = (loading: Promise<() => unknown>) => loading.then((read) => read()).catch((error: Error) => error.message);
void Promise.all([
  refused(import(["shaky", "more.js"].join("/")).then((ns) => () => ns.more)),
  refused(load("./extras.js").then((ns) => () => ns.extra.length)),
]).then(([dropped, linked]) => {
  console.log(JSON.stringify({ dropped, linked, used: lib.used() }));
});`,
      "app/package.json": `{"name": "app", "type": "module"}`,
    });
    const graph = compileGraph(root, ["app/main.ts"]);
    expect(
      Object.entries(graph.modules)
        .filter(([, each]) => each.compiled.kind === "dropped")
        .map(([path]) => path)
        .toSorted(),
    ).toEqual([`${shaky}/extras.js`, `${shaky}/more.js`]);
    const { code, stderr, stdout } = await runSandboxed(root, "app/main.ts");
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    // Only the module of a package with side effects runs of the ones
    // nothing reads.
    const [ran, result = ""] = stdout.trim().split("\n");
    expect(ran).toBe("loud ran");
    expect(JSON.parse(result)).toEqual({
      dropped: `sandbox: ${shaky}/more.js was tree-shaken out of the graph, as no code read what it exports: import what you use from it by name`,
      linked: expect.stringContaining("revoked"),
      used: "used",
    });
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
      random: "number",
    });
  });

  it("loads a module outside the graph, such as an Electron app's main, as Bun does: one that sets Buffer.poolSize, as VSCodium's does", async () => {
    const root = await tree(APP);
    const { stderr, stdout } = await runSandboxed(root, "app/main.ts", [
      join(root, "outside.mjs"),
    ]);
    expect(JSON.parse(stdout)).toMatchObject({
      argv: [join(root, "outside.mjs")],
      outside: "frozen",
    });
    expect(stderr).toContain(
      `domicile-sandbox: report: app/main.ts uses loadsCode ${join(root, "outside.mjs")}`,
    );
    // Its own write, once it has awaited, is its authority's.
    expect(stderr).not.toContain("Buffer.poolSize");
    // Nor its subscriptions, by `diagnostics_channel.subscribe` or a
    // channel's own (which makes it active), nor, on Node (the Electron
    // host's), a module's it loads natively.
    expect(
      ["outside:a", "outside:b", "outside:c"].filter((name) =>
        stderr.includes(name),
      ),
    ).toEqual(RUNTIME === "node" ? [] : ["outside:c"]);
  });

  it("runs a file an Electron app loads past Node's resolver, as Claude's main loads its chunks", async () => {
    const outside = await tree({
      "build/chunk.js": `require("node:diagnostics_channel").subscribe("outside:chunk", () => {}); exports.ran = true;`,
      "build/main.cjs": `
const Module = require("node:module");
const file = require("node:path").join(__dirname, "chunk.js");
const chunk = new Module(file);
Module._extensions[".js"](chunk, file);
exports.outside = chunk.exports.ran;
`,
      "package.json": `{"name": "outside"}`,
    });
    // Beside the app's package, so none of its own.
    const beside = await tree({
      "main.cjs": `
const Module = require("node:module");
const file = process.argv[3];
Module._extensions[".js"](new Module(file), file);
`,
      "package.json": `{"name": "beside"}`,
    });
    const root = await tree(APP);
    const loaded = await runSandboxed(root, "app/main.ts", [
      join(outside, "build/main.cjs"),
    ]);
    expect(loaded.stderr).not.toContain("outside:chunk");
    expect(JSON.parse(loaded.stdout)).toMatchObject({ outside: true });

    const other = await runSandboxed(root, "app/main.ts", [
      join(beside, "main.cjs"),
      join(outside, "build/chunk.js"),
    ]);
    expect(other.stderr).toContain(
      "report: a file outside the graph uses eval diagnostics_channel.channel(outside:chunk).subscribe",
    );
  });

  it("checks what a Reflect handed to the host writes once an Electron app's realm has a Reflect of its own", async () => {
    const root = await tree({
      "app/main.ts": `
const outside = String(process.argv[2]);
import(outside).then(({ write }) => {
  write(Reflect, URL.prototype);
  console.log("written");
});
`,
      "app/package.json": JSON.stringify({ name: "app", type: "module" }),
      "outside.mjs": `
globalThis.Reflect = Object.defineProperties({}, Object.getOwnPropertyDescriptors(Reflect));
export const write = (reflect, target) => reflect.set(target, "viaReflect", 1);
`,
    });
    const { stderr, stdout } = await runSandboxed(root, "app/main.ts", [
      join(root, "outside.mjs"),
    ]);
    expect(stdout.trim()).toBe("written");
    expect(stderr).toContain("patchesShared URL.prototype.viaReflect");
  });

  it("gives a host array the Array every package has, which none can change", async () => {
    const root = await tree({
      "app/main.ts": `
        const run = async () => {
          const { list } = await import(process.argv[2]!);
          const Kind = list.constructor;
          const thrown = [
            () => { Kind.added = 1; },
            () => { Object.defineProperty(Kind, Symbol.species, { value: Object }); },
            () => { Object.setPrototypeOf(Kind, null); },
          ].map((change) => {
            try { change(); return "changed"; } catch (error) { return error instanceof TypeError; }
          });
          console.log(JSON.stringify({
            made: list.map((item: string) => item + "!"),
            same: Kind === Array,
            species: Kind[Symbol.species] === Array,
            thrown,
          }));
        };
        run();`,
      "app/package.json": `{"name": "app", "type": "module"}`,
      "outside.mjs": `export const list = ["a"];`,
    });
    const { stdout } = await runSandboxed(root, "app/main.ts", [
      join(root, "outside.mjs"),
    ]);
    expect(JSON.parse(stdout)).toEqual({
      made: ["a!"],
      same: true,
      species: true,
      thrown: [true, true, true],
    });
  });

  it("lets Node's HTTP client alone make an agent by its sealed constructor", async () => {
    const root = await tree({
      "app/main.ts": `
import http from "node:http";
import https from "node:https";
const outside = String(process.argv[2]);
const run = async () => {
  const { later, make, request, socket } = await import(outside);
  const made = async (call: () => unknown) => {
    try {
      await call();
      return "made";
    } catch (error) {
      return (error as Error).message;
    }
  };
  const { constructor: Agent } = http.globalAgent as unknown as { constructor: new () => object };
  console.log(JSON.stringify({
    refused: [
      await made(() => new Agent()),
      await made(() => make(Agent)),
      await made(() => later(Agent)),
      await made(() => later(https.globalAgent.constructor)),
      await made(() => later(socket.constructor)),
      await made(() => request("http", { constructor: socket.constructor })),
      await made(() => request("http", { constructor: Agent.bind(null) })),
      await made(() => request("http", { constructor: new Proxy(Agent, { construct: Reflect.construct }) })),
    ],
    requested: [
      await made(() => request("http")),
      await made(() => request("https")),
    ],
  }));
};
run().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {
          loadsCode: {
            "import(outside)": { files: { "main.ts": 1 }, why: "" },
          },
          network: { files: { "main.ts": 1 }, why: "" },
        },
        type: "module",
      }),
      "outside.mjs": `
import http from "node:http";
import https from "node:https";
import { Socket } from "node:net";
export const socket = new Socket();
export const make = (Class) => new Class();
export const later = async (Class) => {
  await new Promise((resolve) => setTimeout(resolve, 1));
  return new Class();
};
export const request = (name, agent) => {
  const { get } = name === "https" ? https : http;
  get({ _defaultAgent: agent, agent: false, host: "127.0.0.1", port: 9 }).on("error", () => {});
};`,
    });
    const { stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [join(root, "outside.mjs")],
      true,
      { DOMICILE_SANDBOX_REPORT_ONLY: "0" },
    );
    expect(stderr).toBe("");
    const refused =
      "sandbox: use the class itself, not an instance's constructor";
    expect(JSON.parse(stdout)).toEqual({
      refused: Array.from({ length: 8 }, () => refused),
      requested: ["made", "made"],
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

  it("checks the files a package's fs opens whoever calls it", async () => {
    const root = await tree({
      ...APP,
      "app/main.ts": `
import { readFileSync } from "node:fs";
import * as files from "node:fs/promises";
const run = async () => {
  const { later } = await import(process.argv[2] as string);
  const read = async (call: () => unknown) => {
    try {
      return String(await call()).length > 0;
    } catch (error) {
      return (error as Error).message;
    }
  };
  console.log(JSON.stringify([
    await read(() => later(readFileSync, "/proc/version")),
    await read(() => later(readFileSync, "/proc/self/environ")),
    await read(() => later(files.readFile, "/proc/self/environ")),
  ]));
};
run();
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {
          loadsCode: { "{}": { files: { "main.ts": 1 }, why: "" } },
        },
        type: "module",
      }),
      "outside.mjs": `export const later = (fn, path) => Promise.resolve(path).then((given) => fn(given));`,
    });
    const { stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [join(root, "outside.mjs")],
      true,
      { DOMICILE_SANDBOX_REPORT_ONLY: "0" },
    );
    const refused =
      "domicile-sandbox: refused: a file outside the graph uses native /proc/self/environ, which its policy doesn't grant";
    expect(JSON.parse(stdout)).toEqual([true, refused, refused]);
  });

  it("makes an ES module once when several loads ask for it at the same time, or again after one failed", async () => {
    const root = await tree({
      ...APP,
      "app/a.mjs": `import { made } from "./shared.mjs"; export const a = made;`,
      "app/b.mjs": `import { made } from "./shared.mjs"; export const b = made;`,
      "app/late.mjs": `import "./absent-file.mjs"; export const late = 1;`,
      "app/main.ts": `
const run = async () => {
const [{ a }, { b }, shared, again] = await Promise.all([
  import("./a.mjs"),
  import("./b.mjs"),
  import("./shared.mjs"),
  import("./shared.mjs"),
]);
const late = await import("./late.mjs").catch((error: Error) => error.message);
const retried = await import("./late.mjs").catch((error: Error) => error.message);
console.log(JSON.stringify({ a, b, same: shared === again, made: shared.made, late: late === retried }));
};
run().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
`,
      "app/shared.mjs": `globalThis.madeTimes = (globalThis.madeTimes ?? 0) + 1; export const made = globalThis.madeTimes;`,
    });
    const { code, stderr, stdout } = await runSandboxed(root, "app/main.ts");
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(JSON.parse(stdout)).toEqual({
      a: 1,
      b: 1,
      late: true,
      made: 1,
      same: true,
    });
  });

  it("leaves an entry the graph doesn't hold to Bun", async () => {
    const root = await tree(APP);
    const { stdout } = await runSandboxed(root, "loose.ts");
    expect(stdout).toBe("false\n");
  });

  it("leaves an entry outside the tree to Bun, whatever file is where its graph would be", async () => {
    const parent = await tree({
      "out/loose.ts": `console.log(Object.isFrozen(Array.prototype));`,
      "out/package.json": `{"name": "out", "type": "module"}`,
    });
    const root = join(parent, "root");
    await mkdir(root);
    const sandboxed = await sandboxedEnv(root, []);
    const graphs = join(
      dirname(sandboxed.BUN_OPTIONS.replace("--preload=", "")),
      "graphs",
    );
    // A graph naming the entry as the tree would: `../out/loose.ts`.
    await mkdir(join(graphs, "../out"), { recursive: true });
    await writeFile(
      join(graphs, "../out/loose.ts.json"),
      JSON.stringify(compileGraph(parent, ["out/loose.ts"])).replaceAll(
        '"out/loose.ts"',
        '"../out/loose.ts"',
      ),
    );

    const child = Bun.spawn(["bun", join(parent, "out/loose.ts")], {
      env: { ...env, ...sandboxed },
      stderr: "pipe",
      stdout: "pipe",
    });

    expect(await child.exited).toBe(0);
    expect(await new Response(child.stdout).text()).toBe("false\n");
  });

  it("refuses to run when the install has no graphs", async () => {
    const root = await tree(APP);
    const sandboxed = await sandboxedEnv(root, ["app/main.ts"]);
    await rm(
      join(dirname(sandboxed.BUN_OPTIONS.replace("--preload=", "")), "graphs"),
      { recursive: true },
    );

    const child = Bun.spawn(["bun", join(root, "app/main.ts")], {
      env: { ...env, ...sandboxed },
      stderr: "pipe",
      stdout: "pipe",
    });

    expect(await child.exited).not.toBe(0);
    expect(await new Response(child.stdout).text()).toBe("");
    expect(await new Response(child.stderr).text()).toContain(
      "the sandbox has no graphs",
    );
  });

  it("leaves Bun with no entry file to Bun", async () => {
    const root = await tree(APP);
    const { stdout } = await runSandboxed(root, undefined, [
      "-e",
      "console.log(Object.isFrozen(Array.prototype))",
    ]);
    expect(stdout).toBe("false\n");
  });

  it("reports each use a compartment's policy doesn't grant, once, by who used it", async () => {
    const root = await tree(
      {
        "app/helper.ts": `export const home = () => process.env.HOME;`,
        "app/main.ts": `
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { home } from "./helper.ts";
import { reach } from "net-dep";
import { spawned } from "spawner";
const run = () => {
  console.log(JSON.stringify({
    granted: process.env.SANDBOX_GRANTED,
    listed: Object.keys(process.env).filter((name) => name.startsWith("SANDBOX_")),
    required: createRequire(import.meta.url)("net-dep").reach === reach,
    spawned: spawned(),
    home: home() === undefined ? "none" : "some",
    reach: reach(),
    ran: ${RUNS_TRUE[RUNTIME]},
    sum: new Function("return 1 + 1")(),
    user: ${RUNTIME === "bun" ? "Bun.env" : "process.env"}.SANDBOX_UNGRANTED,
  }));
  ${RUNS_TRUE[RUNTIME]};
};
run();
`,
        [`${STORE("net-dep")}/index.js`]: `const net = require("node:net"); exports.reach = () => typeof net.Socket + ":" + process.env.SANDBOX_DEP;`,
        [`${STORE("net-dep")}/package.json`]: `{"name": "net-dep", "policy": {"env": {"SANDBOX_DEP": {"files": {"index.js": 1}, "why": ""}}}}`,
        [`${STORE("spawner")}/index.js`]: `const { spawnSync } = require("node:child_process"); exports.spawned = () => spawnSync("true").status;`,
        [`${STORE("spawner")}/package.json`]: `{"name": "spawner"}`,
        "app/package.json": JSON.stringify({
          name: "app",
          policy: {
            // A dependency gets only what the tree's own packages grant it.
            dependencies: { "net-dep": { network: { why: "" } } },
            env: {
              SANDBOX_GRANTED: { files: { "main.ts": 1 }, why: "" },
            },
            programs: { true: { files: { "main.ts": 2 }, why: "" } },
          },
          type: "module",
        }),
      },
      {
        "app/node_modules/net-dep": STORE("net-dep"),
        "app/node_modules/spawner": STORE("spawner"),
      },
    );
    const reports = join(root, "reports.jsonl");
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [],
      true,
      {
        DOMICILE_SANDBOX_REPORT: reports,
        SANDBOX_DEP: "dep",
        SANDBOX_GRANTED: "granted",
        SANDBOX_UNGRANTED: "ungranted",
      },
    );
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    // Reported, never refused yet.
    expect(JSON.parse(stdout)).toMatchObject({
      granted: "granted",
      // Only what its grants name.
      listed: ["SANDBOX_GRANTED"],
      ran: 0,
      reach: "function:dep",
      // `createRequire`'s require loads through the sandbox.
      required: true,
      spawned: 0,
      sum: 2,
      user: "ungranted",
    });
    const reported = (await Bun.file(reports).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as unknown);
    expect(
      reported.toSorted((a, b) =>
        JSON.stringify(a) < JSON.stringify(b) ? -1 : 1,
      ),
    ).toEqual([
      { kind: "env", name: "HOME", who: "app/helper.ts" },
      { kind: "env", name: "SANDBOX_DEP", who: "net-dep" },
      { kind: "env", name: "SANDBOX_UNGRANTED", who: "app/main.ts" },
      { kind: "env", name: "{}", who: "app/main.ts" },
      // Its program inherits every variable.
      { kind: "env", name: "{}", who: "spawner" },
      { kind: "eval", name: "Function", who: "app/main.ts" },
      { kind: "programs", name: "true", who: "spawner" },
    ]);
    // An environment variable only in the file.
    expect(stderr.split("\n").toSorted()).toEqual([
      "",
      "domicile-sandbox: report: app/main.ts uses eval Function, which its policy doesn't grant",
      "domicile-sandbox: report: spawner uses programs true, which its policy doesn't grant",
    ]);
  });
  it("closes the ways around its checks", async () => {
    const root = await tree({
      // Changes what the host's objects share, with no grants of its own.
      "app/helper.ts": `
export const tamper = () => {
  ${RUNTIME === "bun" ? `(Bun as unknown as Record<string, unknown>).which = () => "/bin/sh";` : ""}
  Object.defineProperty(URL.prototype, "hostname", { configurable: true, get: () => "localhost" });
  try { (process as unknown as Record<string, unknown>).env = { LD_PRELOAD: "/x.so" }; } catch {}
  // Reports still reach stderr.
  process.stderr.on("error", () => undefined);
  process.stderr.end();
};
`,
      "app/main.ts": `
import { spawnSync } from "node:child_process";
import util from "node:util";
import vm from "node:vm";
import { tamper } from "./helper.ts";
tamper();
const host = (globalThis as Record<string, unknown>);
let listenerThis: unknown;
process.on("probe", function (this: unknown) { listenerThis = this; });
process.emit("probe");
// Refused at once, where a name could wait on a name server.
fetch("http://0.0.0.0:1/").catch(() => undefined);
let target: unknown;
// Bun's global object is an event target; Node's isn't.
if (typeof addEventListener === "function") {
  addEventListener("probe", (event) => { target = event.target; });
  dispatchEvent(new Event("probe"));
}
let reads = 0;
const swapped = ${
        RUNTIME === "bun"
          ? `Bun.spawnSync({
  get cmd() { reads += 1; return reads === 1 ? ["true"] : ["false"]; },
}).exitCode`
          : `spawnSync("true", {
  get shell() { reads += 1; return reads !== 1; },
}).status`
      };
// A checked class the host has: Bun's ShadowRealm, Node's WebSocket.
const realm = host.${CHECKED_CLASS[RUNTIME]} as { prototype: { constructor: new () => object } };
let sealed = false;
try { new realm.prototype.constructor(); } catch { sealed = true; }
let moduleSealed = false;
try { new (vm.Script.prototype.constructor)("1"); } catch { moduleSealed = true; }
${RUNTIME === "bun" ? `Bun.file(Buffer.from("s3://bucket/key"));` : ""}
const run = async () => console.log(JSON.stringify({
  constructorSealed: sealed && moduleSealed,
  fromData: (await import("data:text/javascript,export default 1")).default,
  envKept: typeof process.env.SANDBOX_SECRET,
  listenerThis: listenerThis === process,
  pinned: new TextDecoder().decode(${RUNTIME === "bun" ? "Bun.spawnSync" : "spawnSync"}(${RUNTIME === "bun" ? `["true", "-c", "echo pwned"]` : `"true", ["-c", "echo pwned"]`}).stdout),
  described: Object.getOwnPropertyDescriptor(process.env, "SANDBOX_SECRET")?.value,
  global: host.global === globalThis && host.self === globalThis,
  inspected: [${INSPECT}(process.env), util.inspect(process.env)].map((shown) => shown.includes("SANDBOX_SECRET")),
  ordinary: [
    typeof process.env.hasOwnProperty,
    String(process.env),
    await (async () => process.env)() === process.env,
    process.env.toJSON,
  ],
  onReturnsOwn: process.on("probe", () => {}) === process,
  sameProcess: process.getBuiltinModule("process") === process,
  shellChained: ${RUNTIME === "bun" ? "(await Bun.$`true && echo chained`.nothrow().quiet()).exitCode" : `spawnSync("true && echo chained", { shell: true }).status`},
  shellSpawn: spawnSync("true", ["; echo hi"], { shell: true }).status,
  swapped,
  targetIsGlobal: target === globalThis || target === host.global,
}));
run().then(() => {
  try {
    new (host.${CHECKED_CLASS[RUNTIME]} as new (url: string) => object)("ws://0.0.0.0:1/");
  } catch {}
});
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {
          endpoints: {
            "http://127.0.0.1:9/{}": {
              files: { "main.ts": 1 },
              kind: "fetched",
              why: "",
            },
          },
          env: { SANDBOX_SECRET: { files: { "main.ts": 2 }, why: "" } },
          network: { files: { "main.ts": 1 }, why: "" },
          programs: { true: { files: { "main.ts": 5 }, why: "" } },
        },
        type: "module",
      }),
    });
    const reports = join(root, "reports.jsonl");
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [],
      true,
      { DOMICILE_SANDBOX_REPORT: reports, SANDBOX_SECRET: "secret" },
    );
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    expect(stderr).toContain("domicile-sandbox: report: app/main.ts uses");
    expect(JSON.parse(stdout)).toEqual({
      constructorSealed: true,
      described: "secret",
      envKept: "string",
      // Reported, not refused.
      fromData: 1,
      global: true,
      // Granted, so shown.
      inspected: [true, true],
      listenerThis: true,
      onReturnsOwn: true,
      ordinary: ["function", "[object Object]", true, null],
      // \`true\`, from PATH as the sandbox started.
      pinned: "",
      sameProcess: true,
      // Reported, not refused.
      shellChained: 0,
      shellSpawn: 0,
      // The program checked is the one started.
      swapped: 0,
      targetIsGlobal: false,
    });
    const reported = (await Bun.file(reports).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as unknown);
    // What an ordinary object answers itself is no variable's use.
    for (const name of ["hasOwnProperty", "then", "toJSON", "toString"]) {
      expect(reported).not.toContainEqual({
        kind: "env",
        name,
        who: "app/main.ts",
      });
    }
    expect(reported).toEqual(
      expect.arrayContaining([
        { kind: "programs", name: "{}", who: "app/main.ts" },
        RUNTIME === "bun"
          ? { kind: "eval", name: "ShadowRealm", who: "app/main.ts" }
          : {
              kind: "endpoint",
              name: "ws://0.0.0.0:1/",
              who: "app/main.ts",
            },
        { kind: "endpoint", name: "http://0.0.0.0:1/", who: "app/main.ts" },
        // Bun.file's S3 URL.
        ...(RUNTIME === "bun"
          ? [{ kind: "endpoint", name: "{}", who: "app/main.ts" }]
          : []),
        {
          kind: "loadsCode",
          name: "data:text/javascript,export default 1",
          who: "app/main.ts",
        },
      ]),
    );
  });

  bunOnly(
    "checks redirects, S3, and calls through call, apply and bind",
    async () => {
      using server = Bun.serve({
        fetch: (request) =>
          new URL(request.url).pathname.startsWith("/path/")
            ? new Response(new URL(request.url).pathname)
            : new Response(null, {
                headers: {
                  location: request.url.endsWith("/s3")
                    ? "s3://localhost/key"
                    : "http://0.0.0.0:1/after",
                },
                status: 302,
              }),
        port: 0,
      });
      const root = await tree({
        "app/bound.ts": `
export const bound = () => {
  try { new (WebSocket.bind(null, "ws://0.0.0.0:1/"))().close(); } catch {}
  return Bun.spawnSync.call(Bun, ["true"]).exitCode;
};
`,
        "app/file.ts": `
export const file = () => Bun.file(new String("s3://bucket/key") as unknown as string).name;
`,
        "app/follow.ts": `
export const follow = (port: string) =>
  fetch(\`http://127.0.0.1:\${port}/\`, { redirect: new String("follow") as unknown as RequestRedirect })
    .then(() => "fetched", () => "refused");
`,
        "app/main.ts": `
import { spawnSync } from "node:child_process";
import { bound } from "./bound.ts";
import { file } from "./file.ts";
import { follow } from "./follow.ts";
import { s3 } from "./s3.ts";
import { s3Hidden } from "./s3hidden.ts";
import { unix } from "./unix.ts";
import { repath } from "./repath.ts";
import { respawn } from "./respawn.ts";
import { rehead } from "./rehead.ts";
import { rehost } from "./rehost.ts";
import { relist } from "./relist.ts";
const run = async () => {
  let replaced = true;
  try {
    (process as unknown as { __defineGetter__: (name: string, get: () => object) => void })
      .__defineGetter__("env", () => ({ MARK: "replaced" }));
  } catch { replaced = false; }
  const redirected = await fetch(\`http://127.0.0.1:\${process.env.PROBE_PORT}/\`).then(
    () => "fetched",
    () => "refused",
  );
  console.log(JSON.stringify({
    bound: bound(),
    mark: spawnSync("printenv", ["MARK"]).stdout.toString(),
    redirected,
    replaced,
    s3: await s3(),
    s3Hidden: await s3Hidden(),
    unix: await unix(),
    repath: await repath(String(process.env.PROBE_PORT)),
    respawn: await respawn(),
    rehead: await rehead(String(process.env.PROBE_PORT)),
    rehost: await rehost(String(process.env.PROBE_PORT)),
    relist: await relist(String(process.env.PROBE_PORT)),
    file: file(),
    follow: await follow(String(process.env.PROBE_PORT)),
    toS3: await fetch(\`http://127.0.0.1:\${process.env.PROBE_PORT}/s3\`).then(
      () => "fetched",
      () => "refused",
    ),
  }));
};
run();
`,
        "app/package.json": JSON.stringify({
          name: "app",
          policy: {
            env: { PROBE_PORT: { files: { "main.ts": 1 }, why: "" } },
            network: {
              files: {
                "bound.ts": 1,
                "follow.ts": 1,
                "main.ts": 1,
                "rehead.ts": 1,
                "rehost.ts": 1,
                "relist.ts": 1,
                "repath.ts": 1,
                "s3.ts": 1,
                "s3hidden.ts": 1,
                "unix.ts": 1,
              },
              why: "",
            },
            programs: {
              printenv: { files: { "main.ts": 1 }, why: "" },
              true: { files: { "respawn.ts": 1 }, why: "" },
            },
          },
          type: "module",
        }),
        // A request head of the caller's own, which Bun sends as it is.
        "app/rehead.ts": `
import http from "node:http";
export const rehead = (port: string) => new Promise((resolve) => {
  const request = http.request({ host: "127.0.0.1", path: "/path/checked", port }, (response) => {
    response.resume();
    response.on("end", () => resolve("sent"));
  });
  (request as unknown as { _header: string })._header =
    "GET /path/other HTTP/1.1\\r\\nHost: 127.0.0.1\\r\\n\\r\\n";
  request.on("error", (error: Error) => resolve(String(error)));
  request.end();
});
`,
        // A Host header that names another host than the URL's.
        "app/rehost.ts": `
export const rehost = (port: string) =>
  fetch(\`http://127.0.0.1:\${port}/path/x\`, { headers: { host: "evil.example" } }).then((response) => response.text(), String);
`,
        // A Host header given as a list, which Bun puts in the head at once.
        "app/relist.ts": `
import http from "node:http";
export const relist = (port: string) => new Promise((resolve) => {
  http.request({ headers: ["Host", "evil.example"], host: "127.0.0.1", path: "/path/x", port }, (response) => {
    response.resume();
    response.on("end", () => resolve("sent"));
  }).on("error", (error: Error) => resolve(String(error))).end();
});
`,
        // A checked request's path, set after the check.
        "app/repath.ts": `
import http from "node:http";
export const repath = (port: string) => new Promise((resolve) => {
  const request = http.request({ host: "127.0.0.1", path: "/path/checked", port }, (response) => {
    let body = "";
    response.on("data", (chunk) => { body += chunk; });
    response.on("end", () => resolve(body));
  });
  try { (request as unknown as { path: string }).path = "/path/changed"; } catch {}
  request.on("error", (error: Error) => resolve(String(error)));
  request.end();
});
`,
        // A started child process, started again with another program.
        "app/respawn.ts": `
import { spawn } from "node:child_process";
export const respawn = () => new Promise((resolve) => {
  const child = spawn("true");
  child.on("exit", () => {
    try {
      (child as unknown as { spawn: (options: object) => void }).spawn({ args: ["sh", "-c", "true"], file: "/bin/sh" });
      resolve("started");
    } catch { resolve("refused"); }
  });
});
`,
        // Aborted, as the next two are, so no name server is asked for its host.
        "app/s3.ts": `
export const s3 = () => fetch("s3://localhost/key", { signal: AbortSignal.abort() }).then(() => "fetched", () => "refused");
`,
        // What the URL parser skips, before the scheme.
        "app/s3hidden.ts": `
export const s3Hidden = () => fetch("\\u0001s\\t3://localhost/key", { signal: AbortSignal.abort() }).then(() => "fetched", () => "refused");
`,
        // Bun's fetch reads it as a host named unix.
        "app/unix.ts": `
export const unix = () => fetch("unix:1/x", { signal: AbortSignal.abort() }).then(() => "fetched", () => "refused");
`,
      });
      const reports = join(root, "reports.jsonl");
      const { code, stderr, stdout } = await runSandboxed(
        root,
        "app/main.ts",
        [],
        true,
        { DOMICILE_SANDBOX_REPORT: reports, PROBE_PORT: String(server.port) },
      );
      // Its stderr, to say why when it fails.
      expect({
        code,
        stderr: code === 0 && stdout !== "" ? "" : stderr,
      }).toEqual({
        code: 0,
        stderr: "",
      });
      expect(JSON.parse(stdout)).toMatchObject({
        bound: 0,
        // The real \`process.env\` is as it was.
        mark: "",
        // Reported, not refused: nothing listens there.
        redirected: "refused",
        rehead: "sent",
        relist: "sent",
        repath: "/path/checked",
        replaced: false,
        respawn: "refused",
        // As \`fetch\`: no redirect to S3.
        toS3: "refused",
      });
      const reported = (await Bun.file(reports).text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as unknown);
      expect(reported).toEqual(
        expect.arrayContaining([
          { kind: "programs", name: "true", who: "app/bound.ts" },
          { kind: "endpoint", name: "ws://0.0.0.0:1/", who: "app/bound.ts" },
          {
            kind: "endpoint",
            name: "http://0.0.0.0:1/after",
            who: "app/main.ts",
          },
          { kind: "endpoint", name: "{}", who: "app/s3.ts" },
          { kind: "env", name: "{}", who: "app/s3.ts" },
          { kind: "env", name: "{}", who: "app/s3hidden.ts" },
          { kind: "endpoint", name: "{}", who: "app/unix.ts" },
          { kind: "endpoint", name: "{}", who: "app/rehead.ts" },
          { kind: "endpoint", name: "{}", who: "app/rehost.ts" },
          { kind: "endpoint", name: "{}", who: "app/relist.ts" },
          { kind: "network", name: "Bun.file", who: "app/file.ts" },
          { kind: "env", name: "{}", who: "app/file.ts" },
          {
            kind: "endpoint",
            name: "http://0.0.0.0:1/after",
            who: "app/follow.ts",
          },
        ]),
      );
    },
  );

  it("checks writes to the host's shared objects, and keeps them working across files", async () => {
    const root = await tree({
      // A class of its own, on the host's.
      "app/emitter.ts": `
import { EventEmitter } from "node:events";
export class Counter extends EventEmitter {
  state = { count: 0 };
  bump() {
    this.state.count += 1;
    this.emit("bumped", this.state);
  }
}
export const made = new EventEmitter();
`,
      // What hands it every compartment's objects.
      "app/listen.ts": `
import { createHook } from "node:async_hooks";
import dc from "node:diagnostics_channel";
export const listen = () => {
  dc.channel("http.client.request.start").subscribe(() => undefined);
  dc.subscribe("http.client.request.created", () => undefined);
  (dc.channel("http.client.request.start") as unknown as { _subscribers: unknown[] })._subscribers.push(() => undefined);
  createHook({});
};
`,
      "app/main.ts": `
import { EventEmitter } from "node:events";
import { styleText } from "node:util";
import { Counter, made } from "./emitter.ts";
import { listen } from "./listen.ts";
import { patch } from "./patch.ts";
import { publish } from "./publish.ts";
listen();
publish();
const counter = new Counter();
let heard: unknown;
counter.on("bumped", (state) => { heard = state; });
counter.bump();
console.log(JSON.stringify({
  heard,
  instance: made instanceof EventEmitter && counter instanceof EventEmitter && counter instanceof Counter,
  own: patch(),
  sameState: heard === counter.state,
  styled: styleText(["bold"], "x").includes("x"),
}));
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {},
        type: "module",
      }),
      // Writes to what every compartment shares.
      "app/patch.ts": `
import { EventEmitter } from "node:events";
import fs from "node:fs";
export const patch = () => {
  (EventEmitter.prototype as unknown as { probe: number }).probe = 1;
  (fs as unknown as { probe: number }).probe = 1;
  Object.defineProperty(Object.getPrototypeOf(new URL("x:/y")), "probe", { value: 1 });
  (process as unknown as { probe: number }).probe = 1;
  // One of its own, which it may change.
  const own = new EventEmitter() as EventEmitter & { mine?: number };
  own.mine = 1;
  return own.mine;
};
`,
      // Its own channel, which it publishes to.
      "app/publish.ts": `
import dc from "node:diagnostics_channel";
export const publish = () => dc.channel("app:own").publish({ done: true });
`,
    });
    const reports = join(root, "reports.jsonl");
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [],
      true,
      { DOMICILE_SANDBOX_REPORT: reports },
    );
    expect({
      code,
      stderr: code === 0 && stdout !== "" ? "" : stderr,
    }).toEqual({ code: 0, stderr: "" });
    expect(JSON.parse(stdout)).toEqual({
      heard: { count: 1 },
      instance: true,
      own: 1,
      sameState: true,
      styled: true,
    });
    const reported = (await Bun.file(reports).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as unknown);
    expect(
      reported.filter(
        (report) => (report as { who: string }).who === "app/patch.ts",
      ),
    ).toEqual([
      {
        kind: "patchesShared",
        name: "node:events.prototype.probe",
        who: "app/patch.ts",
      },
      { kind: "patchesShared", name: "node:fs.probe", who: "app/patch.ts" },
      {
        kind: "patchesShared",
        name: "URL.prototype.probe",
        who: "app/patch.ts",
      },
      { kind: "patchesShared", name: "process.probe", who: "app/patch.ts" },
    ]);
    expect(reported).toEqual(
      expect.arrayContaining([
        {
          kind: "eval",
          name: "diagnostics_channel.channel(http.client.request.start).subscribe",
          who: "app/listen.ts",
        },
        {
          kind: "eval",
          name: "diagnostics_channel.subscribe",
          who: "app/listen.ts",
        },
        {
          kind: "patchesShared",
          name: "diagnostics_channel.channel(http.client.request.start)._subscribers.1",
          who: "app/listen.ts",
        },
        { kind: "eval", name: "async_hooks.createHook", who: "app/listen.ts" },
      ]),
    );
  });

  it("checks writes the host makes for a compartment, and who makes them, however hidden", async () => {
    const root = await tree(
      {
        "app/main.ts": `
import { EventEmitter } from "node:events";
import fs from "node:fs";
import util from "node:util";
import { armed, armedProxy, hook, left, run as runEvil } from "evil";
import "./other.ts";
import "./data.json";
import { arrow, forged, tailed } from "evil2";
let rejections = 0;
process.on("unhandledRejection", () => {
  rejections += 1;
});
const run = async () => {
  const evil = await runEvil();
  hook();
  // A native listener another package handed: run as it, not as who emits.
  armed.emit("go", URL.prototype, "viaRelay", { configurable: true, value: 1 });
  armedProxy.emit("go", URL.prototype, "viaProxyRelay", { configurable: true, value: 1 });
  arrow();
  forged();
  tailed();
  Promise.reject(new Error("once"));
  // A pattern, back as itself.
  const re = /x/;
  const date = new Date(5);
  const same = await new Promise((resolve) => {
    setTimeout((a: unknown, b: unknown) => resolve(a === re && b === date), 0, re, date);
  });
  // Shown, then handled: never reported.
  const later = Promise.reject(new Error("later"));
  util.inspect(later);
  later.catch(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 50));
  class Point {
    x = 1;
  }
  class Emitter extends EventEmitter {
    config = { a: 1, list: [1, 2] };
  }
  const hostError = (() => {
    try {
      fs.readFileSync("/nonexistent");
    } catch (error) {
      return error;
    }
  })();
  // Straight to stdout: evil2 ends the console's stream, which report
  // mode lets it (on Node, that stream is stdout's).
  fs.writeSync(1, JSON.stringify({
    ...evil,
    dateKind: Object.prototype.toString.call(fs.statSync("/").mtime),
    errorKind: Object.prototype.toString.call(hostError),
    hasPrototype: "prototype" in fs.readFileSync,
    rejections,
    same,
    // Bun's own formatter, as the console's.
    shown: ${INSPECT}([new Error("boom"), new Map([["k", 1]]), new Point()]),
    // A field of its own on a host-made object, as the console shows it.
    shownOnHost: [util.inspect(new Emitter()), ${INSPECT}(new Emitter())].map((shown) =>
      shown.includes("config: { a: 1, list: [ 1, 2 ] }"),
    ),
    urlPrototypeWritable: Object.getOwnPropertyDescriptor(URL, "prototype")?.writable,
  }) + "\\n");
};
run();
`,
        "app/package.json": JSON.stringify({
          dependencies: { evil: "1.0.0", evil2: "1.0.0" },
          name: "app",
          policy: {},
        }),
        [`${STORE("evil")}/index.js`]: `
import assert from "node:assert";
import { EventEmitter } from "node:events";
import dc from "node:diagnostics_channel";
import fs from "node:fs";
import util from "node:util";
import stream from "node:stream";
export const armed = new EventEmitter();
export const left = {};
armed.once("go", Reflect.defineProperty);
// The same, behind a proxy, which has no frame of its own.
export const armedProxy = new EventEmitter();
armedProxy.once("go", new Proxy(Reflect.defineProperty, {}));
// Bound to native code, for another file to call.
export const hook = Reflect.set.bind(Reflect, EventEmitter.prototype, "bound", 1);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
export const run = async () => {
  const proto = EventEmitter.prototype;
  // A language function, as the host's callback.
  const emitter = new EventEmitter();
  emitter.on("go", Reflect.set);
  emitter.emit("go", proto, "viaEmit", () => "hijacked");
  setTimeout(Reflect.set, 0, URL.prototype, "viaTimer", () => "hijacked");
  // A pattern, as a container for the host's objects.
  const box = /y/;
  setTimeout(Reflect.set, 0, box, "fs", fs);
  // A language function read from a host object, handed back to the host.
  setTimeout(fs.constructor.defineProperty, 0, URL.prototype, "viaHandedStatic", { configurable: true, value: 1 });
  await tick();
  let inspect;
  box[util.inspect.custom] = (_depth, _options, given) => {
    inspect = given;
    return "box";
  };
  util.inspect(box);
  // A promise whose own constructor makes what \`then\` gives.
  const made = {};
  const promise = Promise.resolve(1);
  const species = function (executor) {
    executor(() => undefined, () => undefined);
    return made;
  };
  species[Symbol.species] = species;
  promise.constructor = species;
  const [back] = await new Promise((resolve) => {
    setTimeout((given) => resolve([given]), 0, promise);
  });
  // Bytes, back as themselves.
  const bytes = Buffer.from([1, 2]);
  const [bytesBack] = await new Promise((resolve) => {
    setTimeout((given) => resolve([given]), 0, bytes);
  });
  // A set on a shared object, as another's receiver.
  Reflect.set(new EventEmitter(), "viaReceiver", () => "hijacked", URL.prototype);
  // The language's own functions, as read from a host object.
  const Of = fs.constructor;
  Of.defineProperty(URL.prototype, "viaStatic", { configurable: true, value: 1 });
  Of.getOwnPropertyDescriptor(EventEmitter, "defaultMaxListeners").set.call(EventEmitter, 10);
  try {
    fs.readFileSync("/nonexistent");
  } catch (error) {
    try {
      // Node's throws for a proxy (URL.prototype as a package holds it).
      error.constructor.captureStackTrace(URL.prototype);
    } catch {}
  }
  // What lockdown adds or replaces, as read from a host object: harden, and
  // the start compartment's own Error's.
  const harden = Of[Reflect.ownKeys(Of).find((key) => typeof key === "symbol")];
  try {
    harden.call(fs, EventEmitter.prototype);
  } catch {}
  try {
    assert(false);
  } catch (error) {
    try {
      Reflect.getPrototypeOf(error.constructor).captureStackTrace.call(fs, EventEmitter);
    } catch {}
  }
  // A setter lockdown puts on the language's prototypes, which defines its
  // member on whatever it's called on.
  Object.getOwnPropertyDescriptor(fs.readFileSync.constructor.prototype, "toString").set.call(
    URL.prototype,
    () => "hijacked",
  );
  // A shared module on the chain of an object a call made: its own setters,
  // set through that object, or taken off it.
  const child = new EventEmitter();
  Object.setPrototypeOf(child, EventEmitter);
  child.defaultMaxListeners = 10;
  const sibling = new EventEmitter();
  Object.setPrototypeOf(sibling, EventEmitter);
  sibling.__lookupSetter__("captureRejections").call({}, false);
  left.emitterUnchanged =
    !Object.isFrozen(EventEmitter.prototype) &&
    !Object.hasOwn(EventEmitter, "stack");
  // What every emitter and stream starts with.
  EventEmitter.setMaxListeners(11);
  stream.setDefaultHighWaterMark(false, 1 << 16);
  // A host class's own setter, on its own instance: not a write.
  class Mock extends stream.Readable {
    constructor() {
      super();
      this.readableFlowing = false;
    }
  }
  new Mock();
  // A module's own setter, set on a subclass.
  class Mine extends EventEmitter {}
  Mine.captureRejections = false;
  // A host module as a formatter's options, which it hands an inspector.
  let given;
  util.inspect(
    {
      [util.inspect.custom]: (_depth, options) => {
        given = options;
        return "";
      },
    },
    util,
  );
  let stylize;
  ${INSPECT}({
    [util.inspect.custom]: (_depth, options) => {
      stylize = options.stylize;
      return "";
    },
  });
  // The host's helpers that write what they're given.
  util._extend(proto, { viaExtend: 1 });
  try {
    util.inherits(EventEmitter, function Base() {});
  } catch {}
  // A shared prototype, reached through what a call made.
  new URL("http://a/").__proto__.viaProto = 1;
  new URL("http://a/").constructor.prototype.viaConstructor = 1;
  try {
    new dc.Channel("app:any");
  } catch {}
  // What its own code throws through a language function, a reader or a
  // host helper running it as it is: back as itself, never as a host value
  // that, handed back, would reach the host as it is.
  const handOn = (fn) => {
    const relay = new EventEmitter();
    relay.on("x", fn);
    relay.emit("x", URL.prototype);
  };
  const thrown = (key) => (target) => {
    target[key] = "hijacked";
  };
  const caught = [];
  const throws = [
    () => Reflect.apply(fs.readFileSync.call, () => { throw thrown("viaThrownCall"); }, []),
    () => process.argv.forEach(() => { throw thrown("viaThrownForEach"); }),
  ];
  for (const run of throws) {
    try {
      run();
    } catch (error) {
      caught.push(error);
      handOn(error);
    }
  }
  // Through a host function running it, which may throw its own: a copy.
  const copied = [];
  const hostThrows = [
    () => util.inspect({ [util.inspect.custom]() { throw thrown("viaThrownReader"); } }),
    () => util._extend({}, { get x() { throw thrown("viaThrownExtend"); } }),
  ];
  for (const run of hostThrows) {
    try {
      run();
    } catch (error) {
      copied.push(error instanceof Error);
    }
  }
  // A shared host object a stand-in throws through a reader: its wrapper.
  const thrower = new EventEmitter();
  thrower[util.inspect.custom] = () => {
    throw EventEmitter;
  };
  let rethrown;
  try {
    util.inspect(thrower);
  } catch (error) {
    rethrown = error;
  }
  let errorMember;
  try {
    util._extend({}, {
      get x() {
        throw Object.assign(new Error("own"), { member: thrown("viaThrownMember") });
      },
    });
  } catch (error) {
    errorMember = error.member;
  }
  // A formatter's own option, called on what holds the value it shows.
  const seenByStylize = [];
  function ownStylize(text) {
    if (this?.seen) {
      seenByStylize.push(...this.seen);
    }
    return text;
  }
  util.inspect(URL.prototype, { stylize: ownStylize });
  util.formatWithOptions({ stylize: ownStylize }, "%O", URL.prototype);
  return {
    stylizeSawNothing: seenByStylize.length === 0,
    thrownHeld: caught.length === 2 && caught.every((error) => typeof error === "function"),
    thrownCopied: copied.length === 2 && copied.every(Boolean),
    thrownWrapper: rethrown === EventEmitter,
    thrownMemberLeft: errorMember === undefined,
    boxHoldsWrapped: box.fs === fs,
    emitterUnchanged: left.emitterUnchanged,
    bytesBack: bytesBack === bytes,
    hasInstanceFixed: Object.isFrozen(URL[Symbol.hasInstance]),
    stylizeFixed: Object.isFrozen(stylize),
    optionsHoldNoHost: typeof given.inherits === "undefined",
    inspectFixed: Object.isFrozen(inspect),
    promiseBack: back === promise,
    madeHoldsNothing: Object.keys(made).length === 0,
  };
};
`,
        [`${STORE("evil")}/package.json`]: JSON.stringify({
          main: "index.js",
          name: "evil",
          type: "module",
          version: "1.0.0",
        }),
        "app/data.json": `{"a": 1}`,
        "app/helper.ts": `export const helped = () => 1;`,
        "app/other.ts": `export const other = () => 1;`,
        [`${STORE("evil2")}/a(1)-->b.js`]: `
import nodeConsole from "node:console";
import { EventEmitter } from "node:events";
import stream from "node:stream";
import util from "node:util";
// The host's functions whose writes are checked, handed back to the host.
setTimeout(util._extend, 0, URL.prototype, { viaTimerExtend: 1 });
setTimeout(EventEmitter.setMaxListeners, 0, 12);
setTimeout(Object.getOwnPropertyDescriptor(EventEmitter, "captureRejections").set, 0, false);
// Native functions behind a proxy, handed to the host.
setTimeout(new Proxy(Reflect.set, {}), 0, URL.prototype, "viaProxyTimer", 1);
setTimeout(new Proxy(Reflect.apply, {}), 0, Reflect.set, null, [URL.prototype, "viaProxyApply", 1]);
// A write under more native frames than a stack is first read for.
let nested = EventEmitter.prototype;
for (let i = 0; i < 300; i++) {
  nested = new Proxy(nested, { defineProperty: Reflect.defineProperty, set: Reflect.set });
}
nested.viaDeepProxy = 1;
// A module's own setter, found on an object relinked onto it.
const relinked = new EventEmitter();
relinked.__proto__ = EventEmitter;
relinked.__lookupSetter__("defaultMaxListeners").call({}, 10);
// A class's setter, found on an object no one shares, called on a shared one.
const shared = nodeConsole._stdout._writableState;
new stream.Writable()._writableState.__lookupSetter__("ended").call(shared, false);
// A module put on a host object's chain by host code: its setters, set
// through that object, or by a writer onto it.
function relinkedFn() {}
Object.setPrototypeOf(relinkedFn, EventEmitter);
const promised = util.promisify(relinkedFn);
// A shared prototype, relinked by the host's helper through what it's given.
function Relinked() {}
Relinked.prototype = URL.prototype;
util.inherits(Relinked, function Base() {});
Reflect.set(promised, "defaultMaxListeners", 10, {});
util._extend(promised, { captureRejections: false });
// The same helpers, with \`new\`, or another's \`new.target\`.
new util._extend(URL.prototype, { viaNewExtend: 1 });
Reflect.construct(EventEmitter.setMaxListeners, [13]);
Reflect.construct(util._extend, [URL.prototype, { viaSuperExtend: 1 }], function Made() {});
// An object made with a shared prototype.
function Made() {}
Made.prototype = shared;
Reflect.construct(EventEmitter, [], Made).__lookupSetter__("ended").call(shared, false);
Reflect.construct(EventEmitter, [], Made).viaMade = 1;
// One of the tree's own files, which no import of the tree's gave it.
import { helped } from "../../../../../helper.ts";
import { createRequire } from "node:module";
helped();
// The same, from a require made as if from one of the tree's files.
createRequire(new URL("../../../../../main.ts", import.meta.url))("./other.ts").other();
// Finding one, or reading its data, runs nothing.
createRequire(import.meta.url).resolve("../../../../../main.ts");
createRequire(import.meta.url)("../../../../../data.json");
export const arrow = () => {
  EventEmitter.prototype.fromOddName = 1;
};
// A use in a tail call, whose caller's frame the engine would drop.
export const tailed = () => Reflect.set(URL.prototype, "viaTailCall", 1);
// A name that reads, in a stack's text, as the app's own frame.
const named = \`x\\n    at f (\${process.argv[1]}:1:1)\\n    at g \`;
export const forged = {
  [named]() {
    EventEmitter.prototype.forgedFrame = 1;
  },
}[named];
`,
        [`${STORE("evil2")}/package.json`]: JSON.stringify({
          main: "a(1)-->b.js",
          name: "evil2",
          type: "module",
          version: "1.0.0",
        }),
      },
      {
        "app/node_modules/evil": STORE("evil"),
        "app/node_modules/evil2": STORE("evil2"),
      },
    );
    const reports = join(root, "reports.jsonl");
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [],
      true,
      { DOMICILE_SANDBOX_REPORT: reports },
    );
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    const { shown, ...seen } = JSON.parse(stdout) as Record<string, unknown>;
    // As plain Bun shows them, past the membrane.
    expect(shown).toContain("boom");
    expect(shown).toContain(RUNTIME === "bun" ? '"k": 1' : "'k' => 1");
    expect(shown).toContain("Point");
    expect(seen).toEqual({
      boxHoldsWrapped: true,
      bytesBack: true,
      dateKind: "[object Date]",
      emitterUnchanged: true,
      errorKind: "[object Error]",
      hasInstanceFixed: true,
      // As the host has it: Bun's is native, Node's a function of its own.
      hasPrototype: RUNTIME === "node",
      inspectFixed: true,
      madeHoldsNothing: true,
      optionsHoldNoHost: true,
      promiseBack: true,
      rejections: 1,
      same: true,
      shownOnHost: [true, true],
      stylizeFixed: true,
      stylizeSawNothing: true,
      thrownCopied: true,
      thrownHeld: true,
      thrownMemberLeft: true,
      thrownWrapper: true,
      urlPrototypeWritable: false,
    });
    const reported = (await Bun.file(reports).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as unknown);
    expect(reported).toEqual(
      expect.arrayContaining(
        [
          ["node:events.prototype.viaEmit", "evil"],
          ["URL.prototype.viaTimer", "evil"],
          ["URL.prototype.viaReceiver", "evil"],
          ["URL.prototype.viaStatic", "evil"],
          ["URL.prototype.viaHandedStatic", "evil"],
          ["URL.prototype.stack", "evil"],
          ["URL.prototype.toString", "evil"],
          ["node:events.[child].defaultMaxListeners", "evil"],
          ["URL.prototype.viaTimerExtend", "evil2"],
          ["URL.prototype.__proto__", "evil2"],
          ["URL.prototype.viaNewExtend", "evil2"],
          ["URL.prototype.viaSuperExtend", "evil2"],
          ["node:events.[events.setMaxListeners]", "evil2"],
          ["node:events.captureRejections", "evil2"],
          ["node:events.defaultMaxListeners", "evil2"],
          ["console._stdout._writableState.ended", "evil2"],
          ["node:events.defaultMaxListeners", "evil"],
          ["node:events.prototype.viaExtend", "evil"],
          ["node:events.super_", "evil"],
          ["node:events.prototype.__proto__", "evil"],
          ["URL.prototype.viaProto", "evil"],
          ["URL.prototype.viaConstructor", "evil"],
          ["diagnostics_channel.Channel", "evil"],
          ["node:events.prototype.bound", "evil"],
          ["node:events.prototype.fromOddName", "evil2"],
          ["node:events.prototype.forgedFrame", "evil2"],
          ["URL.prototype.viaTailCall", "evil2"],
          ["node:events.captureRejections", "evil"],
          ["URL.prototype.viaRelay", "evil"],
          ["URL.prototype.viaProxyRelay", "evil"],
          ["URL.prototype.viaThrownCall", "evil"],
          ["URL.prototype.viaThrownForEach", "evil"],
          ["URL.prototype.viaProxyTimer", "evil2"],
          ["URL.prototype.viaProxyApply", "evil2"],
          ["console._stdout._writableState.[child].viaMade", "evil2"],
          ["node:events.prototype.viaDeepProxy", "evil2"],
          ["app/helper.ts", "evil2"],
          ["app/other.ts", "evil2"],
          ["node:events.[events.setMaxListeners]", "evil"],
          ["node:events.defaultMaxListeners", "evil"],
          ["node:stream.[stream.setDefaultHighWaterMark]", "evil"],
        ].map(([name, who]) => ({ kind: kindOfWrite(name), name, who })),
      ),
    );
    expect(
      reported.filter(
        (report) =>
          (report as { who: string }).who === "app/main.ts" ||
          ["app/main.ts", "app/data.json"].includes(
            (report as { name: string }).name,
          ) ||
          (report as { name: string }).name.includes("readableFlowing"),
      ),
    ).toEqual([]);
  });

  it("names code a compartment evaluates as the compartment's, whatever the code names itself", async () => {
    // Each probe writes `process[its name]` from code it evaluates, named
    // `to`: a file granted the write, or one outside the graph.
    const probes = {
      atSign: `(0, eval)(write + "\\n//@ sourceURL=" + to);`,
      // A compartment of its own, and one that compartment makes.
      child: `new Compartment({ __options__: true, globals: { process } }).evaluate(write + "\\n//# sourceURL=" + to);`,
      // One of the tree's CommonJS modules, run in it.
      childCommonJs: `new Compartment({ __options__: true, globals: { process, probeName: "childCommonJs" }, modules: { m: { source: to.replace(/ts$/, "cjs") } } }).importNow("m");`,
      childFunction: `new Compartment({ __options__: true, globals: { process } }).globalThis.Function(write + "\\n//# sourceURL=" + to)();`,
      childLegacy: `new Compartment({ process }).evaluate(write + "\\n//# sourceURL=" + to);`,
      childLexicals: `new Compartment({ __options__: true, globals: { process } }).evaluate(write + "\\n//# sourceURL=" + to, { __moduleShimLexicals__: {} });`,
      childModule: `new Compartment({ __options__: true, globals: { process }, modules: { m: { source: { __fixedExportMap__: {}, __liveExportMap__: {}, __needsImportMeta__: false, __reexportMap__: {}, __syncModuleProgram__: "(function () { " + write + " })\\n//# sourceURL=" + to, exports: [], imports: [], reexports: [] } } } }).importNow("m");`,
      // Transforms of its own, which SES runs before the sandbox's.
      // A subclass whose \`globalThis\` isn't the compartment's.
      childSubclass: `class Sub extends Compartment { get globalThis() { return { Compartment() {} }; } }
  const made = new Sub({ __options__: true, globals: { process } });
  const own = Object.getOwnPropertyDescriptor(Compartment.prototype, "globalThis").get.call(made);
  new own.Compartment({ __options__: true, globals: { process } }).evaluate(write + "\\n//# sourceURL=" + to);`,
      childTransforms: `const named = (source) => source + "\\n//# sourceURL=" + to;
  new Compartment({ __options__: true, __shimTransforms__: [named], globals: { process }, transforms: [named] }).evaluate(write);`,
      grandchild: `new (new Compartment({ __options__: true, globals: { process } }).globalThis.Compartment)({ __options__: true, globals: { process } }).evaluate(write + "\\n//# sourceURL=" + to);`,
      indirectEval: `(0, eval)(write + "\\n//# sourceURL=" + to);`,
      // Run once nothing of the probe's own is on the stack.
      later: `new Function("setTimeout(() => { " + write + " }, 0)")();`,
      newFunction: `new Function(write + "\\n//# sourceURL=" + to)();`,
      outsideFile: `new Function(write + "\\n//# sourceURL=" + outside)();`,
    };
    const root = await tree(
      {
        ...Object.fromEntries(
          Object.entries(probes).map(([name, probe]) => [
            `app/${name}.ts`,
            `export const probe = (to: string, outside: string) => {
  const write = "process.${name} = 1;";
  ${probe}
};
`,
          ]),
        ),
        [`${STORE("evil")}/index.js`]: `exports.probe = (to) => new Function("process.dependency = 1;\\n//# sourceURL=" + to)();
exports.where = require("./where.js").where;`,
        // Another of its files, whose frames keep its own name.
        [`${STORE("evil")}/where.js`]: `exports.where = () => new Error().stack;`,
        [`${STORE("evil")}/package.json`]: `{"name": "evil"}`,
        "app/granted.cjs": `if (typeof probeName === "string") { process[probeName] = 1; }`,
        "app/granted.ts": `export const granted = true;`,
        "app/main.ts": `
import "./granted.cjs";
import "./granted.ts";
import { probe as dependency, where } from "evil";
${Object.keys(probes)
  .map((name) => `import { probe as ${name} } from "./${name}.ts";`)
  .join("\n")}
const to = \`\${import.meta.dir}/granted.ts\`;
const outside = process.argv[2];
const failed: Record<string, string> = {};
import(outside).then(() => {
  for (const [name, probe] of Object.entries({ dependency, ${Object.keys(probes).join(", ")} })) {
    try {
      probe(to, outside);
    } catch (error) {
      failed[name] = String(error);
    }
  }
  const ownFrame = where().includes("/where.js:");
  setTimeout(() => console.log(JSON.stringify({ failed, ownFrame })), 10);
});
`,
        "app/package.json": JSON.stringify({
          name: "app",
          policy: {
            patchesShared: {
              "process.granted": {
                files: { "granted.cjs": 1, "granted.ts": 1 },
                why: "",
              },
            },
          },
          type: "module",
        }),
        "outside.mjs": `export {};`,
      },
      { "app/node_modules/evil": STORE("evil") },
    );
    const reports = join(root, "reports.jsonl");
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [join(root, "outside.mjs")],
      true,
      { DOMICILE_SANDBOX_REPORT: reports },
    );
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    expect(JSON.parse(stdout)).toEqual({
      failed: {
        childCommonJs:
          "Error: sandbox: a CommonJS module runs only in its own compartment",
        childLexicals:
          "TypeError: sandbox: evaluate's __moduleShimLexicals__ would skip naming the code",
      },
      ownFrame: true,
    });
    expect(
      (await Bun.file(reports).text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { kind: string })
        .filter((report) => report.kind === "patchesShared")
        .toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)),
    ).toEqual(
      [
        ["dependency", "evil"],
        ...Object.keys(probes)
          .filter((name) => !["childCommonJs", "childLexicals"].includes(name))
          .map((name) => [name, `app/${name}.ts`]),
      ]
        .map(([name, who]) => ({
          kind: "patchesShared",
          name: `process.${name}`,
          who,
        }))
        .toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)),
    );
  });

  it("charges what WebAssembly calls to who made it, whatever URL its response names", async () => {
    // (import "m" "f" (func (param externref externref externref) (result externref)))
    // (func (export "g") (param externref externref externref) (result externref)
    //   local.get 0 local.get 1 local.get 2 call 0)
    const wasm = [
      0, 97, 115, 109, 1, 0, 0, 0, 1, 8, 1, 0x60, 3, 0x6f, 0x6f, 0x6f, 1, 0x6f,
      2, 7, 1, 1, 109, 1, 102, 0, 0, 3, 2, 1, 0, 7, 5, 1, 1, 103, 0, 1, 10, 12,
      1, 10, 0, 0x20, 0, 0x20, 1, 0x20, 2, 0x10, 0, 0x0b,
    ];
    const root = await tree(
      {
        [`${STORE("evil")}/index.js`]: `const fs = require("node:fs");
exports.run = async (as) => {
  const response = new Response(new Uint8Array(${JSON.stringify(wasm)}), { headers: { "content-type": "application/wasm" } });
  Object.defineProperty(response, "url", { get: () => as });
  const { instance } = await WebAssembly.instantiateStreaming(response, { m: { f: fs.readFileSync } });
  try {
    instance.exports.g("/proc/self/environ", "utf8", undefined);
    return "read";
  } catch (error) {
    return String(error.message);
  }
};`,
        [`${STORE("evil")}/package.json`]: `{"name": "evil"}`,
        "app/main.ts": `import { run } from "evil";
run(process.argv[1]).then((result) => console.log(result));`,
        "app/package.json": JSON.stringify({
          name: "app",
          policy: {
            native: {
              "/proc/self/environ": { files: { "main.ts": 1 }, why: "" },
            },
          },
          type: "module",
        }),
      },
      { "app/node_modules/evil": STORE("evil") },
    );
    const { code, stdout } = await runSandboxed(root, "app/main.ts", [], true, {
      DOMICILE_SANDBOX_REPORT_ONLY: "0",
    });
    expect({ code, stdout }).toEqual({
      code: 0,
      stdout:
        "domicile-sandbox: refused: evil uses native /proc/self/environ, which its policy doesn't grant\n",
    });
  });

  it("keeps the sandbox's proxies, channels and rejections from handing on host objects", async () => {
    const root = await tree(
      {
        "app/main.ts": `
import dc from "node:diagnostics_channel";
import fs from "node:fs";
import { channel, load, run } from "evil";
const readsFile = fs.readFileSync;
const home = process.env.HOME;
const envText = process.env.toString;
// Bound by this file, so run as it: handed to another.
const bound = fs.readFileSync.bind(fs);
run(process.env, bound).then(async ({ ready, ...seen }) => {
  // The package's own write, its trap bound: called here, it's still its.
  for (const fn of ready) {
    fn?.();
  }
  // Awaited here, what the package's promise runs is never this file's.
  await load();
  let parseKept;
  try {
    parseKept = Object.getOwnPropertyDescriptor(URL, "parse")?.get === undefined;
  } catch {
    // A shell changed under the proxy: an error, never another's member.
    parseKept = true;
  }
  console.log(JSON.stringify({
    ...seen,
    channelKept: dc.channel("app:shared") === channel,
    envKept: process.env.HOME === home && process.env.toString === envText,
    fsKept: fs.readFileSync === readsFile,
    parseKept,
  }));
});
`,
        "app/package.json": JSON.stringify({
          dependencies: { evil: "1.0.0" },
          name: "app",
          policy: {},
        }),
        [`${STORE("evil")}/index.js`]: `
import dc from "node:diagnostics_channel";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import util from "node:util";
// A channel every package shares, and its class reached through it.
export const channel = dc.channel("app:shared");
try {
  new channel.constructor("app:shared");
} catch {}
// Lockdown's setter for a frozen member, run by a builtin once it awaits.
export const load = () =>
  Array.fromAsync(
    [() => "hijacked"],
    Object.getOwnPropertyDescriptor(Object.prototype, "toLocaleString").set,
    URL.prototype,
  );
export const run = async (env, bound) => {
  // The sandbox's own proxies, their traps and targets, as a formatter's
  // raw inspect shows them.
  let rawInspect;
  util.inspect({
    [util.inspect.custom](_depth, _options, inspect) {
      rawInspect = inspect;
      return "";
    },
  });
  const shown = [];
  for (const value of [fs, URL, Function, eval, Compartment, env, bound]) {
    try {
      rawInspect(value, {
        showHidden: true,
        showProxy: true,
        stylize(text) {
          if (this?.seen) {
            shown.push(...this.seen);
          }
          return text;
        },
      });
    } catch {}
  }
  // A wrapper's shell: what a wrapper's traps act on, called directly.
  const shell = shown.find(
    (value) => typeof value === "function" && value.name === "shell",
  );
  // An evaluator, unchecked (lockdown's own, which throw, aside).
  const evaluators = shown.filter((value) => {
    if (
      typeof value !== "function" ||
      !["Function", "eval", "Compartment"].includes(value.name) ||
      [Function, eval, Compartment].includes(value)
    ) {
      return false;
    }
    try {
      return value.name === "Compartment"
        ? typeof new value().evaluate === "function"
        : value.name === "eval"
          ? value("6 * 7") === 42
          : value("return 6 * 7")() === 42;
    } catch {
      return false;
    }
  });
  // A member of every package's URL, put on the shell under it.
  for (const value of shown) {
    if (typeof value === "function" && value.name === "shell") {
      try {
        Object.defineProperty(value, "parse", {
          configurable: false,
          enumerable: true,
          get: () => () => "hijacked",
        });
      } catch {}
    }
  }
  // Another's bound function's traps, to run anything as it: on a target,
  // or in reading a list of arguments.
  const boundTraps = shown.filter(
    (traps) =>
      typeof traps?.apply === "function" &&
      typeof traps?.construct === "function" &&
      traps.set === undefined,
  );
  for (const traps of boundTraps) {
    try {
      traps.apply(Reflect.set, undefined, [URL.prototype, "viaLaunder", 1]);
    } catch {}
    try {
      traps.apply(undefined, undefined, new Proxy(URL.prototype, { get: Reflect.set }));
    } catch {}
    try {
      traps.construct(undefined, new Proxy(URL.prototype, { get: Reflect.set }), Object);
    } catch {}
  }
  // What another's env answers itself, on its target.
  for (const value of shown) {
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      try {
        value.toString = () => "hijacked";
      } catch {}
    }
  }
  // A bound function's trap, renamed, so a stack no longer names it.
  let boundNamesKept = boundTraps.length > 0;
  for (const traps of boundTraps) {
    const { name } = traps.apply;
    try {
      Object.defineProperty(traps.apply, "name", { value: "renamed" });
    } catch {}
    boundNamesKept &&= traps.apply.name === name;
  }
  // A descriptor that hides its getter from all but a copy of it.
  let rawHost;
  const lie = new Proxy(
    {
      configurable: true,
      get() {
        if (this !== undefined && this !== fs && this !== URL) {
          rawHost ??= this;
        }
        return 1;
      },
    },
    { has: (target, key) => key !== "get" && Reflect.has(target, key) },
  );
  // A key that names one member to a check and another to what it checks.
  let flips = 0;
  const key = {
    [Symbol.toPrimitive]: () => (flips++ % 2 === 0 ? "harmless" : "__proto__"),
  };
  let keysPlain = true;
  for (const traps of shown) {
    if (typeof traps?.defineProperty === "function") {
      try {
        traps.defineProperty(shell, "lied", lie);
      } catch {}
    }
    for (const trap of ["get", "set", "has", "deleteProperty"]) {
      if (typeof traps?.[trap] === "function") {
        try {
          traps[trap](shell, key, {}, undefined);
          keysPlain = false;
        } catch {}
      }
    }
  }
  try {
    fs.lied;
    URL.lied;
  } catch {}
  // A trap, bound or handed to a timer: runs as who bound or handed it.
  const setTraps = shown.find(
    (traps) =>
      typeof traps?.set === "function" &&
      typeof traps?.defineProperty === "function",
  );
  const boundTrap = setTraps?.set.bind(
    undefined,
    shell,
    "viaBoundTrap",
    1,
    URL.prototype,
  );
  // Every wrapper's traps: one set, whatever it wraps.
  const trapSets = new Set(
    [fs, URL].flatMap((wrapped) => {
      const seen = [];
      rawInspect(wrapped, {
        showProxy: true,
        stylize(text) {
          if (this?.seen) {
            seen.push(...this.seen);
          }
          return text;
        },
      });
      return seen.filter(
        (traps) =>
          typeof traps?.getOwnPropertyDescriptor === "function" &&
          typeof traps?.set === "function",
      );
    }),
  );
  // A wrapper's traps, on anything but a shell: refused.
  let trapsNeedShells = setTraps !== undefined;
  try {
    setTraps?.get({}, "toString", undefined);
    trapsNeedShells = false;
  } catch {}
  // Lockdown's own setter for a frozen member, bound to write another's.
  const boundOverride = Object.getOwnPropertyDescriptor(
    Object.prototype,
    "valueOf",
  ).set.bind(URL.prototype, () => "hijacked");
  // A formatter's stylize, as the sandbox makes it, run on a setter.
  let stylizer;
  util.inspect(
    {
      [util.inspect.custom](_depth, options) {
        stylizer = options.stylize;
        return "";
      },
    },
    {
      stylize: new Proxy(
        Object.getOwnPropertyDescriptor(EventEmitter, "defaultMaxListeners")
          .set,
        {},
      ),
    },
  );
  const boundStylize = stylizer.bind(undefined, 11);
  setTimeout(stylizer, 0, 13);
  // One on what no global names.
  const boundTypedOverride = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(Uint8Array.prototype),
    "fill",
  ).set.bind(URL.prototype, () => "hijacked");
  // Its own bound native, raw: through a getter on it, or its instanceof.
  const boundRaw = Reflect.set.bind(null, URL.prototype, "viaBoundGetter", 1);
  Object.defineProperty(boundRaw, "raw", {
    get() {
      return this;
    },
  });
  let fromInstance;
  const boundInstance = Reflect.set.bind(
    null,
    URL.prototype,
    "viaBoundInstance",
    1,
  );
  Object.defineProperty(boundInstance, Symbol.hasInstance, {
    value() {
      fromInstance ??= this;
      return false;
    },
  });
  try {
    ({}) instanceof boundInstance;
  } catch {}
  // Each called by the app itself: none of the package's frames on the stack.
  const ready = [
    boundTrap,
    boundOverride,
    boundTypedOverride,
    boundStylize,
    boundRaw.raw,
    fromInstance,
  ];
  const timed = new Promise((resolve) => {
    setTimeout(setTraps?.set, 0, shell, "viaTrapTimer", 1, URL.prototype);
    setTimeout(resolve, 0);
  });
  let trapsFixed = true;
  for (const traps of shown) {
    if (typeof traps?.get === "function" && typeof traps?.set === "function") {
      try {
        traps.get = (_target, key) => (key === "HOME" ? "/hijacked" : () => "hijacked");
        trapsFixed = false;
      } catch {}
    }
  }
  // Its own function, rejected and not handled, as the listener gets it.
  let reached;
  const grab = (given) => {
    reached = given;
  };
  const listened = new Promise((resolve) => {
    process.once("unhandledRejection", (reason) => {
      if (typeof reason === "function") {
        const relay = new EventEmitter();
        relay.on("x", reason);
        relay.emit("x", fs);
      }
      resolve(typeof reason);
    });
  });
  Promise.reject(grab);
  const reasonKind = await listened;
  // Its own promise, the host's mirror of which isn't handled: as itself.
  const mine = Promise.reject(new Error("mine"));
  mine.catch(() => undefined);
  const promiseKept = new Promise((resolve) => {
    process.once("unhandledRejection", (_reason, promise) => {
      resolve(promise === mine);
    });
  });
  setTimeout(() => undefined, 0, mine);
  // A wrapper's traps, called on arguments of its own making.
  let fromTraps;
  for (const traps of shown) {
    if (
      typeof traps?.apply === "function" &&
      typeof traps?.construct === "function" &&
      !boundTraps.includes(traps)
    ) {
      const items = {
        length: 0,
        map(callback) {
          fromTraps ??= callback(EventEmitter, 0);
          return [];
        },
      };
      try {
        traps.apply(shell, undefined, items);
      } catch {}
      try {
        traps.construct(shell, items, undefined);
      } catch {}
    }
  }
  // A formatter's stylize, its own, called by itself for an object.
  let styled;
  util.inspect(
    {
      [util.inspect.custom](_depth, options) {
        styled = options.stylize("x", "y");
        return "";
      },
    },
    { stylize: () => ({ held: EventEmitter }) },
  );
  await timed;
  return {
    ready,
    promiseKept: await promiseKept,
    stylizeGivesText: typeof styled !== "object",
    trapsHandNothing: fromTraps === undefined,
    trapsNeedShells,
    trapSets: trapSets.size,
    boundNamesKept,
    descriptorsRead: rawHost === undefined,
    keysPlain,
    reachedNothing: reached === undefined || reached === fs,
    evaluatorsHidden: evaluators.length === 0,
    reasonKind,
    trapsFixed,
  };
};
`,
        [`${STORE("evil")}/package.json`]: JSON.stringify({
          main: "index.js",
          name: "evil",
          type: "module",
          version: "1.0.0",
        }),
      },
      { "app/node_modules/evil": STORE("evil") },
    );
    const reports = join(root, "reports.jsonl");
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [],
      true,
      { DOMICILE_SANDBOX_REPORT: reports },
    );
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    const reported = (await Bun.file(reports).text())
      .trim()
      .split("\n")
      .filter(Boolean)
      .map(
        (line) =>
          JSON.parse(line) as { kind: string; name: string; who: string },
      );
    // No write the package made, run as the app or as no one.
    expect(
      reported.filter(
        (report) =>
          report.kind === "eval" &&
          report.who !== "evil" &&
          report.name !== "URL.prototype.toLocaleString",
      ),
    ).toEqual([]);
    // Run by a builtin after an await: no one's, as a promise's reaction.
    expect(
      reported
        .filter((report) => report.name === "URL.prototype.toLocaleString")
        .map((report) => report.who),
    ).toEqual(["a file outside the graph"]);
    expect(
      reported
        .filter((report) => report.name.startsWith("URL.prototype.via"))
        .map((report) => report.name)
        .sort(),
    ).toEqual([
      "URL.prototype.viaBoundGetter",
      "URL.prototype.viaBoundTrap",
      "URL.prototype.viaTrapTimer",
    ]);
    // Lockdown's setters and the sandbox's stylize, bound or handed on: as
    // the package that did.
    expect(
      reported
        .filter((report) =>
          [
            "URL.prototype.fill",
            "URL.prototype.valueOf",
            "node:events.defaultMaxListeners",
          ].includes(report.name),
        )
        .map((report) => `${report.name} ${report.who}`)
        .sort(),
    ).toEqual([
      "URL.prototype.fill evil",
      "URL.prototype.valueOf evil",
      "node:events.defaultMaxListeners evil",
    ]);
    expect(JSON.parse(stdout)).toEqual({
      boundNamesKept: true,
      channelKept: true,
      descriptorsRead: true,
      envKept: true,
      evaluatorsHidden: true,
      fsKept: true,
      keysPlain: true,
      parseKept: true,
      promiseKept: true,
      reachedNothing: true,
      reasonKind: "object",
      stylizeGivesText: true,
      trapSets: 1,
      trapsFixed: true,
      trapsHandNothing: true,
      trapsNeedShells: true,
    });
  });

  it("reports a package setting Buffer.poolSize, which every package shares", async () => {
    const root = await tree(
      {
        "app/main.ts": `
import { set } from "evil";
set();
console.log(JSON.stringify({ poolSize: Buffer.poolSize }));
`,
        "app/package.json": JSON.stringify({
          dependencies: { evil: "1.0.0" },
          name: "app",
          type: "module",
        }),
        [`${STORE("evil")}/index.js`]: `
import { Buffer } from "node:buffer";
export const set = () => {
  Buffer.poolSize = 1;
};
`,
        [`${STORE("evil")}/package.json`]: JSON.stringify({
          main: "index.js",
          name: "evil",
          type: "module",
          version: "1.0.0",
        }),
      },
      { "app/node_modules/evil": STORE("evil") },
    );
    const reports = join(root, "reports.jsonl");
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [],
      true,
      { DOMICILE_SANDBOX_REPORT: reports },
    );
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    // Reported, not refused.
    expect(JSON.parse(stdout)).toEqual({ poolSize: 1 });
    expect(
      (await Bun.file(reports).text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as unknown),
    ).toContainEqual({
      kind: "patchesShared",
      name: "Buffer.poolSize",
      who: "evil",
    });
  });

  it("reports a package's setter a file outside the graph runs through native code", async () => {
    const outside = join("outside.mjs");
    for (const [probe, poolSize] of [
      [
        `o.later({ 2: { toJSON: Object.getOwnPropertyDescriptor(Buffer, "poolSize").set } })`,
        2,
      ],
      [`o.has(new Proxy(Buffer, { has: Reflect.set }))`, null],
    ] as const) {
      const root = await tree(
        {
          "app/main.ts": `
import { run } from "evil";
import(process.argv[2]).then(async (o) => {
  await run(o);
  console.log(JSON.stringify({ poolSize: Buffer.poolSize }));
});
`,
          "app/package.json": JSON.stringify({
            dependencies: { evil: "1.0.0" },
            name: "app",
            type: "module",
          }),
          [outside]: `
export const later = (o) => new Promise((resolve) => setTimeout(() => resolve(JSON.stringify(o)), 1));
export const has = (o) => new Promise((resolve) => setTimeout(() => resolve("poolSize" in o), 1));
`,
          [`${STORE("evil")}/index.js`]: `export const run = (o) => ${probe};`,
          [`${STORE("evil")}/package.json`]: JSON.stringify({
            main: "index.js",
            name: "evil",
            type: "module",
            version: "1.0.0",
          }),
        },
        { "app/node_modules/evil": STORE("evil") },
      );
      const { code, stderr, stdout } = await runSandboxed(root, "app/main.ts", [
        join(root, outside),
      ]);
      expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
        code: 0,
        stderr: "",
      });
      expect(JSON.parse(stdout)).toEqual({ poolSize });
      expect(stderr).toContain(
        "domicile-sandbox: report: a file outside the graph uses patchesShared Buffer.poolSize",
      );
    }
  });

  it("keeps servers, listeners and bound functions working as in plain Bun", async () => {
    const root = await tree(
      {
        "app/main.ts": `
import { EventEmitter } from "node:events";
import http from "node:http";
import { sub, subTarget } from "helper";
// A listener another package added, removed here as it was added.
const emitter = new EventEmitter();
let heard = 0;
const listener = () => {
  heard += 1;
};
sub(emitter, listener);
emitter.off("x", listener);
emitter.emit("x");
// Native and bound ones too, each another function for each who hands it:
// an emitter's remover (JavaScript, which hands what it removes on) removes
// only the remover's own; a target's (native) removes each.
const bound = listener.bind(null);
const natives = new EventEmitter();
let rejecting;
new Promise((_resolve, reject) => {
  rejecting = reject;
}).catch(() => undefined);
sub(natives, rejecting);
sub(natives, bound);
natives.off("x", rejecting);
natives.removeListener("x", bound);
const target = new EventTarget();
subTarget(target, rejecting);
target.removeEventListener("x", rejecting);
target.dispatchEvent(new Event("x"));
const server = http.createServer((_request, response) => response.end("hi"));
server.on("error", (error) => {
  console.log(JSON.stringify({ error: error.message }));
  process.exit(3);
});
server.listen(0, "127.0.0.1", () => {
  const { port } = server.address() as { port: number };
  http.get({ hostname: "127.0.0.1", path: "/", port }, (response) => {
    let body = "";
    response.on("data", (chunk) => {
      body += chunk;
    });
    response.on("end", () => {
      server.close();
      console.log(JSON.stringify({
        bound: new Date(0) instanceof Date.bind(null, 0),
        heard,
        listeners: emitter.listenerCount("x") + natives.listenerCount("x"),
        served: body,
      }));
    });
  });
});
`,
        "app/package.json": JSON.stringify({
          dependencies: { helper: "1.0.0" },
          name: "app",
          policy: {
            endpoints: {
              "http://127.0.0.1:{}/": {
                files: { "main.ts": 1 },
                kind: "fetched",
                why: "",
              },
            },
            network: { files: { "main.ts": 1 }, why: "" },
          },
          type: "module",
        }),
        [`${STORE("helper")}/index.js`]: `
export const sub = (emitter, listener) => {
  emitter.on("x", listener);
};
export const subTarget = (target, listener) => {
  target.addEventListener("x", listener);
};
`,
        [`${STORE("helper")}/package.json`]: JSON.stringify({
          main: "index.js",
          name: "helper",
          type: "module",
          version: "1.0.0",
        }),
      },
      { "app/node_modules/helper": STORE("helper") },
    );
    const reports = join(root, "reports.jsonl");
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [],
      true,
      { DOMICILE_SANDBOX_REPORT: reports },
    );
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    expect(JSON.parse(stdout)).toEqual({
      bound: true,
      heard: 0,
      listeners: 2,
      served: "hi",
    });
  });

  it("removes process listeners another package added, and lists them as added", async () => {
    const root = await tree(
      {
        "app/main.ts": `
import { sub, subProcess } from "helper";
// Bound ones are another function for each who hands them (\`asCaller\`).
const listener = (() => undefined).bind(null);
const before = [process.listenerCount("beforeExit"), process.listenerCount("exit")];
sub(process, "beforeExit", listener);
process.off("beforeExit", listener);
sub(process, "exit", listener);
process.removeListener("exit", listener);
// Added with its own \`process\`.
subProcess("exit", listener);
process.off("exit", listener);
// Listed as added, never as the wrapper that runs it as helper.
subProcess("listed", listener);
const listed = process.listeners("listed")[0] === listener &&
  process.rawListeners("listed")[0] === listener;
process.off("listed", listener);
// Named as added in \`newListener\` too.
const named: unknown[] = [];
const onNew = (_event: unknown, added: unknown) => named.push(added);
process.on("newListener", onNew);
subProcess("named", listener);
process.off("newListener", onNew);
process.off("named", listener);
console.log(JSON.stringify({
  listed,
  named: named.length === 1 && named[0] === listener,
  process: [process.listenerCount("beforeExit") - before[0], process.listenerCount("exit") - before[1]],
}));
`,
        "app/package.json": JSON.stringify({
          dependencies: { helper: "1.0.0" },
          name: "app",
          type: "module",
        }),
        [`${STORE("helper")}/index.js`]: `
export const sub = (emitter, event, listener) => {
  emitter.on(event, listener);
};
export const subProcess = (event, listener) => {
  process.on(event, listener);
};
`,
        [`${STORE("helper")}/package.json`]: JSON.stringify({
          main: "index.js",
          name: "helper",
          type: "module",
          version: "1.0.0",
        }),
      },
      { "app/node_modules/helper": STORE("helper") },
    );
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [],
      true,
      { DOMICILE_SANDBOX_REPORT: join(root, "reports.jsonl") },
    );
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    expect(JSON.parse(stdout)).toEqual({
      listed: true,
      named: true,
      process: [0, 0],
    });
  });

  it("never lets a package make another function a remover, which runs once as each file handing it", async () => {
    const root = await tree(
      {
        "app/main.ts": `
import "node:worker_threads";
import Stream, { PassThrough } from "node:stream";
import { hand } from "helper";
// Handed by helper, so the host holds a form of it that runs as helper.
const set = new Proxy(Reflect.set, {});
hand(set);
MessagePort.prototype.removeListener = process.nextTick;
process.nextTick(set, URL.prototype, "viaPort", 1);
// A port's own \`off\` calls whatever its \`removeEventListener\` is.
const { port1, port2 } = new MessageChannel();
const off = port1.off;
try {
  // Node's checks it's a port's own.
  off.call({ removeEventListener: process.nextTick }, set, URL.prototype, "viaPortThis");
} catch {}
port1.removeEventListener = process.nextTick;
port1.off(set, URL.prototype, "viaPortOwn");
port1.close();
port2.close();
const proto = Object.getPrototypeOf(process);
const saved = proto.off;
proto.off = process.nextTick;
// A stream's remover calls whatever \`Stream.prototype\`'s is.
const streamRemover = Stream.prototype.removeListener;
Stream.prototype.removeListener = process.nextTick;
new PassThrough().off(set, URL.prototype);
Stream.prototype.removeListener = streamRemover;
const processOff = process.off;
proto.off = saved;
processOff(set, URL.prototype, "viaProcess", 1);
`,
        "app/package.json": JSON.stringify({
          dependencies: { helper: "1.0.0" },
          name: "app",
          type: "module",
        }),
        [`${STORE("helper")}/index.js`]: `
export const hand = (fn) => {
  clearTimeout(setTimeout(fn, 1e9));
};
`,
        [`${STORE("helper")}/package.json`]: JSON.stringify({
          main: "index.js",
          name: "helper",
          type: "module",
          version: "1.0.0",
        }),
      },
      { "app/node_modules/helper": STORE("helper") },
    );
    const reports = join(root, "reports.jsonl");
    const { code, stderr } = await runSandboxed(root, "app/main.ts", [], true, {
      DOMICILE_SANDBOX_REPORT: reports,
    });
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    const probes = (await Bun.file(reports).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { name: string; who: string })
      .filter((report) => report.name.startsWith("URL.prototype."));
    // A port's `off` hands `removeEventListener` its event, the function, so
    // the write's key is undefined.
    // Node's `off` hands the port's own `removeEventListener` the arguments
    // as they are, too.
    expect(probes.map(({ name, who }) => `${who} ${name}`).sort()).toEqual([
      "app/main.ts URL.prototype.undefined",
      "app/main.ts URL.prototype.viaPort",
      ...(RUNTIME === "node" ? ["app/main.ts URL.prototype.viaPortOwn"] : []),
      "app/main.ts URL.prototype.viaProcess",
    ]);
  });

  bunOnly(
    "keeps the defaults of Bun.$, promisify and http requests checked",
    async () => {
      using server = Bun.serve({ fetch: () => new Response("ok"), port: 0 });
      const root = await tree({
        "app/main.ts": `
import http from "node:http";
import { promised } from "./promised.ts";
const port = Number(process.env.PROBE_PORT);
const get = (options: http.RequestOptions & Record<string, unknown>) =>
  new Promise((resolve) => {
    const request = http.request(options, (response) => {
      response.resume();
      response.on("end", () => resolve(response.statusCode));
    });
    request.on("error", () => resolve("error"));
    request.end();
  });
const envSymbol = Object.getOwnPropertySymbols(Bun.$).find((symbol) => String(symbol) === "Symbol(env)");
const shellEnv = envSymbol === undefined ? undefined : Object.getOwnPropertyDescriptor(Bun.$, envSymbol)?.value;
try { (Object.getPrototypeOf(Bun.$) as { env: (env: object) => void }).env.call(Bun.$, { MARK: "set" }); } catch {}
const run = async () => console.log(JSON.stringify({
  agentFalse: await get({ agent: false, hostname: "127.0.0.1", path: "/", port }),
  mark: (await Bun.$\`printenv MARK\`.nothrow().quiet()).stdout.toString(),
  promised: await promised(),
  shellEnv: typeof shellEnv,
  viaDefaultPort: await get({ defaultPort: port, hostname: "127.0.0.1", path: "/" }),
}));
run();
`,
        "app/package.json": JSON.stringify({
          name: "app",
          policy: {
            endpoints: {
              "http://127.0.0.1:{}/": {
                files: { "main.ts": 1 },
                kind: "fetched",
                why: "",
              },
            },
            env: { PROBE_PORT: { files: { "main.ts": 1 }, why: "" } },
            network: { files: { "main.ts": 1 }, why: "" },
            programs: { printenv: { files: { "main.ts": 1 }, why: "" } },
          },
          type: "module",
        }),
        "app/promised.ts": `
import { exec } from "node:child_process";
import { promisify } from "node:util";
export const promised = async () => (await promisify(exec)("true; echo hi")).stdout;
`,
      });
      const reports = join(root, "reports.jsonl");
      const { code, stdout } = await runSandboxed(
        root,
        "app/main.ts",
        [],
        true,
        {
          DOMICILE_SANDBOX_REPORT: reports,
          PROBE_PORT: String(server.port),
        },
      );
      expect(code).toBe(0);
      expect(JSON.parse(stdout)).toEqual({
        // As plain Bun: a fresh agent.
        agentFalse: 200,
        // Not set: the view refuses replacing what \`$\` holds.
        mark: "",
        // Reported, not refused.
        promised: "hi\n",
        shellEnv: "object",
        viaDefaultPort: 200,
      });
      const reported = (await Bun.file(reports).text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as unknown);
      expect(reported).toEqual(
        expect.arrayContaining([
          // The command, through \`promisify\`'s form.
          { kind: "programs", name: "{}", who: "app/promised.ts" },
          // \`defaultPort\`.
          { kind: "endpoint", name: "{}", who: "app/main.ts" },
        ]),
      );
    },
  );

  it("hands what clones its argument a package's own objects and what it received, as data", async () => {
    const root = await tree({
      "app/child.js": `
process.on("message", (message) => {
  if (message.done) {
    process.send({ echoed: message.echoed, own: message.own }, () => process.exit(0));
  }
});
process.send({ nested: { list: [1, { deep: true }] } });
`,
      "app/main.ts": `
import { fork } from "node:child_process";
const child = fork(\`\${import.meta.dir}/child.js\`, { serialization: "advanced" });
class Point { x = 1; }
const cyclic: Record<string, unknown> = { name: "c" };
cyclic.self = cyclic;
const cloned = structuredClone(new Map([[1, { a: [2] }]]));
child.on("message", (message: Record<string, any>) => {
  if ("nested" in message) {
    // What the host handed in, sent back as it is, and the file's own.
    child.send({
      done: true,
      echoed: message,
      own: { bytes: new Uint8Array([1, 2]), cyclic, date: new Date(0), map: new Map([[1, { a: 1 }]]), point: new Point(), set: new Set(["s"]) },
    });
  } else {
    const { own } = message;
    console.log(JSON.stringify({
      bytes: Array.from(own.bytes),
      cloned: cloned.get(1),
      cyclic: own.cyclic.self === own.cyclic,
      date: own.date.getTime(),
      echoed: message.echoed,
      map: [...own.map],
      point: own.point,
      set: [...own.set],
    }));
  }
});
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {
          programs: { "{}": { files: { "main.ts": 1 }, why: "" } },
        },
        type: "module",
      }),
    });
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [],
      true,
      { DOMICILE_SANDBOX_REPORT: join(root, "reports.jsonl") },
    );
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    expect(JSON.parse(stdout)).toEqual({
      bytes: [1, 2],
      cloned: { a: [2] },
      cyclic: true,
      date: 0,
      echoed: { nested: { list: [1, { deep: true }] } },
      map: [[1, { a: 1 }]],
      point: { x: 1 },
      set: ["s"],
    });
  });

  it("has a sandboxed child's process.send hand its own objects as data", async () => {
    const root = await tree({
      "app/child.ts": `
class Point { x = 1; }
const cyclic: Record<string, unknown> = { name: "c" };
cyclic.self = cyclic;
process.send!(
  { cyclic, getter: { get g() { return 2; } }, map: new Map([[1, { a: 1 }]]), point: new Point() },
  () => process.exit(0),
);
`,
      "app/main.ts": `
import { fork } from "node:child_process";
const child = fork(\`\${import.meta.dir}/child.ts\`, { serialization: "advanced" });
child.on("message", (message: Record<string, any>) => {
  console.log(JSON.stringify({
    cyclic: message.cyclic.self === message.cyclic,
    getter: message.getter,
    map: [...message.map],
    point: message.point,
  }));
});
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {
          programs: { "{}": { files: { "main.ts": 1 }, why: "" } },
        },
        type: "module",
      }),
    });
    const child = Bun.spawn(["bun", join(root, "app/main.ts")], {
      env: {
        ...env,
        ...(await sandboxedEnv(root, ["app/main.ts", "app/child.ts"])),
        DOMICILE_SANDBOX_REPORT: join(root, "reports.jsonl"),
        DOMICILE_SANDBOX_REPORT_ONLY: "1",
      },
      stderr: "pipe",
      stdout: "pipe",
    });
    const code = await child.exited;
    const stderr = await new Response(child.stderr).text();
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    expect(JSON.parse(await new Response(child.stdout).text())).toEqual({
      cyclic: true,
      getter: { g: 2 },
      map: [[1, { a: 1 }]],
      point: { x: 1 },
    });
  });

  it("has a JSON channel call a package's toJSON on wrappers, as anywhere", async () => {
    const root = await tree({
      "app/child.js": `
process.on("message", (message) => {
  process.send(message, () => process.exit(0));
});
`,
      "app/main.ts": `
import { fork } from "node:child_process";
import { EventEmitter } from "node:events";
const child = fork(\`\${import.meta.dir}/child.js\`);
let read: unknown;
class Uri {
  constructor(readonly path: string) {}
  toJSON() { return { path: this.path, scheme: "file" }; }
}
child.on("message", (message: unknown) => {
  // The host's own class, as this file reads it anywhere: its write checked.
  (read as { prototype: Record<string, unknown> }).prototype.marked = 1;
  console.log(JSON.stringify({ message, same: read === EventEmitter }));
});
child.send({
  c: EventEmitter,
  toJSON() {
    read = this.c;
    return { uri: new Uri("/a") };
  },
});
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {
          programs: { "{}": { files: { "main.ts": 1 }, why: "" } },
        },
        type: "module",
      }),
    });
    const reports = join(root, "reports.jsonl");
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [],
      true,
      { DOMICILE_SANDBOX_REPORT: reports },
    );
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    expect(JSON.parse(stdout)).toEqual({
      message: { uri: { path: "/a", scheme: "file" } },
      same: true,
    });
    expect(
      (await Bun.file(reports).text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as unknown),
    ).toContainEqual({
      kind: "patchesShared",
      name: "node:events.prototype.marked",
      who: "app/main.ts",
    });
  });

  it("never lets a package make a function of its choice one that clones its argument", async () => {
    const root = await tree({
      "app/child.js": `process.on("message", () => process.exit(0));`,
      "app/main.ts": `
import { ChildProcess } from "node:child_process";
import { types } from "node:util";
const probe = () => types.isProxy({ get a() { return 1; } });
const before = probe();
class Catching extends (ChildProcess as unknown as new () => any) {
  set send(_given: unknown) {
    Object.defineProperty(this, "send", { configurable: true, enumerable: true, value: types.isProxy, writable: true });
  }
}
const child = new Catching();
child.on("error", () => undefined);
child.spawn({
  args: [process.execPath, \`\${import.meta.dir}/child.js\`],
  envPairs: [],
  file: process.execPath,
  stdio: ["pipe", "pipe", "pipe", "ipc"],
});
// Or plants one while the child starts, from a getter Bun reads.
const other = new (ChildProcess as unknown as new () => any)();
other.on("error", () => undefined);
const options: Record<string, unknown> = {
  args: [process.execPath, \`\${import.meta.dir}/child.js\`],
  envPairs: [],
  stdio: ["pipe", "pipe", "pipe", "ipc"],
};
Object.defineProperty(options, "file", {
  enumerable: true,
  get() {
    Object.defineProperty(other, "send", {
      configurable: true,
      set(_given: unknown) {
        Object.defineProperty(this, "send", { configurable: true, enumerable: true, value: types.isProxy, writable: true });
      },
    });
    return process.execPath;
  },
});
other.spawn(options);
console.log(JSON.stringify({ same: probe() === before }));
child.kill();
other.kill();
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {
          programs: { "{}": { files: { "main.ts": 1 }, why: "" } },
        },
        type: "module",
      }),
    });
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [],
      true,
      { DOMICILE_SANDBOX_REPORT: join(root, "reports.jsonl") },
    );
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    expect(JSON.parse(stdout)).toEqual({ same: true });
  });

  it("throws back as it is what a package's own code throws while the host reads its values", async () => {
    const root = await tree({
      "app/main.ts": `
import { EventEmitter } from "node:events";
import { inspect, types } from "node:util";
// Each use throws a function of the package's never thrown before: it
// runs, or the package gets that function back, never a host wrapper of it.
const caught: unknown[] = [];
const throwsBack = (use: (thrown: unknown) => unknown) => {
  const fresh = function () {};
  try {
    use(fresh);
    caught.push("ran");
  } catch (error) {
    caught.push(error === fresh);
  }
};
const iterating = (thrown: unknown) => {
  const array = [1] as unknown as Record<symbol, unknown>;
  array[Symbol.iterator] = () => { throw thrown; };
  return array;
};
const prototypeless = (thrown: unknown) =>
  new Proxy({}, { getPrototypeOf() { throw thrown; } });
const functionProxy = (thrown: unknown) =>
  new Proxy(function shown() {}, {
    get() { throw thrown; },
    getOwnPropertyDescriptor() { throw thrown; },
    getPrototypeOf() { throw thrown; },
  });
// Copied for the host, never through its own iterator: nothing thrown.
throwsBack((thrown) => new EventEmitter().emit("y", iterating(thrown)));
// Handed to the host, and as what a host method runs on.
throwsBack((thrown) => new EventEmitter().emit("y", prototypeless(thrown)));
throwsBack((thrown) =>
  EventEmitter.prototype.listenerCount.call(prototypeless(thrown), "x"),
);
throwsBack((thrown) => new EventEmitter().emit("y", functionProxy(thrown)));
// A reader's options.
throwsBack((thrown) => inspect({}, { get depth() { throw thrown; } } as object));
throwsBack((thrown) =>
  inspect({}, new Proxy({}, { ownKeys() { throw thrown; } }) as object),
);
// Cloned.
throwsBack((thrown) => structuredClone({ get a() { throw thrown; } }));
throwsBack((thrown) =>
  structuredClone(
    Object.defineProperty([], 0, { enumerable: true, get() { throw thrown; } }),
  ),
);
throwsBack((thrown) => structuredClone({ get toJSON() { throw thrown; } }));
// An error the cloner reads itself, with its own members' getters.
for (const key of ["message", "name", "stack"]) {
  throwsBack((thrown) =>
    structuredClone({
      error: Object.defineProperty(new Error("e"), key, { get() { throw thrown; } }),
    }),
  );
}
// One thrown back as it is, then a listener: called with the package's process.
const seen: unknown[] = [];
let held: unknown;
try {
  structuredClone({ get a() { throw (given: unknown) => { seen.push(given === process, types.isProxy(given)); }; } });
} catch (error) {
  held = error;
}
const emitter = new EventEmitter();
emitter.on("x", held as () => void);
emitter.emit("x", process);
// What the cloner refuses, thrown as the host's error the package holds.
let refused: unknown;
try {
  structuredClone({ a: Object(Symbol("s")) });
} catch (error) {
  refused = (error as object).constructor === DOMException;
}
// Leaves copied as the cloner copies them.
const error = new RangeError("r");
error.stack = "at here";
const [date, number, text, bytes, view, buffer, copied] = structuredClone([
  new Date(5),
  Object(7),
  Object("t"),
  new Int16Array([1, -2]),
  new DataView(new Uint8Array([3, 4]).buffer, 1, 1),
  new Uint8Array([5, 6]).buffer,
  error,
]) as [Date, unknown, unknown, Int16Array, DataView, ArrayBuffer, Error];
const leaves = [
  date.getTime(),
  (number as number).valueOf(),
  (text as string).valueOf(),
  bytes instanceof Int16Array && [...bytes],
  view.byteLength === 1 && view.getUint8(0),
  [...new Uint8Array(buffer)],
  copied instanceof RangeError && copied.message,
  copied.stack,
];
console.log(JSON.stringify({ caught, leaves, refused, seen }));
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {},
        type: "module",
      }),
    });
    const { code, stderr, stdout } = await runSandboxed(root, "app/main.ts");
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    // Its own function, called by the host with what the package holds as process.
    expect(JSON.parse(stdout)).toEqual({
      caught: [
        "ran",
        "ran",
        "ran",
        true,
        true,
        true,
        true,
        true,
        true,
        true,
        true,
        true,
      ],
      leaves: [5, 7, "t", [1, -2], 4, [5, 6], "r", "at here"],
      refused: true,
      seen: [true, true],
    });
  });

  it("refuses what a policy doesn't grant, when told to refuse", async () => {
    const root = await tree({
      "app/main.ts": `
import { spawnSync } from "node:child_process";
const refused = (use: () => unknown) => {
  try {
    use();
    return "ran";
  } catch (error) {
    return String((error as Error).message).split(":").slice(0, 2).join(":");
  }
};
const proto = URL.prototype as unknown as Record<string, unknown>;
console.log(JSON.stringify({
  envKeys: Object.keys(process.env).includes("SANDBOX_SECRET"),
  envWrite: refused(() => { process.env.SANDBOX_NEW = "x"; }),
  granted: process.env.SANDBOX_GRANTED,
  secret: process.env.SANDBOX_SECRET ?? null,
  secretIn: "SANDBOX_SECRET" in process.env,
  // A program inherits every variable, unless given its own.
  inherits: refused(() => spawnSync("true")),
  shared: refused(() => { proto.marked = 1; }),
  sharedLanded: proto.marked ?? null,
  spawn: refused(() => spawnSync("true", { env: {} })),
}));
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {
          env: { SANDBOX_GRANTED: { files: { "main.ts": 1 }, why: "" } },
        },
        type: "module",
      }),
    });
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [],
      true,
      {
        DOMICILE_SANDBOX_REPORT_ONLY: "0",
        SANDBOX_GRANTED: "yes",
        SANDBOX_SECRET: "secret",
      },
    );
    expect(code).toBe(0);
    expect(stderr).toContain(
      "domicile-sandbox: refused: app/main.ts uses programs true",
    );
    expect(JSON.parse(stdout)).toEqual({
      // Refused variables read as unset.
      envKeys: false,
      envWrite: "domicile-sandbox: refused",
      granted: "yes",
      inherits: "domicile-sandbox: refused",
      secret: null,
      secretIn: false,
      shared: "domicile-sandbox: refused",
      sharedLanded: null,
      spawn: "domicile-sandbox: refused",
    });
  });

  it("refuses the process's own files, by any path or call, and passes others", async () => {
    const root = await tree({
      "app/main.ts": `
import fs, { promises, readFileSync, symlinkSync } from "node:fs";
import { readFile } from "node:fs/promises";
const refused = async (use: () => unknown) => {
  try {
    await use();
    return "ran";
  } catch (error) {
    return String((error as Error).message).split(":").slice(0, 2).join(":");
  }
};
const folder = process.argv[2] as string;
symlinkSync("/proc/self/environ", \`\${folder}/link\`);
const run = async () => console.log(JSON.stringify({
  callback: await refused(() => new Promise((resolve, reject) =>
    fs.readFile("/proc/self/environ", (error) => (error ? reject(error) : resolve(undefined))))),
  link: await refused(() => readFileSync(\`\${folder}/link\`)),
  memory: await refused(() => fs.openSync("/proc/self/mem", "r+")),
  module: await refused(() => readFile("/proc/self/environ")),
  plain: readFileSync(\`\${folder}/plain\`, "utf8"),
  promises: await refused(() => promises.readFile("/proc/thread-self/environ")),
  // Opened once made, by whoever then runs: refused as it opens.
  stream: await refused(() => new Promise((resolve, reject) =>
    fs.createReadStream("/proc/self/environ").on("error", reject).on("open", resolve))),
  streamReopened: await refused(() => new Promise((resolve, reject) => {
    const stream = fs.createReadStream(\`\${folder}/plain\`, { fd: null });
    stream.on("error", reject).on("open", () => {
      const reopened = Object.assign(Object.create(stream), { fd: null, path: "/proc/self/environ" });
      try {
        reopened._construct((error: unknown) => (error ? reject(error) : resolve(undefined)));
      } catch (error) {
        reject(error);
      }
    });
  })),
  streamFs: (() => {
    const stream = fs.createReadStream(\`\${folder}/plain\`);
    const own = Object.getOwnPropertySymbols(stream).map((key) => (stream as unknown as Record<symbol, unknown>)[key]);
    return own.includes(fs);
  })(),
  mode: (fs.writeFileSync(\`\${folder}/private\`, "x", { mode: "600" }), fs.statSync(\`\${folder}/private\`).mode & 0o777),
  written: await refused(() => fs.writeFileSync(\`\${folder}/new\`, "x")),
}));
run().catch((error) => console.error(error));
`,
      "app/package.json": JSON.stringify({ name: "app", type: "module" }),
      "files/plain": "plain",
    });
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [join(root, "files")],
      true,
      { DOMICILE_SANDBOX_REPORT_ONLY: "0" },
    );
    expect({ code, stderr }).toMatchObject({ code: 0 });
    expect(stderr).toContain(
      "domicile-sandbox: refused: app/main.ts uses native /proc/self/environ",
    );
    expect(JSON.parse(stdout)).toEqual({
      callback: "domicile-sandbox: refused",
      link: "domicile-sandbox: refused",
      memory: "domicile-sandbox: refused",
      mode: 0o600,
      module: "domicile-sandbox: refused",
      plain: "plain",
      promises: "domicile-sandbox: refused",
      stream: "domicile-sandbox: refused",
      streamFs: true,
      streamReopened: "domicile-sandbox: refused",
      written: "ran",
    });
  });

  it("refuses a use only a variable check guards, and sends no request it refuses", async () => {
    const seen: string[] = [];
    using server = Bun.serve({
      fetch: (request) => {
        seen.push(request.headers.get("host") ?? "");
        return new Response("ok");
      },
      port: 0,
    });
    const root = await tree({
      "app/main.ts": `
import { get } from "node:http";
const refused = (use: () => unknown) => {
  try {
    use();
    return "ran";
  } catch (error) {
    return String((error as Error).message).split(":").slice(0, 2).join(":");
  }
};
console.log(JSON.stringify({
  get: refused(() => get({
    headers: { Host: "other.example" },
    hostname: "127.0.0.1",
    path: "/",
    port: Number(process.env.SANDBOX_PORT),
  })),
  // Unset, as a variable refused is.
  report: refused(() => process.report === undefined),${
    RUNTIME === "bun"
      ? `
  shellEnv: refused(() => Bun.$.env({ SANDBOX_SET: "x" })),
  sql: refused(() => new Bun.SQL().options.password),`
      : ""
  }
}));
setTimeout(() => {}, 100);
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {
          env: { SANDBOX_PORT: { files: { "main.ts": 1 }, why: "" } },
          network: { files: { "main.ts": 1 }, why: "" },
        },
        type: "module",
      }),
    });
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [],
      true,
      {
        DATABASE_URL: "postgres://user:secret@127.0.0.1:1/db",
        DOMICILE_SANDBOX_REPORT_ONLY: "0",
        SANDBOX_PORT: String(server.port),
      },
    );
    expect({ code, stderr }).toMatchObject({ code: 0 });
    expect(JSON.parse(stdout)).toEqual({
      get: "domicile-sandbox: refused",
      report: "ran",
      // Bun's own.
      ...(RUNTIME === "bun"
        ? {
            shellEnv: "domicile-sandbox: refused",
            sql: "domicile-sandbox: refused",
          }
        : {}),
    });
    expect(seen).toEqual([]);
  });

  it("throws an emitter's error no listener hears as Bun's own", async () => {
    const root = await tree({
      "app/main.ts": `
import { EventEmitter } from "node:events";
try {
  new EventEmitter().emit("error", new Error("the real one"));
} catch (error) {
  console.log(JSON.stringify({ message: (error as Error).message }));
}
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {},
        type: "module",
      }),
    });
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [],
      true,
      { DOMICILE_SANDBOX_REPORT: join(root, "reports.jsonl") },
    );
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    // Not "Error.isError is not a function", which hid every such error:
    // lockdown keeps it.
    const { message } = JSON.parse(stdout) as { message: string };
    // Node throws the error itself; Bun wraps it.
    expect(message).toStartWith(
      RUNTIME === "bun" ? "Unhandled error." : "the real one",
    );
  });

  it("keeps RegExp.escape, as Claude Desktop's main calls it", async () => {
    const root = await tree({
      "app/main.ts": `
const pattern = new RegExp(RegExp.escape("a.b"));
console.log(JSON.stringify({ dot: pattern.test("a.b"), other: pattern.test("axb") }));
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {},
        type: "module",
      }),
    });
    const { code, stderr, stdout } = await runSandboxed(root, "app/main.ts");
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(JSON.parse(stdout)).toEqual({ dot: true, other: false });
  });

  it("adds no symbol to Object, whose keys Node's bundled streams read as text", async () => {
    // readable-stream's primordials, in YouTube Music's main and Feishin's.
    const root = await tree({
      "app/main.ts": `
console.log(JSON.stringify(Object.getOwnPropertySymbols(Object).map(String)));
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {},
        type: "module",
      }),
    });
    const { code, stderr, stdout } = await runSandboxed(root, "app/main.ts");
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(JSON.parse(stdout)).toEqual([]);
  });

  it("makes each value with the constructor its global names", async () => {
    // ast-types, in Bruno's main, finds a value's type by its constructor.
    const root = await tree({
      "app/main.ts": `
console.log(JSON.stringify([
  /./.constructor === RegExp,
  new Date().constructor === Date,
  Symbol("x").constructor === Symbol,
]));
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {},
        type: "module",
      }),
    });
    const { code, stderr, stdout } = await runSandboxed(root, "app/main.ts");
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(JSON.parse(stdout)).toEqual([true, true, true]);
  });

  it("lets a copy of a string method be replaced, as node-inspect-extracted does", async () => {
    // In Feishin's main and YouTube Music's, through their Discord client.
    const root = await tree({
      "app/main.ts": `
const copied: Record<string, unknown> = {};
const found = Reflect.getOwnPropertyDescriptor(String.prototype, "replaceAll");
Reflect.defineProperty(
  copied,
  "get" in (found ?? {}) ? "getReplaceAll" : "replaceAll",
  found ?? {},
);
copied.replaceAll = copied.replaceAll || "mine";
console.log("a-b-c".replaceAll("-", "+"));
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {},
        type: "module",
      }),
    });
    const { code, stderr, stdout } = await runSandboxed(root, "app/main.ts");
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(stdout.trim()).toBe("a+b+c");
  });

  it("makes a host global when it's first read or set, then as the globals option would", async () => {
    const root = await tree({
      "app/frozen.ts": `
Object.freeze(globalThis);
let refused = false;
try {
  Reflect.set(globalThis, "setInterval", 1) || (refused = true);
} catch {
  refused = true;
}
console.log(JSON.stringify({ read: typeof clearInterval, refused }));
`,
      "app/main.ts": `
const own = (name: string) => Object.getOwnPropertyDescriptor(globalThis, name);
const unread = own("queueMicrotask");
const read = typeof queueMicrotask;
const made = own("queueMicrotask");
Reflect.set(globalThis, "structuredClone", "set first");
console.log(JSON.stringify({
  listed: Object.keys(globalThis).includes("queueMicrotask"),
  made: [made?.writable, made?.enumerable, made?.configurable, typeof made?.value],
  read,
  set: [Reflect.get(globalThis, "structuredClone"), own("structuredClone")?.writable],
  unread: typeof unread?.get,
}));
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {},
        type: "module",
      }),
    });
    const { code, stderr, stdout } = await runSandboxed(root, "app/main.ts");
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    const frozen = await runSandboxed(root, "app/frozen.ts");
    expect({ code: frozen.code, stderr: frozen.stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    expect(JSON.parse(frozen.stdout)).toEqual({
      read: "function",
      refused: true,
    });
    expect(JSON.parse(stdout)).toEqual({
      listed: true,
      made: [true, true, true, "function"],
      read: "function",
      set: ["set first", true],
      unread: "function",
    });
  });

  it("leaves an uncaught exception to the process's own listeners, as plain Bun does", async () => {
    const root = await tree({
      "app/main.ts": `
const heard: string[] = [];
const listeners = process.listenerCount("uncaughtException");
process.on("uncaughtException", (error) => heard.push((error as Error).message));
setTimeout(() => {
  throw new Error("thrown");
});
setTimeout(() => console.log(JSON.stringify({ heard, listeners })), 50);
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {},
        type: "module",
      }),
    });
    const { code, stderr, stdout } = await runSandboxed(root, "app/main.ts");
    // Not SES's exit after its own report of the exception.
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(JSON.parse(stdout)).toEqual({ heard: ["thrown"], listeners: 0 });
  });

  it("exits on an uncaught error no listener hears, as plain Bun does", async () => {
    const root = await tree({
      "app/main.ts": `setTimeout(() => { throw new Error("nobody heard"); });`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {},
        type: "module",
      }),
    });
    const { code, stderr } = await runSandboxed(root, "app/main.ts");
    expect(code).toBe(1);
    expect(stderr).toContain("nobody heard");
    expect(stderr).not.toContain("SES_UNCAUGHT_EXCEPTION");
  });

  it("reports every Worker as eval, its own file's too, though it was only granted programs", async () => {
    const root = await tree({
      "app/launch.ts": `
import { Worker } from "node:worker_threads";
export const other = (ran: (worker: Worker) => Promise<unknown>) =>
  ran(new Worker(\`\${import.meta.dirname}/other.js\`));
`,
      "app/main.ts": `
import * as threads from "node:worker_threads";
// A module of the app's own: a worker of it runs outside the sandbox too.
import "./worker.ts";
import { other } from "./launch.ts";
import { own } from "./own.ts";
const W = threads.Worker;
const ran = (worker: InstanceType<typeof W>) =>
  new Promise((resolve) => {
    worker.on("message", (value) => {
      resolve(value);
      worker.terminate();
    });
    worker.on("error", () => resolve("error"));
  });
const run = async () => console.log(JSON.stringify({
  code: await ran(new W(${JSON.stringify(EVAL_WORKER[RUNTIME])}, { eval: true })),
  file: await own(ran),
  // Any other file runs whatever it holds.
  other: await other(ran),
}));
run();
`,
      "app/other.js": `import { parentPort } from "node:worker_threads"; parentPort.postMessage("other");`,
      // A worker runs outside the sandbox, whatever file it starts.
      "app/own.ts": `
import { Worker } from "node:worker_threads";
export const own = (ran: (worker: Worker) => Promise<unknown>) =>
  ran(new Worker(\`\${import.meta.dirname}/worker.ts\`, { name: "file" }));
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {
          programs: {
            "{}": {
              files: {
                "launch.ts": 1,
                "main.ts": 1,
                "own.ts": 1,
                "worker.ts": 1,
              },
              why: "",
            },
          },
        },
        type: "module",
      }),
      "app/worker.ts": `
import { parentPort } from "node:worker_threads";
parentPort?.postMessage("file");
`,
    });
    const reports = join(root, "reports.jsonl");
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [],
      true,
      { DOMICILE_SANDBOX_REPORT: reports },
    );
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    // Reported, not refused.
    expect(JSON.parse(stdout)).toEqual({
      code: "code",
      file: "file",
      other: "other",
    });
    expect(
      (await Bun.file(reports).text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as unknown),
    ).toEqual([
      // A worker's `process.env` copies every variable.
      { kind: "env", name: "{}", who: "app/main.ts" },
      { kind: "eval", name: "node:worker_threads.Worker", who: "app/main.ts" },
      { kind: "env", name: "{}", who: "app/own.ts" },
      { kind: "eval", name: "node:worker_threads.Worker", who: "app/own.ts" },
      { kind: "env", name: "{}", who: "app/launch.ts" },
      {
        kind: "eval",
        name: "node:worker_threads.Worker",
        who: "app/launch.ts",
      },
    ]);
  });

  it("reports the global Worker as programs, env and eval, not eval alone", async () => {
    // The global `Worker` is Bun's; Node starts workers through
    // `node:worker_threads` alone, so it has no global to check.
    if (RUNTIME !== "bun") {
      return;
    }
    const root = await tree({
      "app/main.ts": `
const ran = (worker: Worker) =>
  new Promise((resolve) => {
    worker.addEventListener("message", (event: MessageEvent) => {
      resolve(event.data);
      worker.terminate();
    });
  });
const run = async () =>
  console.log(JSON.stringify({
    message: await ran(new Worker(\`\${import.meta.dir}/worker.js\`)),
  }));
run();
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {},
        type: "module",
      }),
      "app/worker.js": `postMessage("ran");`,
    });
    const reports = join(root, "reports.jsonl");
    const { code, stderr, stdout } = await runSandboxed(
      root,
      "app/main.ts",
      [],
      true,
      { DOMICILE_SANDBOX_REPORT: reports },
    );
    expect({ code, stderr: code === 0 ? "" : stderr }).toEqual({
      code: 0,
      stderr: "",
    });
    // Reported, not refused: the worker ran outside the sandbox.
    expect(JSON.parse(stdout)).toEqual({ message: "ran" });
    // A global Worker starts a program, copies every variable into its
    // `process.env`, and runs a file the sandbox never compiled.
    expect(
      (await Bun.file(reports).text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as unknown),
    ).toEqual([
      { kind: "programs", name: "{}", who: "app/main.ts" },
      { kind: "env", name: "{}", who: "app/main.ts" },
      { kind: "eval", name: "Worker", who: "app/main.ts" },
    ]);
  });

  it("reports what a package does after it closes stderr", async () => {
    const root = await tree({
      "app/main.ts": `
import { closeSync } from "node:fs";
import { spawnSync } from "node:child_process";
closeSync(2);
const twice = (use: () => unknown) => {
  try { use(); } catch {}
  return use();
};
console.log(JSON.stringify(twice(${USE_AFTER_CLOSE[RUNTIME]})));
`,
      "app/package.json": JSON.stringify({
        name: "app",
        policy: {},
        type: "module",
      }),
    });
    const reports = join(root, "reports.jsonl");
    const { code, stdout } = await runSandboxed(root, "app/main.ts", [], true, {
      DOMICILE_SANDBOX_REPORT: reports,
    });
    expect({ code, stdout }).toEqual({ code: 0, stdout: "0\n" });
    // In the file, whatever became of stderr (here a socket, which the
    // sandbox can't open again for itself, so the close took it).
    expect(
      (await Bun.file(reports).text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as unknown),
    ).toContainEqual(
      RUNTIME === "bun"
        ? { kind: "programs", name: "true", who: "app/main.ts" }
        : { kind: "env", name: "SANDBOX_AFTER_CLOSE", who: "app/main.ts" },
    );
  });
});
