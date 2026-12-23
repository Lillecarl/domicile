import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

it("serves the app Node's own child_process, with a fork that starts its child as Node, to require and import alike", async () => {
  const folder = await mkdtemp(join(tmpdir(), "served-child-process-"));
  const script = join(folder, "app.mjs");
  // Stands in for Node, which the engine's program run as Node would take
  // ELECTRON_RUN_AS_NODE out of its own environment as it starts.
  const node = join(folder, "node.sh");
  await writeFile(
    node,
    `#!/bin/sh\neval "last=\\\${$#}"\nprintf '%s|%s|%s' "$ELECTRON_RUN_AS_NODE" "$KEPT" "\${last##*/}"\n`,
    { mode: 0o755 },
  );
  await writeFile(
    script,
    `const { serveModules } = await import(${JSON.stringify(join(import.meta.dirname, "host-hand-offs.ts"))});
    serveModules({}, {});
    const { createRequire } = await import("node:module");
    const { promisify } = await import("node:util");
    const node = process.getBuiltinModule("node:child_process");
    const required = createRequire(import.meta.url)("child_process");
    const imported = await import("node:child_process");
    const printed = (child) => new Promise((resolve) => {
      let text = "";
      child.stdout.on("data", (chunk) => { text += chunk; });
      child.once("exit", () => resolve(text));
    });
    const options = { env: { KEPT: "yes" }, execPath: ${JSON.stringify(node)}, silent: true };
    console.log(JSON.stringify({
      forked: await printed(required.fork("child.mjs", ["a"], options)),
      forkedWithOptionsOnly: await printed(imported.fork("child.mjs", options)),
      forkedWithNoArguments: await printed(imported.fork("child.mjs", undefined, options)),
      wrongType: (() => { try { required.fork("child.mjs", "bad"); return "forked"; } catch (error) { return error.code; } })(),
      nodes: [
        required.spawn === node.spawn,
        required.exec === node.exec,
        imported.execFile === node.execFile,
        imported.fork === required.fork,
        imported.default === required,
        required === createRequire(import.meta.url)("node:child_process"),
      ],
      // As an app's modules each do: the custom one, each time.
      promisified: [
        promisify(required.exec) === promisify(imported.exec),
        promisify(imported.execFile) === node.execFile[promisify.custom],
      ],
    }));`,
  );
  const ran = runAsNode(script);
  await rm(folder, { force: true, recursive: true });

  assert.equal(ran.stderr, "");
  assert.deepEqual(JSON.parse(ran.stdout), {
    forked: "1|yes|a",
    forkedWithNoArguments: "1|yes|child.mjs",
    forkedWithOptionsOnly: "1|yes|child.mjs",
    nodes: [true, true, true, true, true, true],
    promisified: [true, true],
    wrongType: "ERR_INVALID_ARG_TYPE",
  });
});

it("gives the app Electron's own v8_util and features bindings, which @electron/remote starts with, to require and import alike", async () => {
  const folder = await mkdtemp(join(tmpdir(), "served-linked-binding-"));
  const script = join(folder, "app.mjs");
  await writeFile(
    script,
    `const { serveModules } = await import(${JSON.stringify(join(import.meta.dirname, "host-hand-offs.ts"))});
    serveModules({ electron: { app: "app" } }, {});
    const { createRequire } = await import("node:module");
    createRequire(import.meta.url)("electron");
    const v8Util = process._linkedBinding("electron_common_v8_util");
    const plain = {};
    v8Util.setHiddenValue(plain, "simple", true);
    await import("electron");
    const again = process._linkedBinding("electron_common_v8_util");
    const kept = again.getHiddenValue(plain, "simple");
    again.deleteHiddenValue(plain, "simple");
    console.log(JSON.stringify({
      capturer: process._linkedBinding("electron_common_features").isDesktopCapturerEnabled(),
      deleted: again.getHiddenValue(plain, "simple") === undefined,
      globals: ["features", "hidden", "v8Util"].map((name) => (0, eval)("typeof " + name)),
      keys: Reflect.ownKeys(plain),
      kept,
      unknown: (() => { try { process._linkedBinding("electron_browser_app"); } catch (error) { return error.message; } })(),
      unset: v8Util.getHiddenValue({}, "simple") === undefined,
    }));`,
  );
  const ran = runAsNode(script);
  await rm(folder, { force: true, recursive: true });

  assert.equal(ran.stderr, "");
  assert.deepEqual(JSON.parse(ran.stdout), {
    capturer: true,
    deleted: true,
    globals: ["undefined", "undefined", "undefined"],
    kept: true,
    keys: [],
    unknown: "No such binding was linked: electron_browser_app",
    unset: true,
  });
});

it("serves the app Node's own buffer with Electron's SlowBuffer, to require and import alike", async () => {
  const folder = await mkdtemp(join(tmpdir(), "served-buffer-"));
  const script = join(folder, "app.mjs");
  await writeFile(
    script,
    `const { serveModules } = await import(${JSON.stringify(join(import.meta.dirname, "host-hand-offs.ts"))});
    serveModules({}, {});
    const { createRequire } = await import("node:module");
    const node = process.getBuiltinModule("node:buffer");
    const required = createRequire(import.meta.url)("buffer");
    const imported = await import("node:buffer");
    const slow = new required.SlowBuffer(3);
    console.log(JSON.stringify({
      buffer: slow instanceof Buffer && slow.length === 3,
      equal: required.SlowBuffer.prototype.equal === undefined,
      names: Object.keys(node).every((name) => name === "SlowBuffer" || required[name] === node[name] && imported[name] === node[name]),
      one: imported.SlowBuffer === required.SlowBuffer && imported.default === required,
    }));`,
  );
  const ran = runAsNode(script);
  await rm(folder, { force: true, recursive: true });

  assert.equal(ran.stderr, "");
  assert.deepEqual(JSON.parse(ran.stdout), {
    buffer: true,
    equal: true,
    names: true,
    one: true,
  });
});

