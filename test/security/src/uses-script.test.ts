import { describe, expect, it } from "bun:test";

import { scriptUses } from "./uses-script";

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

  it("throws on a file it can't parse, rather than read nothing", () => {
    expect(() => read("const = ;")).toThrow("a.ts doesn't parse");
  });
});
