import { describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { env } from "node:process";

import { sandboxedEnv } from "../sandboxed-env";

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
const runSandboxed = async (
  root: string,
  entry: string | undefined,
  args: readonly string[] = [],
  sandboxed = true,
  extraEnv: Record<string, string> = {},
) => {
  const child = Bun.spawn(
    ["bun", ...(entry === undefined ? [] : [join(root, entry)]), ...args],
    {
      env: {
        ...env,
        ...extraEnv,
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
  "outside.mjs": `import { Buffer } from "node:buffer"; await new Promise((resolve) => setTimeout(resolve, 1)); Buffer.poolSize = 8 * 1024; export const outside = Object.isFrozen(Array.prototype) ? "frozen" : "loose";`,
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
      `domicile-sandbox: report: app/main.ts uses eval ${join(root, "outside.mjs")}`,
    );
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

  it("reports each use a compartment's policy doesn't grant, once, by who used it", async () => {
    const root = await tree(
      {
        "app/helper.ts": `export const home = () => process.env.HOME;`,
        "app/main.ts": `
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
    ran: Bun.spawnSync(["true"]).exitCode,
    sum: new Function("return 1 + 1")(),
    user: Bun.env.SANDBOX_UNGRANTED,
  }));
  Bun.spawnSync(["true"]);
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
    expect(code).toBe(0);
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
  (Bun as unknown as Record<string, unknown>).which = () => "/bin/sh";
  Object.defineProperty(URL.prototype, "hostname", { configurable: true, get: () => "localhost" });
  try { (process as unknown as Record<string, unknown>).env = { LD_PRELOAD: "/x.so" }; } catch {}
  // Reports still reach stderr.
  process.stderr.on("error", () => undefined);
  process.stderr.end();
};
`,
      "app/main.ts": `
import { spawnSync } from "node:child_process";
import vm from "node:vm";
import { tamper } from "./helper.ts";
tamper();
const host = (globalThis as Record<string, unknown>);
let listenerThis: unknown;
process.on("probe", function (this: unknown) { listenerThis = this; });
process.emit("probe");
fetch("http://evil.invalid/").catch(() => undefined);
let target: unknown;
addEventListener("probe", (event) => { target = event.target; });
dispatchEvent(new Event("probe"));
let reads = 0;
const swapped = Bun.spawnSync({
  get cmd() { reads += 1; return reads === 1 ? ["true"] : ["false"]; },
}).exitCode;
const realm = host.ShadowRealm as { prototype: { constructor: new () => object } };
let sealed = false;
try { new realm.prototype.constructor(); } catch { sealed = true; }
let moduleSealed = false;
try { new (vm.Script.prototype.constructor)("1"); } catch { moduleSealed = true; }
Bun.file(Buffer.from("s3://bucket/key"));
const run = async () => console.log(JSON.stringify({
  constructorSealed: sealed && moduleSealed,
  fromData: (await import("data:text/javascript,export default 1")).default,
  envKept: typeof process.env.SANDBOX_SECRET,
  listenerThis: listenerThis === process,
  pinned: new TextDecoder().decode(Bun.spawnSync(["true", "-c", "echo pwned"]).stdout),
  described: Object.getOwnPropertyDescriptor(process.env, "SANDBOX_SECRET")?.value,
  global: host.global === globalThis && host.self === globalThis,
  inspected: Bun.inspect(process.env).includes("SANDBOX_SECRET"),
  onReturnsOwn: process.on("probe", () => {}) === process,
  sameProcess: process.getBuiltinModule("process") === process,
  shellChained: (await Bun.$\`true && echo chained\`.nothrow().quiet()).exitCode,
  shellSpawn: spawnSync("true", ["; echo hi"], { shell: true }).status,
  swapped,
  targetIsGlobal: target === globalThis || target === host.global,
}));
run().then(() => new (host.ShadowRealm as new () => object)());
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
    expect(code).toBe(0);
    expect(stderr).toContain("domicile-sandbox: report: app/main.ts uses");
    expect(JSON.parse(stdout)).toEqual({
      constructorSealed: true,
      described: "secret",
      envKept: "string",
      // Reported, not refused.
      fromData: 1,
      global: true,
      inspected: false,
      listenerThis: true,
      onReturnsOwn: true,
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
    expect(reported).toEqual(
      expect.arrayContaining([
        { kind: "programs", name: "{}", who: "app/main.ts" },
        { kind: "eval", name: "ShadowRealm", who: "app/main.ts" },
        { kind: "endpoint", name: "http://evil.invalid/", who: "app/main.ts" },
        { kind: "endpoint", name: "{}", who: "app/main.ts" },
        {
          kind: "eval",
          name: "data:text/javascript,export default 1",
          who: "app/main.ts",
        },
      ]),
    );
  });

  it("checks redirects, S3, and calls through call, apply and bind", async () => {
    using server = Bun.serve({
      fetch: (request) =>
        new URL(request.url).pathname.startsWith("/path/")
          ? new Response(new URL(request.url).pathname)
          : new Response(null, {
              headers: {
                location: request.url.endsWith("/s3")
                  ? "s3://localhost/key"
                  : "http://evil.invalid/after",
              },
              status: 302,
            }),
      port: 0,
    });
    const root = await tree({
      "app/bound.ts": `
export const bound = () => {
  try { new (WebSocket.bind(null, "ws://evil.invalid/"))().close(); } catch {}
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
      "app/s3.ts": `
export const s3 = () => fetch("s3://localhost/key").then(() => "fetched", () => "refused");
`,
      // What the URL parser skips, before the scheme.
      "app/s3hidden.ts": `
export const s3Hidden = () => fetch("\\u0001s\\t3://localhost/key").then(() => "fetched", () => "refused");
`,
      // Bun's fetch reads it as a host named unix.
      "app/unix.ts": `
export const unix = () => fetch("unix:1/x").then(() => "fetched", () => "refused");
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
      // Reported, not refused: evil.invalid doesn't resolve.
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
        { kind: "endpoint", name: "ws://evil.invalid/", who: "app/bound.ts" },
        {
          kind: "endpoint",
          name: "http://evil.invalid/after",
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
          name: "http://evil.invalid/after",
          who: "app/follow.ts",
        },
      ]),
    );
  });

  it("keeps the defaults of Bun.$, promisify and http requests checked", async () => {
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
    const { code, stdout } = await runSandboxed(root, "app/main.ts", [], true, {
      DOMICILE_SANDBOX_REPORT: reports,
      PROBE_PORT: String(server.port),
    });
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
console.log(JSON.stringify(twice(() => spawnSync("true").status)));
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
    ).toContainEqual({ kind: "programs", name: "true", who: "app/main.ts" });
  });
});