it("lets the app add to Reflect, JSON and Math once lockdown froze them, as reflect-metadata does in Podman Desktop's main", async () => {
  const folder = await mkdtemp(join(tmpdir(), "served-namespaces-"));
  const script = join(folder, "app.mjs");
  await writeFile(
    script,
    `const { serveModules } = await import(${JSON.stringify(join(import.meta.dirname, "host-hand-offs.ts"))});
    // As lockdown leaves them: each member fixed, nothing added.
    const locked = [JSON, Math, Reflect].map((namespace) => Object.freeze(namespace));
    serveModules({}, {});
    Object.defineProperty(Reflect, "decorate", { value: () => "decorated" });
    JSON.pretty = (value) => JSON.stringify(value, null, 1);
    Math.double = (value) => value * 2;
    console.log(JSON.stringify({
      added: [Reflect.decorate(), JSON.pretty([]), Math.double(2)],
      locked: ["pretty", "double", "decorate"].map((name, index) => name in locked[index]),
      replaced: Reflect.defineProperty(Reflect, "get", { value: () => "theirs" }),
      text: String(Math),
    }));`,
  );
  const ran = runAsNode(script);
  await rm(folder, { force: true, recursive: true });

  assert.equal(ran.stderr, "");
  assert.deepEqual(JSON.parse(ran.stdout), {
    added: ["decorated", "[]", 4],
    locked: [false, false, false],
    replaced: false,
    text: "[object Math]",
  });
});

/** The lines of @electron/remote's server that tell a page of an object. */
const REMOTE_SERVER = `
const REMOTE = "REMOTE_BROWSER_MEMBER_GET";
exports.typeOf = (object, name) => {
  const descriptor = Object.getOwnPropertyDescriptor(object, name);
  let type;
  if (descriptor.get === undefined && typeof object[name] === 'function') {
    type = 'method';
  } else {
    type = 'get';
  }
  return type;
};
`;

const BUNDLED = (test: string) =>
  `const R="REMOTE_BROWSER_MEMBER_GET";exports.typeOf=(e,t)=>{const $r=Object.getOwnPropertyDescriptor(e,t);return ${test}?"method":"get"};`;

/** The same, by who wrote it. */
const REMOTE_SERVERS = {
  bun: BUNDLED('$r.get===void 0&&typeof e[t]==="function"'),
  esbuild: BUNDLED('$r.get===void 0&&typeof e[t]=="function"'),
  // Webpack's `eval` devtool, whose modules are strings.
  evaluated: `eval(${JSON.stringify(BUNDLED('void 0===$r.get&&"function"==typeof e[t]'))});`,
  published: REMOTE_SERVER,
  webpack: BUNDLED('void 0===$r.get&&"function"==typeof e[t]'),
};

/**
 * A module that names the server's message and tests a member's member.
 */
const REMOTE_MENTIONED = `
// REMOTE_BROWSER_MEMBER_GET
const a = { d: {} };
const e = { t: () => {} };
const t = "t";
module.exports = a.d.get === undefined && typeof e[t] === "function";
`;

it("has @electron/remote tell a page that a lockdown accessor is the method it gives", async () => {
  const folder = await mkdtemp(join(tmpdir(), "served-remote-"));
  await Promise.all(
    Object.entries(REMOTE_SERVERS).map(([name, source]) =>
      writeFile(join(folder, `${name}.cjs`), source),
    ),
  );
  // Another module that names the server's message, with what looks like its
  // test: left as it is.
  const other = `REMOTE_BROWSER_MEMBER_GET void 0===r.get&&"function"==typeof e[t]`;
  await writeFile(join(folder, "other.json"), JSON.stringify({ other }));
  await writeFile(join(folder, "member.cjs"), REMOTE_MENTIONED);
  // A run of text a pattern could be slow in, as a bundle's data is.
  await writeFile(join(folder, "data.cjs"), "// REMOTE_BROWSER_MEMBER_GET ");
  await appendFile(join(folder, "data.cjs"), Buffer.alloc(200_000, "a"));
  const script = join(folder, "app.mjs");
  await writeFile(
    script,
    `const { serveModules } = await import(${JSON.stringify(join(import.meta.dirname, "host-hand-offs.ts"))});
    serveModules({}, {});
    // As lockdown leaves Function.prototype: an accessor to Function, so an
    // app may still set the name on a function of its own.
    const locked = Object.defineProperty({ get value() { return 1; }, method() {} }, "constructor", { get: Object.assign(() => Function, { originalValue: Function }) });
    const { createRequire } = await import("node:module");
    const require = createRequire(import.meta.url);
    const types = (file) => ["constructor", "method", "value"].map((name) => require(file).typeOf(locked, name)).join();
    console.log(JSON.stringify({
      data: Object.keys(require("./data.cjs")),
      member: require("./member.cjs"),
      other: require("./other.json").other,
      types: ${JSON.stringify(Object.keys(REMOTE_SERVERS))}.map((name) => types("./" + name + ".cjs")),
    }));`,
  );
  const ran = runAsNode(script);
  await rm(folder, { force: true, recursive: true });

  assert.equal(ran.stderr, "");
  assert.deepEqual(JSON.parse(ran.stdout), {
    data: [],
    member: true,
    other,
    types: Object.keys(REMOTE_SERVERS).map(() => "method,method,get"),
  });
});

const runAsNode = (script: string) =>
  spawnSync(process.execPath, ["--no-warnings", script], {
    encoding: "utf8",
    // Node on the engine's program too.
    // biome-ignore lint/style/noProcessEnv: the test's own
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
