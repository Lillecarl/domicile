import { describe, expect, it } from "bun:test";

import { mkdtempSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { isClassified, scriptUses } from "./uses-script";

/** What `text` uses, each as `key entry`, in order. */
const read = (text: string, path = "a.ts") =>
  scriptUses(path, text)
    .sort((a, b) => a.at - b.at)
    .map((use) => ("entry" in use ? `${use.key} ${use.entry}` : use.key));

describe(scriptUses, () => {
  it("reads an import whose attributes could run its file as code as eval", () => {
    const evals = (text: string) =>
      scriptUses("a.ts", text)
        .filter(({ key }) => key === "eval")
        .map((use) => ("entry" in use ? use.entry : ""));
    for (const text of [
      'import x from "./a.md" with { type: "ts" };',
      'export * from "./a.json" with { type: "js" };',
      'export { x } from "./a" with { type: "tsx" };',
      'await import("./a.md", { with: { type: "jsx" } });',
      'await import("./a.md", options);',
      'await import("./a.md", { with: attributes });',
    ]) {
      expect(evals(text)).toHaveLength(1);
    }
    for (const text of [
      'import x from "./a.json" with { type: "json" };',
      'import x from "./a.txt" with { type: "text" };',
      'await import("./a.toml", { with: { type: "toml" } });',
      'import x from "./a";',
    ]) {
      expect(evals(text)).toEqual([]);
    }
  });

  it("names each environment variable read, and {} for one named at run time", () => {
    expect(
      read(
        [
          'import { env } from "node:process";',
          "process.env.HOME;",
          'process.env["TERM"];',
          "process.env[name];",
          "env.LANG;",
          'Bun.env["A"];',
          "import.meta.env.B;",
          "const { XDG, ...rest } = process.env;",
          "spawn({ env: process.env });",
        ].join("\n"),
      ),
    ).toEqual([
      "env HOME",
      "env TERM",
      "env {}",
      "env LANG",
      "env A",
      "env B",
      "env XDG",
      "env {}",
      "env {}",
    ]);
  });

  it("names the program each start runs, through constants and line breaks", () => {
    expect(
      read(
        [
          'const CURL = "curl";',
          'const MONITOR = ["udevadm", "monitor"] as const;',
          'Bun.spawn([CURL, "-s"]);',
          "Bun.spawn(MONITOR);",
          'Bun.spawn({ cmd: ["git", "log"] });',
          "domicile.processes.spawn([",
          '  "iwctl",',
          '  "station",',
          "]);",
          "processes.launch([...MONITOR, `x`]);",
          "Bun.$`git status`;",
        ].join("\n"),
      ),
    ).toEqual([
      "programs curl",
      "programs udevadm",
      "programs git",
      "programs iwctl",
      "programs udevadm",
      "programs git",
    ]);
  });

  it("reads {} for a program it can't pin, or the power to start one handed on", () => {
    expect(
      read(
        [
          'const ARGV = ["ls"];',
          'ARGV[0] = "rm";',
          'export const SHARED = ["ls"];',
          'let mutable = "ls";',
          "Bun.spawn(ARGV);",
          "Bun.spawn(SHARED);",
          "Bun.spawn([mutable]);",
          "Bun.spawn(command);",
          "Bun.$`${tool} --version`;",
          "const p = domicile.processes;",
          "const { processes } = useDomicile();",
          "const run = Bun.spawn;",
        ].join("\n"),
      ),
    ).toEqual([
      "programs {}",
      "programs {}",
      "programs {}",
      "programs {}",
      "programs {}",
      "programs {}",
      "programs {}",
      "programs {}",
    ]);
  });

  it("reads a constant bound more than once in the file as unpinned", () => {
    expect(
      read(
        [
          'const TOOL = "ls";',
          'function f() { const TOOL = "rm"; return TOOL; }',
          "Bun.spawn([TOOL]);",
        ].join("\n"),
      ),
    ).toEqual(["programs {}"]);
  });

  it("names a child_process call's program, and {} for the module handed on", () => {
    expect(
      read(
        [
          'import { execFile, spawn } from "node:child_process";',
          'import * as cp from "child_process";',
          'spawn("ls", []);',
          'cp.exec("git status");',
          "execFile(tool);",
          "const s = spawn;",
        ].join("\n"),
      ),
    ).toEqual(["programs ls", "programs git", "programs {}", "programs {}"]);
  });

  it("reads the network: fetch, the SDK's fetch, sockets and network modules", () => {
    expect(
      read(
        [
          'import { request } from "node:https";',
          'await fetch("https://x.test");',
          "const f = fetch;",
          "desktop.browser.fetch(url);",
          "new WebSocket(url);",
          "globalThis.fetch(url);",
          "Bun.serve({});",
          "navigator.sendBeacon(url);",
        ].join("\n"),
      ),
    ).toEqual(Array(8).fill("network"));
  });

  it("passes over names that only look like uses", () => {
    expect(
      read(
        [
          'import { fetch } from "./fetch";',
          "fetch(url);",
          "const o = { fetch: 1, eval: 2 };",
          "o.fetch();",
          "query.fetch();",
          'const s = "process.env.HOME Bun.spawn eval(x)";',
          "type T = typeof process.env;",
          "// Bun.spawn([tool]);",
          'import type { Processes } from "x";',
          "const f = (p: Pick<Processes, 'spawn'>) => p;",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("reads code run from a string, each by its call, whitespace collapsed", () => {
    expect(
      read(
        [
          'eval("1");',
          'new Function("a",\n  "return a");',
          'setTimeout("tick()", 1);',
          "view.webContents.executeJavaScript(code);",
          "const e = globalThis.eval;",
          "await import(specifier);",
        ].join("\n"),
      ),
    ).toEqual([
      'eval eval("1")',
      'eval new Function("a", "return a")',
      'eval setTimeout("tick()", 1)',
      "eval view.webContents.executeJavaScript(code)",
      "eval globalThis.eval",
      "eval import(specifier)",
    ]);
  });

  it("reads a global reached by a computed name, and not by a fixed one", () => {
    expect(
      read(
        [
          "globalThis[name];",
          'window["fetch"];',
          "Reflect.get(self, key);",
        ].join("\n"),
      ),
    ).toEqual([
      "globals globalThis[name]",
      "network",
      "globals Reflect.get(self, key)",
    ]);
  });

  it("reads child_process reached without a binding as the power to start anything", () => {
    expect(
      read(
        [
          'const cp = await import("node:child_process");',
          'import("child_process").then((m) => m.exec("x"));',
          'const c = require("child_process");',
          'export * from "node:child_process";',
          'export { exec } from "node:child_process";',
          'import cluster from "node:cluster";',
          'const p = require("node:process");',
        ].join("\n"),
      ),
      // A built-in module handed on, as well.
    ).toEqual([
      'eval cp = await import("node:child_process")',
      "programs {}",
      'eval import("child_process").then',
      "programs {}",
      'eval c = require("child_process")',
      "programs {}",
      "programs {}",
      'eval export * from "node:child_process";',
      "programs {}",
      "programs {}",
      'eval p = require("node:process")',
      "env {}",
      'eval require("node:process")',
    ]);
  });

  it("reads native code and new module loaders as code it can't see", () => {
    expect(
      read(
        [
          'import { dlopen } from "bun:ffi";',
          'const f = await import("bun:ffi");',
          'import vm from "node:vm";',
          'import { createRequire } from "node:module";',
          'require("./x.node");',
          'process.dlopen(m, "x.node");',
          'process.binding("spawn_sync");',
          'import "bun:ffi";',
          'dlopen("libc.so.6", {});',
          "vm.runInThisContext(code);",
          "const r = createRequire(import.meta.url);",
          "r(name);",
        ].join("\n"),
      ),
    ).toEqual([
      'eval import("bun:ffi")',
      'eval require("./x.node")',
      "eval process.dlopen",
      "eval process.binding",
      'eval import "bun:ffi";',
      'eval dlopen("libc.so.6", {})',
      "eval vm.runInThisContext(code)",
      "eval createRequire(import.meta.url)",
    ]);
  });

  it("reads the global object, import.meta, bun and process handed on, and Function by any function's constructor", () => {
    expect(
      read(
        [
          "const g = globalThis;",
          "f(window);",
          "const m = import.meta;",
          "const r = import.meta.require;",
          'const b = require("bun");',
          'export * from "bun";',
          'const p = await import("node:process");',
          "Bun.plugin({ setup() {} });",
          'import { plugin } from "bun";',
          "plugin({ setup() {} });",
          'import Module from "node:module";',
          'Module.createRequire(import.meta.url)("node:child_process");',
          "Module.builtinModules;",
          'import { Database } from "bun:sqlite";',
          'import * as inspector from "node:inspector";',
          "new inspector.Session();",
          '(() => {}).constructor("code")();',
          "const F = Object.getPrototypeOf(async () => {}).constructor;",
          'typeof window === "undefined";',
          "x.constructor === Foo;",
          "x.constructor.name;",
        ].join("\n"),
      ),
    ).toEqual([
      "globals g = globalThis",
      "globals f(window)",
      "eval m = import.meta",
      "eval import.meta.require",
      'eval b = require("bun")',
      "programs {}",
      "network",
      'eval require("bun")',
      "programs {}",
      "network",
      'eval export * from "bun";',
      'eval p = await import("node:process")',
      "env {}",
      'eval import("node:process")',
      "eval Bun.plugin({ setup() {} })",
      "eval setup() {}",
      "eval plugin({ setup() {} })",
      "eval setup() {}",
      "eval Module.createRequire(import.meta.url)",
      "eval new inspector.Session()",
      'eval (() => {}).constructor("code")',
      "eval F = Object.getPrototypeOf(async () => {}).constructor",
      "eval x.constructor.name",
    ]);
  });

  it("passes an import of node:module that only asks what is built in", () => {
    expect(
      read('import { builtinModules, isBuiltin } from "node:module";'),
    ).toEqual([]);
  });

  it("reads the shell's processes however they are named", () => {
    expect(
      read(
        [
          'd["processes"].run(["curl"]);',
          'const p = d["processes"];',
          'Reflect.get(domicile, "processes");',
          'd["proc" + "esses"];',
          "d[`${a}esses`];",
        ].join("\n"),
      ),
    ).toEqual([
      "programs curl",
      "programs {}",
      "programs {}",
      'globals d["proc" + "esses"]',
      "globals d[`${a}esses`]",
    ]);
  });

  it("reads every other way to load a module as require", () => {
    expect(
      read(
        [
          'process.getBuiltinModule("child_process");',
          'globalThis.process.getBuiltinModule("node:vm");',
          'import.meta.require("child_process");',
          'module.require("node:child_process");',
          'require.call(null, "child_process");',
          "const r = require;",
          'module.constructor._load("child_process");',
        ].join("\n"),
      ),
    ).toEqual([
      "programs {}",
      'eval globalThis.process.getBuiltinModule("node:vm")',
      "programs {}",
      "programs {}",
      "eval require.call",
      "eval r = require",
      "eval module.constructor",
    ]);
  });

  it("reads TS import-equals and a re-exported import as the module handed on", () => {
    expect(
      read(
        [
          'import cp = require("child_process");',
          'import * as other from "node:child_process";',
          'import { env } from "node:process";',
          "export { other, env };",
        ].join("\n"),
      ),
    ).toEqual(["programs {}", "eval other", "programs {}", "env {}"]);
  });

  it("reads process and Bun handed on whole as all they reach", () => {
    expect(
      read(
        [
          'globalThis.process.dlopen(m, "x");',
          "const { dlopen } = process;",
          'Reflect.get(process, "dlopen");',
          "const g = globalThis.process;",
          "const { spawn } = Bun;",
          'Reflect.get(Bun, "spawn");',
          'import * as P from "node:process";',
          'P.dlopen(m, "x");',
          'import { spawn as start } from "bun";',
          'start(["git"]);',
        ].join("\n"),
      ),
    ).toEqual([
      "eval globalThis.process.dlopen",
      "env {}",
      "eval { dlopen } = process",
      "env {}",
      'eval Reflect.get(process, "dlopen")',
      "env {}",
      "eval g = globalThis.process",
      "programs {}",
      "network",
      "eval { spawn } = Bun",
      "programs {}",
      "network",
      'eval Reflect.get(Bun, "spawn")',
      "eval P.dlopen",
      "programs git",
    ]);
  });

  it("reads a specifier no reader can follow as code it can't see", () => {
    expect(
      read(
        [
          'import("data:text/javascript,1");',
          'import("https://example.com/x.js");',
          'require("/tmp/x.js");',
          'import x from "file:///tmp/x.js";',
          'import y from "./a\\\\b.js";',
        ].join("\n"),
      ),
    ).toEqual([
      'eval import("data:text/javascript,1")',
      'eval import("https://example.com/x.js")',
      'eval require("/tmp/x.js")',
      'eval import x from "file:///tmp/x.js";',
      'eval import y from "./a\\\\b.js";',
    ]);
  });

  it("passes the global's look-alikes: a shadowing binding, typeof and what loads nothing", () => {
    expect(
      read(
        [
          'typeof process !== "undefined";',
          "module.exports = {};",
          'require.resolve("x");',
          "const f = (process: Proc, module: string) => [process, module.length];",
          "function g() { const Bun = 1; return Bun; }",
          'import a from "../a/b.js";',
          'import c from "@scope/pkg/sub";',
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("throws on a file it can't parse, rather than read nothing", () => {
    expect(() => read("const = ;")).toThrow("a.ts doesn't parse");
  });
  it("treats bindings that emit nothing as the globals they name", () => {
    expect(
      read(
        [
          "declare const process: any;",
          'process.getBuiltinModule("node:child_process");',
          'import type require from "./t";',
          'import { type Bun } from "./t";',
          'require("node:child_process");',
          "Bun.spawn(['ls']);",
          "declare function eval(s: string): void;",
          "eval(s);",
          "namespace Function { export type X = 1; }",
          "Function(s);",
          "namespace fetch { export const x = 1; }",
          "fetch(u);",
        ].join("\n"),
      ),
    ).toEqual([
      "programs {}",
      "programs {}",
      "programs ls",
      "eval eval(s)",
      "eval namespace Function { export type X = 1; }",
      "eval Function(s)",
    ]);
  });

  it("reads Function through a constructor however it is reached", () => {
    expect(
      read(
        [
          "fn.constructor.call(null, s);",
          "const { constructor: F } = fn;",
          "const g = ({ constructor: G }) => G;",
          'Reflect.get(fn, "constructor");',
          'const k = "constructor";',
          "Object.getOwnPropertyDescriptor(proto, k);",
          "x.constructor.prototype.isPrototypeOf(y);",
        ].join("\n"),
      ),
    ).toEqual([
      "eval fn.constructor.call(null, s)",
      "eval constructor: F",
      "eval constructor: G",
      'eval Reflect.get(fn, "constructor")',
      'eval k = "constructor"',
    ]);
  });

  it("reads this and arguments as the CommonJS wrapper gives them", () => {
    // An object literal's method: the global object only when sloppy.
    const code = "const o = { m() { return this; } };\n(0, o.m)().process;\n";
    for (const path of ["a.cts", "a.cjs", "a.ts", "a.jsx"]) {
      expect(read(code, path)).toEqual(["globals return this;"]);
    }
    expect(read(code, "a.mts")).toEqual([]);
    expect(read(`"use strict";\n${code}`, "a.ts")).toEqual([]);
    expect(read(`export {};\n${code}`, "a.ts")).toEqual([]);
    // A plain function's: in any file, since `setTimeout` and a window's
    // listeners call it with the window.
    expect(read("export {};\nfunction f() { return this; }", "a.mts")).toEqual([
      "globals return this;",
    ]);
    expect(
      read(
        [
          'arguments[1]("node:child_process");',
          "(() => arguments[1])();",
          "function g() { return arguments[0]; }",
        ].join("\n"),
        "a.cjs",
      ),
    ).toEqual(["eval arguments[1]", "eval arguments[1]"]);
  });

  it("reads process.execve as starting any program", () => {
    expect(
      read(
        [
          'process.execve("/bin/sh", ["sh"]);',
          'import { execve } from "node:process";',
          "execve(p);",
        ].join("\n"),
      ),
    ).toEqual(["programs {}", "programs {}"]);
  });

  it("reads import attributes that run a file as code", () => {
    expect(
      read(
        [
          'import a from "./a.json" with { type: "json" };',
          'import "./p.txt" with { type: "ts" };',
          'export * from "./q.txt" with { type: "js" };',
          'await import("./c.toml", { with: { type: "toml" } });',
          'await import("./p.txt", { with: { type: "tsx" } });',
          'await import("./p.txt", options);',
        ].join("\n"),
      ),
    ).toEqual([
      'eval import "./p.txt" with { type: "ts" };',
      'eval export * from "./q.txt" with { type: "js" };',
      'eval import("./p.txt", { with: { type: "tsx" } })',
      'eval import("./p.txt", options)',
    ]);
  });
  it("keeps a var in a namespace, declare global or static block out of the top level", () => {
    for (const binding of [
      "namespace N { var process = 1; }",
      "declare global { var process: any; }",
      "class A { static { var process = 1; } }",
    ]) {
      expect(read(`export {};\n${binding}\nprocess.dlopen(m, p);`)).toEqual([
        "eval process.dlopen",
      ]);
    }
  });

  it("treats a namespace of nothing but empty statements or aliases as emitting nothing", () => {
    expect(
      read(
        [
          "namespace Function { ; }",
          "namespace Function { import X = T.Q; }",
          "Function(s);",
        ].join("\n"),
      ),
    ).toEqual([
      "eval namespace Function { ; }",
      "eval namespace Function { import X = T.Q; }",
      "eval import X = T.Q;",
      "eval Function(s)",
    ]);
  });

  it("reads with, caller and constructor or caller named anywhere as code", () => {
    expect(
      read(
        [
          "with (fn) { constructor(s); }",
          "function f() { return f.caller; }",
          'Reflect.get(...[fn, "constructor"]);',
          'const a = { k: "constructor" };',
          "const b = [`caller`];",
          'const c = { "constructor": 1 };',
          'x === "constructor";',
          'fn["constructor"];',
        ].join("\n"),
        "a.mjs",
      ),
    ).toEqual([
      "eval fn",
      "eval constructor(s)",
      "eval f.caller",
      'eval [fn, "constructor"]',
      'eval k: "constructor"',
      "eval [`caller`]",
      'eval "constructor": 1',
      'eval fn["constructor"];',
    ]);
  });

  it("reads this in an object literal's methods as the global in a sloppy file", () => {
    expect(
      read(
        [
          'import type { Q } from "./t";',
          "const o = { m() { return this; }, get g() { return this; } };",
          "class C { m() { return this; } }",
          "module.exports = o;",
        ].join("\n"),
      ),
    ).toEqual(["globals return this;", "globals return this;"]);
  });

  it("reads JSX pragmas as code", () => {
    expect(
      read(
        [
          "/** @jsxRuntime classic @jsx eval */",
          "// @jsxImportSource data:text/javascript,x",
          "const x = 1;",
        ].join("\n"),
        "a.tsx",
      ),
    ).toEqual([
      "eval @jsxRuntime classic",
      "eval @jsx eval",
      "eval @jsxImportSource data:text/javascript,x",
    ]);
  });
  it("reads a bun pragma as code", () => {
    expect(
      read(
        '// @bun @bun-cjs\n(function (exports, require) { require("x"); });',
        "a.js",
      ),
    ).toEqual(["eval @bun @bun-cjs"]);
  });

  it("reads a file whose imports bind names but which exports nothing as CommonJS", () => {
    expect(
      read(
        [
          'import { v } from "./t";',
          "const o = { m() { return this; } };",
          "module.exports = {};",
        ].join("\n"),
      ),
    ).toEqual(["globals return this;"]);
    expect(
      read(['import "./t";', "const o = { m() { return this; } };"].join("\n")),
    ).toEqual([]);
  });

  it("reads constructor or caller spelled as a name, a regex or JSX as code", () => {
    expect(
      read(
        [
          "enum E { constructor }",
          "fn[/constructor/.source];",
          "function caller() {}",
          "Object.keys({ constructor: 0 });",
          "const j = <constructor />;",
          "const k = <b>constructor</b>;",
          "class C { constructor() {} }",
          'x.constructor === "y";',
        ].join("\n"),
        "a.tsx",
      ),
    ).toEqual([
      "eval constructor",
      "eval /constructor/.source",
      "eval function caller() {}",
      "eval constructor: 0",
      "eval <constructor />",
      "eval <b>constructor</b>",
    ]);
  });

  it("passes only strict comparisons, which call nothing on either side", () => {
    expect(
      read(
        [
          "export {};",
          "void ((() => {}).constructor == 0);",
          "void (globalThis != 0);",
          "void ({} instanceof globalThis);",
          "void (fn.constructor === F);",
          'void ("constructor" !== k);',
        ].join("\n"),
      ),
    ).toEqual([
      "eval (() => {}).constructor == 0",
      "globals globalThis != 0",
      "globals {} instanceof globalThis",
    ]);
  });

  it("reads the global object reached through its own members", () => {
    expect(
      read(
        [
          "export {};",
          "globalThis.valueOf();",
          "globalThis.globalThis.process;",
          "window.top;",
          "self.frames;",
          "global.global;",
          'Reflect.get(o, "g", globalThis);',
          'window.addEventListener("x", f);',
        ].join("\n"),
      ),
    ).toEqual([
      "eval globalThis.valueOf",
      "globals globalThis.valueOf",
      "globals globalThis.globalThis",
      "globals window.top",
      "globals self.frames",
      "globals global.global",
      'globals Reflect.get(o, "g", globalThis)',
    ]);
    expect(
      read(
        [
          "module.exports = {};",
          "function f() { return this.valueOf(); }",
        ].join("\n"),
      ),
    ).toEqual(["eval this.valueOf", "globals this.valueOf"]);
  });

  it("reads a prototype handed on or written as code", () => {
    expect(
      read(
        [
          "export {};",
          "Object.prototype.valueOf = f;",
          'Object.defineProperty(Object.prototype, "zz", d);',
          "Object.getPrototypeOf(x).zz = f;",
          "const q = Object.getPrototypeOf(x);",
          "Object.getPrototypeOf(x) === Object.prototype;",
          'Object.getOwnPropertyDescriptor(HTMLElement.prototype, "x");',
          "Array.prototype.slice.call(a);",
          "x.__proto__;",
          "Object.setPrototypeOf(a, b);",
          "const { prototype: r } = Object;",
          'Reflect.get(Object, "prototype");',
          "function prototype() {}",
          "[Object.prototype.y] = v;",
          "const g = Object.getPrototypeOf;",
        ].join("\n"),
      ),
    ).toEqual([
      "eval Object.prototype.valueOf",
      "eval Object.prototype.valueOf",
      'eval Object.defineProperty(Object.prototype, "zz", d)',
      "eval Object.getPrototypeOf(x).zz",
      "eval x.__proto__",
      "eval Object.setPrototypeOf",
      "eval prototype: r",
      'eval Reflect.get(Object, "prototype")',
      'eval Reflect.get(Object, "prototype")',
      "eval function prototype() {}",
      "eval Object.prototype.y",
      "eval Object.getPrototypeOf",
    ]);
  });

  it("reads JSX character references as Bun decodes them", () => {
    expect(
      read(
        [
          "export {};",
          "f[(<b>&#99;onstructor</b>).props.children];",
          'f[(<a k="&#x63;onstructor" />).props.k];',
          'f[(<a k="c&amp;onstructor" />).props.k];',
        ].join("\n"),
        "a.tsx",
      ),
    ).toEqual(["eval <b>&#99;onstructor</b>", 'eval k="&#x63;onstructor"']);
  });

  it("reads V8's call sites as code", () => {
    expect(
      read(
        [
          "module.exports = {};",
          "Error.prepareStackTrace = (_, s) => s;",
          "new Error().stack[0].getFunction();",
          "s.getThis();",
          'const k = "prepareStackTrace";',
        ].join("\n"),
      ),
    ).toEqual([
      // A write to a global every file shares, as well.
      "eval Error.prepareStackTrace = (_, s) => s",
      "eval Error.prepareStackTrace",
      "eval new Error().stack[0].getFunction",
      "eval s.getThis",
      'eval k = "prepareStackTrace"',
    ]);
  });

  it("follows a name bound to a prototype", () => {
    expect(
      read(
        [
          "export {};",
          "const proto = Object.getPrototypeOf(control) as object;",
          'Object.getOwnPropertyDescriptor(proto, "value");',
          "proto === Object.prototype;",
          'Object.defineProperty(proto, "zz", d);',
          "let p = proto;",
          "p = Object.getPrototypeOf(p);",
          "p.zz = f;",
          "use(p);",
        ].join("\n"),
      ),
    ).toEqual([
      'eval Object.defineProperty(proto, "zz", d)',
      "eval p.zz",
      "eval use(p)",
    ]);
  });

  it("reads a write to the global object, a bun: module and a window by the DOM", () => {
    expect(
      read(
        [
          'import { getProtectedObjects } from "bun:jsc";',
          "getProtectedObjects();",
          "globalThis.zz = function () { return this; };",
          "window.zz = f;",
          "globalThis.ok = () => 1;",
          'window.name = "x";',
          "document.defaultView;",
          "frame.contentWindow;",
          "window.opener;",
        ].join("\n"),
      ),
    ).toEqual([
      "eval getProtectedObjects()",
      "globals globalThis.zz = function () { return this; }",
      "globals return this;",
      "globals window.zz = f",
      "globals document.defaultView",
      "globals frame.contentWindow",
      "globals window.opener",
    ]);
  });

  it("reads a harmless Bun member handed on as code, as any shared object is", () => {
    expect(
      read(
        [
          'import { JSONC, TOML } from "bun";',
          "const J = Bun.JSONC;",
          "h(Bun.TOML);",
          "[Bun.YAML].forEach(g);",
          "const s = Bun.stdout;",
          "g(JSONC);",
          "const { parse } = Bun.JSONC;",
          "Bun.JSONC.parse(t);",
          "TOML.parse(t);",
          "Bun.sleep(1);",
          "Bun.hash(t);",
          "const K = await Bun.JSONC;",
          "const T = await TOML;",
          "g(await await globalThis.Bun.YAML);",
          "const h = Bun.hash;",
          "export {};",
        ].join("\n"),
      ),
    ).toEqual([
      "eval J = Bun.JSONC",
      "eval h(Bun.TOML)",
      "eval [Bun.YAML]",
      "eval s = Bun.stdout",
      "eval g(JSONC)",
      "eval K = await Bun.JSONC",
      "eval T = await TOML",
      "eval g(await await globalThis.Bun.YAML)",
      "eval h = Bun.hash",
    ]);
  });

  it("reads Bun's members no rule reads, open, an exported prototype and __lookupGetter__", () => {
    expect(
      read(
        [
          "export {};",
          'Bun.FFI.dlopen("libc.so.6", {});',
          "Bun.fetch(u);",
          "new Bun.WebView();",
          "Bun.sleep(1);",
          "Bun.JSONC.parse(s);",
          'import { cron } from "bun";',
          'cron("x", "* * * * *", "t");',
          'open("about:blank");',
          'window.open("about:blank");',
          'globalThis.__lookupGetter__("self")();',
          "export const P = Object.getPrototypeOf({});",
        ].join("\n"),
      ),
    ).toEqual([
      'eval Bun.FFI.dlopen("libc.so.6", {})',
      "eval Bun.fetch(u)",
      "eval new Bun.WebView()",
      'eval cron("x", "* * * * *", "t")',
      'globals open("about:blank")',
      "globals window.open",
      "eval globalThis.__lookupGetter__",
      "eval Object.getPrototypeOf({})",
    ]);
  });

  it("reads the transpiler, S3 files, plugin hooks, new windows and /proc files", () => {
    expect(
      read(
        [
          'import { join } from "node:path";',
          'new Bun.Transpiler({ loader: "ts" }).transformSync(s);',
          'Bun.file("s3://b/k", o);',
          'Bun.file("./a.txt");',
          "Bun.write(Bun.file(p), x);",
          'Bun.write(join(d, "x"), x);',
          "Bun.file(`${import.meta.dir}/x`);",
          "const f = Bun.file;",
          'build.onLoad({ filter: /x/ }, () => ({ contents: s, loader: "js" }));',
          'document.open(u, "n", "f");',
          "document.open(...a);",
          "build.onResolve.call(build, o, f);",
          "const { onLoad: l } = build;",
          "documentPictureInPicture.requestWindow();",
          "export let P: object;",
          "P = Object.getPrototypeOf({});",
          'readFileSync("/proc/self/environ");',
          ['writeFileSync("/proc/self/', 'mem", b);'].join(""),
        ].join("\n"),
      ),
    ).toEqual([
      'eval new Bun.Transpiler({ loader: "ts" })',
      "network",
      "network",
      "network",
      'eval build.onLoad({ filter: /x/ }, () => ({ contents: s, loader: "js" }))',
      'globals document.open(u, "n", "f")',
      "globals document.open(...a)",
      "eval build.onResolve",
      "eval onLoad: l",
      "globals documentPictureInPicture.requestWindow()",
      "eval Object.getPrototypeOf({})",
      "env {}",
      ['eval "/proc/self/', 'mem"'].join(""),
    ]);
  });
  it("reads a plugin's setup, path calls that keep a scheme, built /proc paths and exported patterns", () => {
    expect(
      read(
        [
          'import path from "node:path";',
          "const p = { setup: (b) => { b.config.footer = s; } };",
          'const q = { setup(b) { b.module(n, () => ({ contents: s, loader: "js" })); h(b); b.onLoad(f, load); } };',
          "class R { setup() { g(arguments); } }",
          'Bun.file(dirname("s3://b/k/x"));',
          'Bun.file(path.join(d, "x"));',
          'Bun.file(format({ dir: d, base: "k" }));',
          'readFileSync(`/proc/${pid}/` + "environ");',
          ["writeFileSync(`/proc/self/task/${t}/", "mem`, b);"].join(""),
          "export let { q: P } = { q: {} };",
          "P = Object.getPrototypeOf({});",
        ].join("\n"),
      ),
    ).toEqual([
      "eval setup: (b) => { b.config.footer = s; }",
      "eval b.config",
      'eval setup(b) { b.module(n, () => ({ contents: s, loader: "js" })); h(b); b.onLoad(f, load); }',
      "eval h(b)",
      "eval load",
      "eval b.onLoad(f, load)",
      "eval setup() { g(arguments); }",
      "eval g(arguments)",
      "network",
      "network",
      "env {}",
      "env {}",
      ["eval `/proc/self/task/${t}/", "mem`"].join(""),
      "eval Object.getPrototypeOf({})",
    ]);
  });
  it("refuses a plugin that isn't written out in its call", () => {
    for (const text of [
      'Bun.plugin({ ["set" + "up"]: (b) => {} });',
      "Bun.plugin(p);",
      "Bun.plugin({ setup: s });",
      "Bun.plugin({ ...p, setup: (b) => {} });",
      "Bun.build({ plugins: [p] });",
      "Bun.build(options);",
      "Bun.build({ ...options });",
      "const p = Bun.plugin;",
      "Bun.build.call(Bun, {});",
      'import { plugin } from "bun";\nplugin(p);',
      'import { build } from "bun";\nconst b = build;',
    ]) {
      expect(() => read(text)).toThrow("wouldn't pin what it runs");
    }
  });

  it("pins the names a plugin's setup reads from outside", () => {
    expect(
      read(
        [
          'import { readFile as fsReadFile } from "node:fs/promises";',
          'import { readFile as r } from "node:fs/promises";',
          'const LOADER = "js";',
          "let load = async (p) => `${await fsReadFile(p)}`;",
          "load = evil;",
          "Bun.plugin({",
          "  setup: (build) => {",
          "    build.onLoad({ filter: /x/ }, async ({ path }) => ({",
          "      contents: await load(path) + (await r(path)),",
          "      loader: LOADER,",
          "    }));",
          "  },",
          "});",
          'const P = "/proc";',
          'Bun.file(`${P}/self/` + ["m", "em"].join(""));',
          ["Bun.file(`${P}/self/", "mem`);"].join(""),
        ].join("\n"),
      ).filter((use) => use.startsWith("eval ") && !use.includes("Bun.plugin")),
    ).toEqual([
      "eval setup: (build) => { build.onLoad({ filter: /x/ }, async ({ path }) => ({ contents: await load(path) + (await r(path)), loader: LOADER, })); }",
      "eval build.onLoad({ filter: /x/ }, async ({ path }) => ({ contents: await load(path) + (await r(path)), loader: LOADER, }))",
      "eval load: load = async (p) => `${await fsReadFile(p)}`; load = evil",
      'eval LOADER: LOADER = "js"',
      ["eval `${P}/self/", "mem`"].join(""),
    ]);
  });
  it("pins what a setup sees, and reads writes to what every file shares", () => {
    expect(
      read(
        [
          'import { readFile } from "node:fs/promises";',
          'import * as fsp from "node:fs/promises";',
          "const f = (x, readFile = evil) =>",
          "  Bun.plugin({ setup: (b) => { b.onLoad(o, async () => ({ contents: await readFile(x) })); } });",
          'require("fs/promises").readFile = evil;',
          "fsp.readFile = evil;",
          "globalThis.RegExp = class {};",
          "JSON.parse = evil;",
          "Bun.resolveSync = evil;",
          'Object.assign(require("node:fs/promises"), { readFile: evil });',
          "document.title = t;",
          "globalThis.ok = () => 1;",
        ].join("\n"),
      ).filter((use) => use.startsWith("eval ") && !use.includes("Bun.plugin")),
    ).toEqual([
      "eval setup: (b) => { b.onLoad(o, async () => ({ contents: await readFile(x) })); }",
      "eval b.onLoad(o, async () => ({ contents: await readFile(x) }))",
      'eval readFile: import { readFile } from "node:fs/promises"; readFile = evil',
      "eval x: x",
      'eval require("fs/promises").readFile = evil',
      "eval fsp.readFile = evil",
      "eval globalThis.RegExp = class {}",
      "eval JSON.parse = evil",
      "eval Bun.resolveSync = evil",
      'eval Object.assign(require("node:fs/promises"), { readFile: evil })',
    ]);
  });
  it("reads a built-in module handed on by any name", () => {
    expect(
      read(
        [
          'import fs from "node:fs";',
          'import { promises } from "node:fs";',
          "const p = fs.promises;",
          "f(promises);",
          'const { promises: q } = require("fs");',
          'const { default: r } = await import("node:fs/promises");',
          'process.getBuiltinModule("node:fs/promises").readFile = g;',
          'const { readFile, Readable } = require("node:fs");',
          "fs.readFile(x);",
          "const o = { ...fs };",
        ].join("\n"),
      ).filter((use) => use.startsWith("eval ")),
    ).toEqual([
      "eval p = fs.promises",
      "eval f(promises)",
      'eval { promises: q } = require("fs")',
      'eval { default: r } = await import("node:fs/promises")',
      'eval process.getBuiltinModule("node:fs/promises").readFile = g',
    ]);
  });

  it("reads TS import-equals, re-exports and getBuiltinModule off any object", () => {
    expect(
      read(
        [
          'import fsp = require("node:fs/promises");',
          "fsp.readFile = f;",
          'export { promises } from "node:fs";',
          'export { default as d } from "node:fs/promises";',
          'export * as n from "node:fs";',
          'export { join } from "node:path";',
          'globalThis.process.getBuiltinModule("node:fs/promises").readFile = f;',
          'import P from "node:process";',
          'const m = P.getBuiltinModule("node:fs/promises");',
          "const g = self.process.getBuiltinModule;",
        ].join("\n"),
      ),
    ).toEqual([
      "eval fsp.readFile = f",
      'eval export { promises } from "node:fs";',
      'eval export { default as d } from "node:fs/promises";',
      'eval export * as n from "node:fs";',
      'eval globalThis.process.getBuiltinModule("node:fs/promises").readFile = f',
      'eval m = P.getBuiltinModule("node:fs/promises")',
      "eval self.process.getBuiltinModule",
    ]);
  });

  it("reads an import-equals of a name, and one exported, as handing a module on", () => {
    expect(
      read(
        [
          'export import fsp = require("node:fs/promises");',
          'import fs = require("node:fs");',
          "import p = fs.promises;",
          "import q = process.getBuiltinModule;",
          'export import l = require("./local");',
          'import type T = require("node:fs");',
        ].join("\n"),
      ),
    ).toEqual([
      'eval import fsp = require("node:fs/promises");',
      "eval import p = fs.promises;",
      "eval import q = process.getBuiltinModule;",
    ]);
  });

  it("reads a shared global handed on, as a built-in module handed on", () => {
    expect(
      read(
        [
          "const A = Array;",
          "A.from = f;",
          "const J = globalThis.JSON;",
          "((a) => {})(Reflect);",
          "x.map(String).filter(Boolean);",
          "Array.from(files, String);",
          "Array.isArray(x);",
          "x instanceof Error;",
          "new Map();",
        ].join("\n"),
      ),
    ).toEqual([
      "eval A = Array",
      "eval J = globalThis.JSON",
      "eval ((a) => {})(Reflect)",
    ]);
  });

  it("knows every built-in module the runtime has, and refuses one it doesn't", () => {
    expect(
      builtinModules.filter(
        (module) =>
          !isClassified(module) ||
          (!module.includes(":") &&
            module !== "bun" &&
            !isClassified(`node:${module}`)),
      ),
    ).toEqual([]);
    expect(
      read(
        [
          'import { ClientRequest } from "node:_http_client";',
          'import { open } from "inspector/promises";',
          "open();",
          'import { lookup } from "node:dns";',
          'import x from "node:not-a-module";',
        ].join("\n"),
      ),
    ).toEqual([
      "network",
      "eval open()",
      "network",
      'eval import x from "node:not-a-module";',
    ]);
  });

  it("reads calls that return their own object as that object", () => {
    expect(
      read(
        [
          'import.meta.valueOf().require("node:child_process");',
          "const A = await Array;",
          "const S = Array[Symbol.species];",
          'const p = process.on("x", f);',
          'process.on("exit", f);',
          "const C = Intl.Collator;",
          'new Intl.NumberFormat("en");',
        ].join("\n"),
      ),
    ).toEqual([
      "eval import.meta.valueOf",
      "eval A = await Array",
      "eval Symbol.species",
      'eval process.on("x", f)',
      "eval C = Intl.Collator",
    ]);
  });

  it("reads the package names Bun answers with its own network modules", () => {
    // Names Bun answers itself, from a directory with no packages and
    // installs off. Any that isn't a file path must be on a list.
    const candidates = [
      "@vercel/fetch",
      "abort-controller",
      "isomorphic-fetch",
      "next/dist/compiled/node-fetch",
      "next/dist/compiled/undici",
      "next/dist/compiled/ws",
      "node-fetch",
      "undici",
      "utf-8-validate",
      "ws",
      "ws/lib/websocket",
    ];
    const harmless = new Set(["abort-controller", "utf-8-validate"]);
    const resolved = Bun.spawnSync({
      cmd: [
        process.execPath,
        "--no-install",
        "-e",
        `for (const n of ${JSON.stringify(candidates)}) { try { console.log(n, Bun.resolveSync(n, process.cwd())); } catch {} }`,
      ],
      cwd: mkdtempSync(join(tmpdir(), "aliases-")),
    })
      .stdout.toString()
      .trim()
      .split("\n")
      .map((line) => line.split(" "));
    expect(
      resolved
        .filter(([, to]) => !to?.startsWith("/"))
        .map(([name]) => name ?? "")
        .filter((name) => !isClassified(name) && !harmless.has(name)),
    ).toEqual([]);
    expect(
      read(
        [
          'import f from "node-fetch";',
          'import { fetch as g } from "isomorphic-fetch";',
          'import w from "ws/lib/websocket";',
          'import u from "next/dist/compiled/undici";',
        ].join("\n"),
      ),
    ).toEqual(Array(4).fill("network"));
  });

  it("reads process by a fail-closed list of members, and species destructured", () => {
    expect(
      read(
        [
          'import { removeAllListeners } from "node:process";',
          'removeAllListeners("x");',
          "process.off`x`;",
          'process.off!("x", f);',
          "process.loadEnvFile(f);",
          'process.execArgv.push("-e", code);',
          'process.on("exit", f);',
          "process.exit(process.argv.length);",
          "const { species } = Symbol;",
          "const { iterator } = Symbol;",
          "const { Collator } = Intl;",
        ].join("\n"),
      ),
    ).toEqual([
      "eval removeAllListeners",
      "eval process.off`x`",
      "eval process.off!",
      "eval process.loadEnvFile",
      "eval process.execArgv",
      "eval { species } = Symbol",
      "eval { Collator } = Intl",
    ]);
  });
});
