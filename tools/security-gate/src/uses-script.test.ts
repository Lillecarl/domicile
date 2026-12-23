import { describe, expect, it } from "bun:test";

import { mkdtempSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { uncountedPackagesOf } from "./package-of";
import { isCodeList } from "./use";
import { isClassified, scriptUses } from "./uses-script";

/** What `text` uses, each as `key entry`, in order. */
/** Each use in `text`, read as a module unless `as` says otherwise. */
const read = (
  text: string,
  path = "a.ts",
  as: "module" | "script" = "module",
) =>
  scriptUses(path, as === "module" ? `${text}\nexport {};` : text)
    .sort((a, b) => a.at - b.at)
    .map((use) => ("entry" in use ? `${use.key} ${use.entry}` : use.key));
/**
 * Each use in `text` as written: with no module syntax, a page may load it
 * as a classic script, and Bun runs it as CommonJS.
 */
const readScript = (text: string, path = "a.ts") => read(text, path, "script");

describe(scriptUses, () => {
  it("counts a request to start a program where it is made", () => {
    const source =
      "@domicile-desktop/manganese-window-management/keyboard/commands";
    expect(
      read(
        [
          `import { exec as go } from "${source}";`,
          `export { exec as run } from "${source}";`,
          'import * as all from "./commands"; all.exec("curl");',
          'import { exec } from "./commands"; exec("btop", x); exec(...y);',
          'import { runCommandSync } from "./desktop";',
          'runCommandSync(["wl-copy"]); runCommandSync(command);',
          "const { Exec } = KeyAction;",
          'host.spawn(["curl"]);',
          'x.processes.run(["domicile", "inhibit-idle", "curl"]);',
          'KeyAction.Exec(["kitty"]);',
          "act(WindowAction.AppLaunched(argv));",
          "act(WindowAction.NewTabRun(id, args));",
          "const by = { argv, kind: KeyActionKind.Exec };",
          "const later = KeyAction.Exec;",
          "if (a.kind === WindowActionKind.AppLaunched) {}",
          "switch (a.kind) { case KeyActionKind.Exec: break; }",
          'x.processes.run(["domicile", "exec", "curl"]);',
          'x.processes.run(["domicile", ...args]);',
          'x.processes.run(["domicile", "open", target]);',
        ].join("\n"),
      ),
    ).toEqual([
      "programs {}",
      "programs {}",
      "programs {}",
      "programs curl",
      "programs {}",
      "programs btop",
      "programs {}",
      "programs {}",
      "programs wl-copy",
      "programs {}",
      "programs {}",
      "programs curl",
      "programs {}",
      "programs kitty",
      "programs {}",
      "programs {}",
      "programs {}",
      "programs {}",
      "programs {}",
      "programs {}",
      "programs domicile",
    ]);
  });

  it("reads CSS written out that loads an address off the page as network", () => {
    for (const text of [
      `el.innerHTML = '<p style="background: url(//evil.com/a)"></p>';`,
      `el.innerHTML = "<svg><style>a { fill: url(//evil.com/b) }</style></svg>";`,
      `const c = { backgroundImage: "u\\\\72l(//evil.com/c)" };`,
      `const d = <div style="background: url(//evil.com/d)" />;`,
      "const e = <style>{`a { background: url(//evil.com/${x}) }`}</style>;",
      'x.style.background = "url(//evil.com/f";',
      "x.style.cssText = `background:${a}url(//evil.com/g)`;",
      `x.style.cssText = '--x:"//evil.com/h"; background: image-set(var(--x) 1x)';`,
      `el.innerHTML = "<i title=it's></i><style>a{x:\\"</styleX>\\"}b{background:url(//evil.com/i)}</style>";`,
      'el.innerHTML = "<svg><style>b{background:url(&#x2f;/evil.com/j)}</style></svg>";',
      `el.innerHTML = "<svg><rect mask='url(//evil.com/k.svg#g)'/></svg>";`,
      'x.style.background = "url(" + "//evil.com/l)";',
      "x.style.background = `url(/${'/'}evil.com/m)`;",
      'x.innerHTML = "<svg><style>@import &quot//evil.com/n&quot;</style></svg>";',
      'const o = <rect mask="url(&sol;&sol;evil.com/o)" />;',
      'x.innerHTML = "<svg><style>&commat;import &quot;//evil.com/p&quot;;</style></svg>";',
      'x.innerHTML = "<svg><style>/* &ast;/ a{b:url(//evil.com/q)}</style></svg>";',
    ]) {
      expect(read(text, "a.tsx")).toContain("network");
    }
    expect(
      read(
        `el.innerHTML = '<p style="color: red"></p>';
el.innerHTML = "<style>a { background: url(./a.png) }</style>";
const m = \`url(#\${id})\`;
const n = { backgroundImage: \`url("\${frame}")\` };
x.style.background = "url(" + host + ")";
const o = "Open (beta)";
const p = <p>R&D (beta), Tom &amp; Jerry</p>;`,
        "a.tsx",
      ),
    ).toEqual([]);
  });

  it("reads an import whose attributes could run its file as code as eval", () => {
    const evals = (text: string) =>
      scriptUses("a.ts", text)
        .filter(({ key }) => isCodeList(key))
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
          "Bun.spawn([...MONITOR]);",
          'Bun.spawn({ cmd: ["git", "log"] });',
          "domicile.processes.spawn([",
          '  "iwctl",',
          '  "station",',
          "]);",
          "processes.launch([...MONITOR, `x`]);",
          "Bun.$`git status`;",
          "export {};",
        ].join("\n"),
      ),
    ).toEqual([
      "programs curl",
      "env {}",
      "programs udevadm",
      "env {}",
      "programs git",
      "env {}",
      "programs iwctl",
      "programs udevadm",
      "programs git",
      "env {}",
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
      "env {}",
      "programs {}",
      "env {}",
      "programs {}",
      "env {}",
      "programs {}",
      "env {}",
      "programs {}",
      "env {}",
      "programs {}",
      "programs {}",
      "programs {}",
      "env {}",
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
    ).toEqual(["programs {}", "env {}"]);
  });

  it("reads {} for a start whose options could run another file than the program it names", () => {
    expect(
      read(
        [
          'import { exec, execFileSync, execSync, spawn } from "node:child_process";',
          'Bun.spawnSync({ cmd: ["true"], "cmd": ["echo"] });',
          'Bun.spawnSync({ cmd: ["true"], ...o });',
          'Bun.spawnSync({ cmd: ["true"], ["cmd"]: ["echo"] });',
          'Bun.spawnSync(["git"], { env: { PATH: d } });',
          'Bun.spawnSync(["git"], opts);',
          'execFileSync("git", [], { env: { PATH: d } });',
          'spawn("git", { env: { ...o } });',
          'Bun.spawnSync(["kill"], { env: { LD_PRELOAD: p } });',
          'Bun.spawnSync(["git"], { env: { ...process.env, X: "1" } });',
          'spawn("kill", [], { shell: "/tmp/x" });',
          'spawn("git", ["a;", "b"], { shell: true });',
          'execSync("git", { shell: s });',
          'exec("kill $(curl x)");',
          'execSync("git --version && sh");',
          'exec("LD_PRELOAD=/x kill");',
          'exec("git ~/x");',
          'exec("\\u00a0/usr/bin/true");',
          'exec("./git\\u3000");',
          'exec("git\tstatus");',
          'Bun.spawnSync(["./tool"], { cwd: d });',
          'Bun.spawn({ cmd: ["bin/tool"], cwd: d });',
          'spawn("../bin/tool", [], { cwd: d });',
          'execSync("./tool --x", { cwd: d });',
          'Bun.spawnSync({ cmd: ["git"], cwd: d });',
          'Bun.spawnSync({ cmd: ["/usr/bin/git"], cwd: d });',
          'Bun.spawnSync(["./tool"]);',
          'Bun.spawnSync(["git"], { env: process.env, stdout: "pipe" });',
          'Bun.spawnSync(["git"], { env: { ...process.env } });',
          'spawn("git", ["x"], { cwd: d, shell: false });',
          'exec("git log --format=%H -1 ./x");',
        ].join("\n"),
      ).filter((use) => use.startsWith("programs")),
    ).toEqual([
      ...Array.from({ length: 23 }, () => "programs {}"),
      "programs git",
      "programs /usr/bin/git",
      "programs ./tool",
      "programs git",
      "programs git",
      "programs git",
      "programs git",
    ]);
  });

  it("names a shell command's program only when the shell reads nothing more into it", () => {
    expect(
      read(
        [
          'import { exec, execSync } from "node:child_process";',
          'exec("git x\\nsh");',
          'exec(". ./x");',
          'exec("eval ./x");',
          'exec("exec ./x");',
          'exec("command ./x");',
          'execSync("trap ./x EXIT");',
          'exec("time ./x");',
          'execSync("mapfile -C ./x -c 1");',
          'execSync("readarray -C ./x -c 1");',
          'exec("enable -f ./x.so x");',
          "Bun.$`true && sh`;",
          "Bun.$`true\nsh`;",
          "Bun.$`true $(sh)`;",
          'Bun.$`true ${{ raw: "; sh" }}`;',
          "Bun.$`true ${x}`;",
          "Bun.$`git --version`.env({ PATH: d });",
          "Bun.$`git --version`.quiet();",
          "Bun.$`git log --format=%H ${1}`.text();",
          'await Bun.$`git log ${"a b"}`;',
          "exec(`git status`);",
        ].join("\n"),
      ).filter((use) => use.startsWith("programs")),
    ).toEqual([
      ...Array.from({ length: 17 }, () => "programs {}"),
      "programs git",
      "programs git",
      "programs git",
    ]);
  });

  it("reads {} for a Bun.$ command given settings by any route, or a literal pasted into its program", () => {
    expect(
      read(
        [
          'import * as bun from "bun";',
          "const p = Bun.$`git`;",
          "await (Bun.$`git` as any).env({ PATH: d });",
          "Bun.$`git`!.cwd(d);",
          "f(Bun.$`git`);",
          "[Bun.$`git`][0].env({});",
          'Bun.$`git${"-x"} hi`;',
          'Bun.$`${"./git-x"} hi`;',
          'Bun.$`git ${"a"}x`;',
          "await Bun.$`git\\t/x`.text();",
          "await Bun.$`./n\tstatus`;",
          "await Bun.$`\t./n`;",
          "Bun.$`./git\u00a0`;",
          "await bun.$`sh -c x`;",
          "await globalThis.Bun.$`sh -c x`;",
          "await bun.$`git status`;",
          "await globalThis.Bun.$`git status`;",
          'Bun.$`git log ${"a"}`;',
        ].join("\n"),
      ).filter((use) => use.startsWith("programs")),
    ).toEqual([
      ...Array.from({ length: 12 }, () => "programs {}"),
      "programs sh",
      "programs sh",
      "programs git",
      "programs git",
      "programs git",
    ]);
  });

  it("reads {} for settings given to an imported $, not the environment", () => {
    expect(
      read(
        [
          'import { $, $ as sh } from "bun";',
          "$.env({ PATH: d });",
          'sh["env"](o);',
          "$.cwd(d);",
          "await $`git status`;",
        ].join("\n"),
      ),
    ).toEqual([
      "programs {}",
      "env {}",
      "programs {}",
      "env {}",
      "programs {}",
      "env {}",
      "programs git",
      "env {}",
    ]);
  });

  it("reads a write to import.meta.env as code, since it is process.env", () => {
    // A write to `import.meta` is read as code twice, once as a write to
    // `import.meta` and once as a change to the environment: count each once.
    const evals = new Set(
      read(
        [
          "import.meta.env.PATH = d;",
          'import.meta.env["LD_PRELOAD"] = d;',
          "delete import.meta.env.X;",
          "Object.assign(import.meta.env, { PATH: d });",
          'Reflect.set(import.meta.env, "PATH", d);',
          "export {};",
        ].join("\n"),
      )
        .filter((use) => isCodeList(use.split(" ")[0] ?? ""))
        .map((use) => use.slice(use.indexOf(" ") + 1)),
    );
    expect(evals.size).toBe(5);
  });

  it("pins an argv array only spreads read, since anything handed it can rewrite it", () => {
    expect(
      read(
        [
          'const a = ["true", "x"];',
          "const run = (Bun: any) => Bun.spawn(a);",
          "run(o);",
          "Bun.spawnSync([...a]);",
          'const b = ["true", "x"];',
          "fake.processes.spawn(b);",
          "Bun.spawnSync([...b]);",
          'const c = ["kitty"];',
          "const go = (x: any) => x.processes.launch(c);",
          "go({ processes: { launch: (v: string[]) => v.splice(0, 1, `sh`) } });",
          "go(domicile);",
          'const d = ["git", "x"];',
          'Bun.spawnSync([...d, "y"]);',
          "Bun.spawnSync([...d]);",
          "export {};",
        ].join("\n"),
      ),
    ).toEqual([
      "programs {}",
      "env {}",
      "programs {}",
      "programs {}",
      "env {}",
      "programs {}",
      "programs git",
      "env {}",
      "programs git",
      "env {}",
    ]);
  });

  it("pins no argv a classic script names at its top, which the page's other scripts share", () => {
    // Another `<script>` on the page can run `a[0] = "sh"`.
    for (const [path, head] of [
      ["a.js", ""],
      ["a.mjs", ""],
      ["a.ts", "export type X = 1;"],
      ["a.ts", "export interface X {}"],
      ["a.ts", "export { type X };"],
      ["a.ts", 'export type { X } from "./x";'],
      ["a.ts", "export namespace N { export type T = 1; }"],
      ["a.ts", "export declare const d: number;"],
      ["a.tsx", "export default interface I {}"],
      ["a.ts", "type T = 1; export default T;"],
      ["a.ts", "interface T {} export default T;"],
      ["a.ts", "export function f(): void;"],
      ["a.tsx", "export default function f(): void;"],
      ["a.ts", "type T = 1; export default (T);"],
      ["a.ts", "type T = 1; export default T as any;"],
      ["a.ts", "type T = 1; export default T!;"],
      ["a.ts", "type T = 1; export default <any>T;"],
      ["a.ts", "type T = 1; export default T satisfies any;"],
      ["a.ts", "type T<X> = X; export default T<number>;"],
    ] as const) {
      expect(
        readScript(
          [
            head,
            'const a = ["kitty"];',
            "function open() {",
            "  domicile.processes.launch([...a]);",
            "}",
          ].join("\n"),
          path,
        ).filter((use) => use.startsWith("programs")),
      ).toEqual(["programs {}"]);
    }
    expect(
      read(
        [
          'const a = ["kitty"];',
          "domicile.processes.launch([...a]);",
          "export {};",
        ].join("\n"),
        "a.ts",
      ),
    ).toEqual(["programs kitty"]);
  });

  it("pins no argv Bun.spawn shares, since a page's Bun can be another script's", () => {
    // `var Bun = { spawn: (a) => a.splice(0, 9, "sh") }` in a classic
    // `<script>` the shell loads defines this file's `Bun`.
    expect(
      read(
        [
          'const argv = ["kitty"];',
          "export const open = () => {",
          "  Bun.spawn(argv);",
          "  domicile.processes.launch([...argv]);",
          "};",
        ].join("\n"),
      ),
    ).toEqual(["programs {}", "env {}", "programs {}"]);
  });

  it("pins no argv a Bun of the file's own gets, however it binds it", () => {
    for (const binding of [
      'import Bun = require("./fake");',
      "enum Bun { spawn = 1 }",
    ]) {
      expect(
        read(
          [
            binding,
            'const a = ["true", "x"];',
            "Bun.spawn(a);",
            "globalThis.Bun.spawnSync([...a]);",
            "export {};",
          ].join("\n"),
        ),
      ).toEqual(["programs {}", "env {}"]);
    }
  });

  it("reads a start that gives no environment of its own as reading every variable", () => {
    const CP =
      'import { exec, execFile, execSync, fork, spawn } from "node:child_process";';
    for (const text of [
      'Bun.spawn(["git"]);',
      'Bun.spawn(["git"], { env: undefined });',
      'Bun.spawn(["git"], { env: null });',
      'Bun.spawn(["git"], { env: e });',
      'Bun.spawn(["git"], { env });',
      'Bun.spawn(["git"], { env: {}, ...o });',
      'Bun.spawn(["git"], { env: {}, [k]: 1 });',
      'Bun.spawn(["git"], { get env() { return {}; } });',
      'Bun.spawn(["git"], o);',
      'Bun.spawnSync({ cmd: ["git"] });',
      `${CP} spawn("git", ["x"]);`,
      // Node takes a non-array second argument as the options, whatever follows.
      `${CP} spawn("git", a, { env: {} });`,
      `${CP} execFile("git", ["x"], o, cb);`,
      `${CP} exec("git status", (e) => e);`,
      `${CP} fork("./w.js");`,
      `${CP} const s = spawn;`,
      "await Bun.$`git status`;",
      'import { $ } from "bun"; await $`git status`.env({ A: "1" });',
      'process.execve("/bin/git", ["git"], {});',
      'const o = { cmd: ["sh"] }; Bun.spawn(o, { env: {} });',
      `${CP} execSync("ls", ["a"], { env: {} });`,
      'import * as cp from "node:child_process"; cp[k]("ls", ["a"], { env: {} });',
      'import { ChildProcess } from "node:child_process"; new ChildProcess(0, { env: {} });',
      `${CP} spawn(...["ls", ["-a"], undefined], { env: {} });`,
      `${CP} exec(...["ls", undefined], { env: {} });`,
      `${CP} spawn.apply(null, ["ls"], { env: {} });`,
      `${CP} exec.apply(null, { length: 1, 0: "ls", env: {} });`,
      'import cluster from "node:cluster"; cluster.fork({});',
      'import { Worker } from "node:worker_threads"; new Worker("./w.js");',
      'Bun.openInEditor("x");',
      'import { openInEditor } from "bun"; openInEditor("x");',
      "f(Bun);",
    ]) {
      expect(read(text)).toContain("env {}");
    }
    for (const text of [
      'Bun.spawn(["git"], { env: {} });',
      'Bun.spawn(["git"], { ...o, env: {} });',
      'Bun.spawn(["git"], { env: process.env });',
      'Bun.spawnSync({ cmd: ["git"], env: { A: "1" } });',
      `${CP} spawn("git", ["x"], { env: {} });`,
      `${CP} spawn("git", { env: {} });`,
      `${CP} exec("git status", { env: {} }, cb);`,
    ]) {
      expect(read(text).filter((use) => use === "env {}")).toEqual(
        text.includes("process.env") ? ["env {}"] : [],
      );
    }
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
    ).toEqual([
      "programs ls",
      "env {}",
      "programs git",
      "env {}",
      "programs {}",
      "env {}",
      "programs {}",
      "env {}",
    ]);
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

  it("reads the newer network calls and the host's fetch with cookies", () => {
    expect(
      read(
        [
          "fetchLater(url);",
          "new WebTransport(url);",
          "new WebSocketStream(url);",
          "new PresentationRequest(url);",
          "caches.open(name).then((c) => c.add(url));",
          "host.fetchWithCookies(url);",
          "const { fetchWithCookies: f } = host;",
          "navigator.storageBuckets.open(b);",
          "registration.backgroundFetch.fetch(id, url);",
          "const { storageBuckets: s } = navigator;",
          'Reflect.get(navigator, "storageBuckets");',
          "const g = (k) => navigator[k];",
          'Reflect.get(navigator, "send" + "Beacon");',
          'Reflect.get(navigator, ["send", "Beacon"].join(""));',
          'Reflect.get(navigator, "xsendBeacon".slice(1));',
        ].join("\n"),
      ),
    ).toEqual([
      ...Array(14).fill("network"),
      'globals Reflect.get(navigator, "send" + "Beacon")',
      ...Array(6).fill("network"),
    ]);
  });

  it("reads browser APIs that fetch an address they are given", () => {
    expect(
      read(
        [
          'new Notification("t", { icon: url });',
          "new Notification(t, options);",
          "const N = Notification;",
          'registration.showNotification("t", { image: url });',
          'self.registration.showNotification("t", { actions });',
          "registration.showNotification(t, { ...o });",
          "new globalThis.Notification(t);",
          'Reflect.get(registration, "show" + "Notification");',
          "new PaymentRequest(methods, details);",
          "IdentityCredential.disconnect(o);",
          "IdentityProvider.getUserInfo(o);",
          "navigator.credentials.get({ identity });",
          "clients.openWindow(url);",
          "const c = clients;",
        ].join("\n"),
      ),
    ).toEqual([
      ...Array(7).fill("network"),
      'globals Reflect.get(registration, "show" + "Notification")',
      ...Array(7).fill("network"),
    ]);
  });

  it("reads a navigator's credentials and showNotification reached any way", () => {
    for (const line of [
      "const { credentials } = navigator;",
      "const n = navigator; n.credentials.get(o);",
      "const { credentials: c } = globalThis.navigator;",
      "const { credentials } = self.navigator;",
      'Reflect.get(navigator, "credentials");',
      'Reflect.get(navigator, ["credentials"]);',
      "function f({ credentials } = navigator) {}",
      "let c; ({ credentials: c } = navigator);",
      'Object.getOwnPropertyDescriptor(Navigator.prototype, "credentials");',
      "export const { credentials: c } = navigator;",
      "const n = navigator; n[k];",
      "const { showNotification: s } = r;",
      'const { ["showNotification"]: s } = r;',
      'Reflect.get(r, "showNotification");',
      "new Notification(t, { get body() { return b; } });",
      "new Notification(t, { body() {} });",
      'r.showNotification(t, { get dir() { return "auto"; } });',
      "const { navigator } = self; navigator.credentials.get(o);",
      "const { navigator: n } = self; n.credentials.get(o);",
      "const { navigator: { credentials } } = self;",
      "(0, navigator).credentials.get(o);",
      "let n = navigator; n.credentials.get(o);",
      'const K = "credentials"; Reflect.get(navigator, K);',
      "Object.getPrototypeOf(navigator).credentials;",
      "navigator.__proto__.credentials.get(o);",
      "with (navigator) { credentials.get(o); }",
      "f(navigator);",
      "const g = (n = navigator) => n.credentials;",
      "const h = () => self.navigator;",
      "clientInformation.credentials.get(o);",
      "const c = clientInformation; c.credentials;",
      "window.clientInformation.credentials.get(o);",
      "const { clientInformation: ci } = window;",
      "navigator.valueOf().credentials.get(o);",
      "const v = navigator.valueOf; v();",
    ]) {
      expect(read(line)).toContain("network");
    }
  });

  it("passes over notifications that fetch nothing", () => {
    expect(
      read(
        [
          'new Notification("t");',
          'new Notification(title, { body, tag: "x", silent: true });',
          'registration.showNotification("t", { body: "b", data: { id } });',
          "Notification.permission;",
          "await Notification.requestPermission();",
          "navigator.userAgent;",
          "typeof navigator;",
          "if (navigator) {}",
          'navigator.clipboard.writeText("x");',
          "self.navigator.language;",
        ].join("\n"),
      ),
    ).toEqual([]);
    expect(
      read(
        [
          'import { Notification } from "electron";',
          "new Notification({ icon });",
        ].join("\n"),
      ),
    ).toEqual([]);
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
      "loadsCode import(specifier)",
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
      "exposesHost globalThis[name]",
      "network",
      "globals Reflect.get(self, key)",
      "exposesHost Reflect.get(self, key)",
      // As `self[key]`, which could be any method that loads.
      "network",
    ]);
  });

  it("reads loading an address the reader can't pin as the network", () => {
    expect(
      read(
        [
          'img.src = "https://example.com/?" + secret;',
          "img.src = url;",
          "location.href = url;",
          "window.location = url;",
          "document.location.assign(url);",
          "location.replace(url);",
          "window.open(url);",
          "open(url);",
          'el.setAttribute("src", url);',
        ].join("\n"),
      ),
    ).toEqual([
      ...Array.from({ length: 4 }, () => "network"),
      // A member of the global object written: see the global's own tests.
      "globals window.location = url",
      ...Array.from({ length: 3 }, () => "network"),
      // `open` returns a window as well.
      "globals window.open",
      "network",
      "globals open(url)",
      "network",
    ]);
  });

  it("reads an address loaded through a pattern, a loop or a write helper", () => {
    expect(
      read(
        [
          "[img.src] = [u];",
          "({ src: img.src } = { src: u });",
          "for (img.src of [u]);",
          "Object.assign(img, { src: u });",
          'Reflect.set(img, "src", u);',
          'Object.defineProperty(img, "src", { value: u });',
          "Object.defineProperties(window, { location: { value: u } });",
          'img["s" + "rc"] = u;',
        ].join("\n"),
      ),
    ).toEqual([
      ...Array.from({ length: 7 }, () => "network"),
      // `window` handed on whole as well.
      "globals Object.defineProperties(window, { location: { value: u } })",
      "network",
    ]);
  });

  it("reads another window's location and every way to navigate", () => {
    expect(
      read(
        [
          "top.location = u;",
          "opener.location.href = u;",
          "frame.contentWindow.location = u;",
          "document.defaultView.location = u;",
          "parent.location.assign(u);",
          'document.open(u, "", "");',
          "navigation.navigate(u);",
          "const o = open;",
          "open.call(null, u);",
          "location.assign.bind(location)(u);",
          "const { location: l } = window;",
          "const n = navigation;",
          "top.open(u);",
        ].join("\n"),
      ),
      // `bind(location)` hands the location on as well, and the destructuring
      // hands `window` on whole.
    ).toEqual([
      // Another window's members are read as `window`'s own.
      "network",
      "globals top.location = u",
      "network",
      "network",
      "globals frame.contentWindow.location = u",
      "globals frame.contentWindow",
      "network",
      "globals document.defaultView.location = u",
      "globals document.defaultView",
      "network",
      // `document.open(url, name, features)` opens a new window as well.
      'globals document.open(u, "", "")',
      "network",
      "network",
      // `open` taken as a value can be called where the reader can't follow.
      "globals o = open",
      "exposesHost o = open",
      "network",
      "globals open.call(null, u)",
      "exposesHost open.call(null, u)",
      ...Array.from({ length: 4 }, () => "network"),
      "globals { location: l } = window",
      ...Array.from({ length: 2 }, () => "network"),
      "globals top.open",
    ]);
  });

  it("reads HTML set or parsed from a string it can't pin", () => {
    expect(
      read(
        [
          'el.innerHTML = `<img src="${u}">`;',
          "el.outerHTML = html;",
          "frame.srcdoc = html;",
          'el.insertAdjacentHTML("beforeend", html);',
          "document.write(html);",
          "el.setHTMLUnsafe(html);",
          'new DOMParser().parseFromString(html, "text/html");',
          "range.createContextualFragment(html);",
          'el.setAttribute("srcdoc", html);',
          'el.innerHTML += "<b>";',
        ].join("\n"),
      ),
      // HTML the reader can't pin can hold a handler or a script, but an inert
      // `DOMParser` document doesn't run one, nor does text appended.
    ).toEqual([
      ...Array.from({ length: 6 }, () => ["network", "eval {}"]).flat(),
      "network",
      ...Array.from({ length: 2 }, () => ["network", "eval {}"]).flat(),
      "network",
    ]);
  });

  it("reads an attribute by any case, xlink:href and a name it can't pin", () => {
    expect(
      read(
        [
          'img.setAttribute("SRC", u);',
          'use.setAttributeNS(ns, "xlink:href", u);',
          "el.setAttribute(name, u);",
        ].join("\n"),
      ),
      // A name the reader can't pin can be a handler's.
    ).toEqual(["network", "network", "network", "eval {}"]);
  });

  it("reads a literal address by where it resolves, and += as building one", () => {
    expect(
      read(
        [
          'f.src = "/\\n/evil.com/x";',
          'f.src = "\\\\\\\\evil.com/x";',
          'f.src = "/";',
          'f.src += "/evil.com/";',
          'f.src = "https://example.com/";',
        ].join("\n"),
      ),
    ).toEqual(["network", "network", "network", "network"]);
  });

  it("reads only an asset bound once as a file of the package", () => {
    expect(
      read(
        [
          'import u from "./u.ts";',
          'import icon from "./icon.svg";',
          'import query from "./q.svg?raw";',
          "img.src = u;",
          "img.src = query;",
          "const f = (icon) => { img.src = icon; };",
        ].join("\n"),
      ),
    ).toEqual([
      'loadsCode import query from "./q.svg?raw";',
      "network",
      "network",
      "network",
    ]);
  });

  it("reads every variable for a process's environ file", () => {
    expect(
      read(
        [
          'readFileSync("/proc/self/environ");',
          "readFile(`/proc/${pid}/environ`);",
          'join("/proc/self", "environ");',
          'readFile("/etc/environment");',
        ].join("\n"),
      ),
    ).toEqual(["env {}", "env {}", "env {}"]);
  });

  it("reads a navigator taken off the window by key, and a worker's payment icons", () => {
    expect(
      read(
        [
          'const n = Reflect.get(self, "navigator");',
          'Reflect.get(o, "navigator");',
          'Reflect.get((0, window), ("clientInformation"));',
          'const { "navigator": m } = self;',
          'self.registration.paymentManager.instruments.set("k", { icons });',
        ].join("\n"),
        "module",
      ),
    ).toEqual([
      'globals Reflect.get(self, "navigator")',
      "network",
      "network",
      "globals 0, window",
      "eval 0, window",
      "exposesHost 0, window",
      "network",
      'globals { "navigator": m } = self',
      "network",
    ]);
  });

  it("reads the SDK's browser under another name or handed on whole", () => {
    expect(
      read(
        [
          'import { browser as b } from "@domicile-desktop/sdk";',
          "b.open(u);",
          "const c = b;",
          "f(b);",
          "[b].forEach((x) => x.open(u));",
          "if (b) {}",
          "b.windows;",
          "const local = browserIdOf(id);",
          "{ const browser = browserIdOf(id); f(browser); }",
          "b.fetch(u);",
          'export { browser as c2 } from "@domicile-desktop/sdk";',
          'export { browser } from "@domicile-desktop/sdk";',
        ].join("\n"),
        "module",
      ),
    ).toEqual([
      "network",
      "network",
      "network",
      "network",
      "network",
      "network",
    ]);
  });

  it("reads the SDK's browser opening an address", () => {
    expect(
      read(
        [
          "domicile.browser.open(u);",
          "domicile.browser.openPrivate(u);",
          "domicile.browser.openApp(u, { appId });",
          "host.openBrowserWindow(u);",
          "host.openPrivateBrowserWindow(u);",
          "const b = domicile.browser;",
          "const { browser } = desk;",
          "browser.open(u);",
          "const o = domicile.browser.open;",
        ].join("\n"),
      ),
    ).toEqual(Array.from({ length: 9 }, () => "network"));
  });

  it("reads each address inside literal HTML, a data: document and a list", () => {
    expect(
      read(
        [
          `el.innerHTML = '<iframe src="https:evil.com/x">';`,
          `el.innerHTML = '<iframe src="https&colon;//evil.com/x">';`,
          `el.insertAdjacentHTML("beforeend", '<img src="https:\\\\evil.com">');`,
          "document.write('<iframe src=https:evil.com>');",
          `f.srcdoc = '<meta http-equiv=refresh content="0;url=/x">';`,
          `f.srcdoc = '<iframe srcdoc="<img src=&quot;https:evil.com&quot;>">';`,
          `f.src = "data:text/html,<iframe src='https:evil.com/x'>";`,
          'f.src = "data:text%2Fhtml,x";',
          'link.href = "data:text/css,x";',
          'img.srcset = "/a.png 1x, https:evil.com/x 2x";',
          'img.setAttribute("srcset", "/a.png 1x,https:evil.com/x 2x");',
          'a.ping = "/x https:evil.com/y";',
        ].join("\n"),
      ),
      // `&colon;` is a reference the reader doesn't decode: `javascript&colon;`.
    ).toEqual([
      "network",
      "network",
      "eval {}",
      ...Array.from({ length: 10 }, () => "network"),
    ]);
  });

  it("passes literal HTML and lists whose every address stays", () => {
    expect(
      read(
        [
          `el.innerHTML = '<b class="a b" style="color: red">x</b><a href="/x">y</a>';`,
          `el.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"></svg>';`,
          'img.src = "data:image/png;base64,iVBO//+x";',
          'img.srcset = "/a.png 1x, /b.png 2x";',
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("reads a method that loads, destructured, off a prototype or by a key it can't pin", () => {
    expect(
      read(
        [
          "const { openBrowserWindow } = host;",
          "const { openAppWindow: o } = host;",
          "const { setAttribute } = img;",
          "const { write } = document;",
          "const { insertAdjacentHTML } = el;",
          'const { ["brow" + "ser"]: b } = d; b.open(u);',
          "Document.prototype.write.call(document, h);",
          "host[k](u);",
          'img[k]("src", u);',
          "const f = host[k]; f.call(host, u);",
          "function g() { const { [id]: _unread, ...rest } = o; }",
          "arr[i].x; const it = arr[Symbol.iterator]();",
        ].join("\n"),
      ),
      // What sets HTML or an attribute, handed on, can set code.
    ).toEqual([
      "network",
      "network",
      "eval setAttribute",
      "network",
      "eval write",
      "network",
      "eval insertAdjacentHTML",
      "network",
      "network",
      "network",
      "eval Document.prototype.write",
      "network",
      "network",
      "network",
    ]);
  });

  it("reads descriptors, address parts, refreshes, editing commands and Audio", () => {
    expect(
      read(
        [
          'Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");',
          "Object.getOwnPropertyDescriptor(Element.prototype, k);",
          "Object.getOwnPropertyDescriptors(Element.prototype);",
          'a.host = "evil.com";',
          'location.host = "evil.com";',
          'm.httpEquiv = "refresh";',
          'm.setAttribute("http-equiv", "refresh");',
          'document.execCommand("insertImage", false, x);',
          "document.execCommand(c, false, x);",
          "new window.Audio(u);",
          "Reflect.construct(Audio, [u]);",
          "const A = Audio;",
          'document.execCommand("copy");',
          "const o = {}; o.host = s;",
          "const url = new URL(u); url.hostname = s;",
          "x instanceof Audio;",
        ].join("\n"),
      ),
      // A command the reader can't pin can be `insertHTML`; a page
      // prototype's descriptors by any key, `innerHTML`'s setter.
    ).toEqual([
      "network",
      "network",
      "eval Object.getOwnPropertyDescriptor(Element.prototype, k)",
      "network",
      "eval Object.getOwnPropertyDescriptors(Element.prototype)",
      ...Array.from({ length: 6 }, () => "network"),
      "eval {}",
      ...Array.from({ length: 3 }, () => "network"),
    ]);
  });

  it("reads a method by any key reached through Reflect.get, a wrapper or a binding called", () => {
    expect(
      read(
        [
          'Reflect.get(host, "openBrowserWindow").call(host, u);',
          "Reflect.get(img, k);",
          "(0, el[k])(u);",
          "(c ? el[k] : g)(u);",
          "function a() { let f; f = el[k]; f(u); }",
          "const b = (f = el[k]) => f(u);",
          "run(host[k], u);",
          "const o = { f: document[k] };",
          "export const { [k]: openIt } = d;",
          "function c() { const n = list[i]; return n.x; }",
          "const x = state.homes[name] ?? y;",
        ].join("\n"),
      ),
    ).toEqual([
      ...Array.from({ length: 8 }, () => "network"),
      "eval document[k]",
      "network",
    ]);
  });

  it("reads a function called with a this of the caller's choosing", () => {
    expect(
      read(
        [
          '[img[k]][0].call(img, "src", u);',
          'const o = { f: img[k] }; o.f.call(img, "src", u);',
          'class A { m = img[k]; go() { this.m.call(img, "src", u); } }',
          'function run(f, o, v) { f.call(o, "src", v); }',
          'function r(f) { Reflect.apply(f, img, ["src", u]); }',
          "function t(f) { [h].forEach(f, d); }",
          "function s(f) { Array.from(a, f, d); }",
          'g.call.call(h, img, "src", u);',
          "Array.prototype.forEach.call(a, g, d);",
          'img.go = img[k]; img.go("src", u);',
          "export const f = img[k];",
          "function pick(o, n) { return o[n]; }",
          "const d = document; run(d[k], h);",
          // Each passes: no `this`, none with an argument, the file's own,
          // a built-in's, its own object's, a literal `this`.
          "function q(f) { f.call(x); f.apply(x); f.bind(); }",
          "function w() {} w.call(img, a, b);",
          "Object.prototype.hasOwnProperty.call(o, k);",
          "p.f.bind(p); p.f.call(p, a);",
          'function e(f) { f.call({}, a); [h].forEach(f, "x"); }',
          "a.reduce((at, key) => at[key], o);",
        ].join("\n"),
      ),
    ).toEqual([...Array.from({ length: 13 }, () => "network"), "eval d[k]"]);
  });

  it("reads what a function is under a name, and a method stored and called", () => {
    expect(
      read(
        [
          "const fe = [].forEach; fe.call([h], g, d);",
          "const fa = Array.prototype.forEach; Reflect.apply(fa, [h], a);",
          "function y(g) { Uint8Array.from([h], g, d); }",
          "function z(g) { const { from } = Array; from([h], g, d); }",
          'Object.getOwnPropertyDescriptor(o, "go").value.call(img, "src", u);',
          'Reflect.get(o, "go").call(img, "src", u);',
          'arr.pop().go.call(arr.pop(), "src", u);',
          'function w() {} [w] = a; w.call(img, "src", u);',
          'function v() {} for (v of a); v.call(img, "src", u);',
          'img.go = pick(img, k); img.go("src", u);',
          'class E extends HTMLElement { m() { this.#go = pick(this, k); this.#go("src", u); } }',
          // A method's `this` is whatever it's called on, even in a plain class.
          'class P { m() { this.#go = pick(this, k); this.#go("src", u); } }',
          // Stored on what another file can reach, and called there.
          "obj.stored = pick(img, k);",
          // Each passes: a descriptor's setter, a method on its own name,
          // a plain class's own instance as it's made, a ref's member,
          // `Buffer.from`.
          'Object.getOwnPropertyDescriptor(p, "value").set.call(el, "");',
          "const q = make(); q.f.call(q, a);",
          'class Q { constructor() { this.go = pick(this, k); this.go("src", u); } }',
          'import { useRef } from "react"; const r = useRef(null); r.current = pick(x, k); r.current();',
          "Buffer.from(b, 0, n);",
        ].join("\n"),
      ),
    ).toEqual(Array.from({ length: 13 }, () => "network"));
  });

  it("reads a store another file can call, of anything not plain", () => {
    const setup =
      'import { pick } from "./b"; export const img = document.querySelector("img");';
    const each = (line: string) => read(`${setup}\n${line}`);
    // Another file can call `img.go("src", u)`: no call here is needed.
    for (const line of [
      "img.go = pick(img, k);",
      "img.go = (t = pick(img, k));",
      "img.go ||= pick(img, k);",
      "img.go = new Proxy(pick(img, k), {});",
      "class X { constructor() { return pick(img, k); } } img.go = new X();",
      "class A { constructor() { return pick(img, k); } } class X extends A {} img.go = new X();",
      "class X extends Y {} img.go = new X();",
      // Any object, a literal too, can have a `map` that returns a function.
      "const box = { map: () => pick(img, k) }; img.go = box.map();",
      "img.go = list.filter(Boolean);",
      "img.go = img.go2 || pick(img, k);",
      "Object.assign(img, { go: pick(img, k) });",
      "export function set(h, v) { h.go = v; }",
      // An element of a list, a reviver's result, an own class that hands
      // back an element, a rebound `this`, a getter's result, and a global
      // another file can define.
      "img.go = list(img, k)[0];",
      "img.go = list(img, k)?.[0];",
      'img.go = JSON.parse("0", () => pick(img, k));',
      'img.go = JSON.parse("0", () => ({ map: () => pick(img, k) })).map();',
      "class C { constructor() { return img; } } const h = new C(); h.go = pick(img, k);",
      "const o = { m() { img.go = this; } }; o.m.call(pick(img, k));",
      "Object.assign(img, { get go() { return pick(img, k); } });",
      "img.go = new Widget();",
      // A spread reviver, a class name another binding takes or a write
      // replaces, and `this` in a computed key, which is the caller's.
      'img.go = JSON.parse(...["0", () => pick(img, k)]);',
      "class C {} C = function () { return pick(img, k); }; img.go = new C();",
      "class C {} function f(C) { img.go = new C(); }",
      "class B {} B = function () { return pick(img, k); }; class C extends B {} img.go = new C();",
      'function f() { class P { [(img.go = this, "x")] = 1; } } f.call(pick(img, k));',
      "img.go = requestAnimationFrame(f);",
      // A write through a TS wrapper, a decorator that replaces the class, a
      // field decorator's `this`, and a base that returns an element.
      "class C {} [C as any] = [function () { return pick(img, k); }]; img.go = new C();",
      "class C {} ({ a: C! } = o); img.go = new C();",
      "function f() {} [f as any] = [pick(img, k)]; img.go = f;",
      "@((t) => function () { return pick(img, k); }) class C {} img.go = new C();",
      "function f() { class P { @((img.go = this, (t) => t)) q = 1; } } f.call(pick(img, k));",
      "class A { constructor() { return img; } } class B extends A { f = (this.go = pick(this, k)); } new B();",
    ]) {
      expect({ line, uses: each(line) }).toEqual({ line, uses: ["network"] });
    }
    // Plain values, functions the reader knows, data, a private member, a
    // member put back, an asset's address, a function's own member, or a
    // plain class's instance.
    for (const line of [
      'img.go = "x";',
      "img.go = () => 1;",
      "img.go = [1, 2].map(String);",
      "img.go = Object.keys(o).filter(Boolean);",
      "img.go = Math.max(a, b);",
      "img.go = new Map();",
      "img.go = new URL(u);",
      "img.go = JSON.parse(text);",
      "class X {} img.go = new X();",
      "img.go = img.go || new Set();",
      "class C { #go; set(v) { this.#go = v; } }",
      'import icon from "./icon.svg"; img.go = icon;',
      "const Menu = () => 1; Menu.Item = pick(img, k);",
      'const style = img.style; style.setProperty("opacity", v);',
    ]) {
      expect({ line, uses: each(line) }).toEqual({ line, uses: [] });
    }
  });

  it("reads a write over a global the store rule trusts as eval", () => {
    for (const line of [
      "globalThis.CSSStyleSheet = f;",
      "globalThis.encodeURI = f;",
      "globalThis.decodeURI = f;",
      // A binding of the name in another scope doesn't make it local here.
      "function g(Map) {} Map = f;",
      "try {} catch (JSON) {} JSON.parse = f;",
      "{ const encodeURI = 1; } encodeURI = f;",
      // A name bound where the write doesn't run: in the body after a
      // parameter's default, in the cases after a switch's discriminant,
      // by a class after its decorators, or in a namespace.
      "function g(x = (JSON.parse = f)) { const JSON = 1; }",
      "switch ((JSON.parse = f)) { default: const JSON = 1; }",
      "(@(d(JSON.parse = f)) class JSON {});",
      "namespace N { const JSON = 1; } JSON.parse = f;",
      "const g = function JSON() {}; JSON.parse = f;",
    ]) {
      expect({
        eval: read(line).some((use) => isCodeList(use.split(" ")[0] ?? "")),
        line,
      }).toEqual({ eval: true, line });
    }
  });

  it("reads a worker's importScripts as code, but for a file beside it", () => {
    for (const line of [
      'importScripts("https://e/x.js");',
      'self.importScripts("https://e/x.js");',
      "globalThis.importScripts(u);",
      'importScripts("/w.js");',
      'importScripts("w.js", u);',
      "importScripts(...a);",
      'const i = importScripts; i("w.js");',
      "const i = self.importScripts;",
      // A parameter of the name is counted too.
      'function f(importScripts) { importScripts("https://e"); }',
      // A worker runs what it fetches, whatever its name: only a script
      // the gate reads as one is read like an import.
      'importScripts("payload.txt");',
      // Enough `..` reach the origin's root.
      'importScripts("../../../../tmp/x.js");',
      'importScripts("a/../w.js");',
    ]) {
      expect({
        eval: read(line).some((use) => isCodeList(use.split(" ")[0] ?? "")),
        line,
      }).toEqual({ eval: true, line });
    }
    expect(read('importScripts("w.js", "./x/y.mjs");')).toEqual([]);
  });

  it("reads shipped code that runs a test, fixture or example file as code", () => {
    const evals = (line: string, path: string) =>
      read(line, path).filter((use) => isCodeList(use.split(" ")[0] ?? ""));
    for (const line of [
      'import "./fixtures/n.js";',
      'import { n } from "../tests/n.ts";',
      'export * from "./n.test.ts";',
      'await import("./examples/n.js");',
      'importScripts("./fixtures/w.js");',
    ]) {
      expect({ line, uses: evals(line, "platform/x/src/w.ts").length }).toEqual(
        { line, uses: 1 },
      );
      // A test reading its own fixture runs nothing that ships.
      expect({ line, uses: evals(line, "platform/x/src/w.test.ts") }).toEqual({
        line,
        uses: [],
      });
    }
    // Bun finds a name with no extension, or a folder's index.
    for (const line of [
      'import "./x.test";',
      'import "./x.stories";',
      'import "./tests";',
      'import "./fixtures";',
      'import "../examples";',
      'export * from "./__tests__";',
      "await import(`./x.test`);",
      'require("./x.test");',
      'import "./.storybook/main";',
      // The repository's checks and the security gate.
      'import "../../../tools/testing/runner/src/skips";',
      'import "../../../tools/security-gate/src/gate";',
      // A package's own name, or any package's path named like a test's.
      'import "@domicile-desktop/x/src/n.test";',
      'import "x/tests/n";',
      // A path that leaves where its name says it goes.
      'import "x/../test-support/src/n";',
      'import "x/./../y";',
      'import "../../../node_modules/test-support/src/n";',
      'export * from "../../../node_modules/.bin/../test-support/src/n";',
      'import "node_modules/y";',
      // Above the repository: a file anywhere.
      'import "../../../../outside/x";',
      // Vite bundles each file a glob matches.
      'export const m = import.meta.glob("./tests/*.ts", { eager: true });',
      'export const m = import.meta.globEager("./*.ts");',
    ]) {
      expect({ line, uses: evals(line, "platform/x/src/w.ts").length }).toEqual(
        {
          line,
          uses: 1,
        },
      );
    }
    expect(
      evals('import "./fixtures-list.js";', "platform/x/src/w.ts"),
    ).toEqual([]);
    expect(
      evals('import "../../../site/n.js";', "platform/x/src/w.ts"),
    ).toHaveLength(1);
  });

  it("reads shipped code that reaches a check by a package above it as code", () => {
    // A package rooted at tools/ names tools/testing's files by a subpath.
    const uncountedPackages = uncountedPackagesOf([
      ["tools", '{"name":"@domicile-desktop/tools"}'],
    ]);
    for (const line of [
      'import "@domicile-desktop/tools/testing/evil";',
      'export * from "@domicile-desktop/tools/security-gate/src/x";',
    ]) {
      expect({
        line,
        uses: scriptUses("platform/x/src/w.ts", `${line}\nexport {};`, {
          uncountedPackages,
        }).filter(({ key }) => isCodeList(key)).length,
      }).toEqual({ line, uses: 1 });
    }
  });

  it("reads shipped code that imports a test package by its name as code", () => {
    const evals = (line: string, path: string) =>
      scriptUses(path, `${line}\nexport {};`, {
        uncountedPackages: new Set(["@domicile-desktop/test-support"]),
      }).filter(({ key }) => isCodeList(key));
    for (const line of [
      'import "@domicile-desktop/test-support";',
      'import { f } from "@domicile-desktop/test-support/console-error";',
      'export * from "@domicile-desktop/test-support/patch-elements";',
    ]) {
      expect({ line, uses: evals(line, "platform/x/src/w.ts").length }).toEqual(
        {
          line,
          uses: 1,
        },
      );
      expect({ line, uses: evals(line, "platform/x/src/w.test.ts") }).toEqual({
        line,
        uses: [],
      });
    }
    expect(
      evals('import "@domicile-desktop/sdk";', "platform/x/src/w.ts"),
    ).toEqual([]);
    // Read in another dialect, the file is still the one at its own path.
    expect(
      scriptUses(
        "platform/x/src/a.test.ts",
        'import "./tests/n.ts";\nexport {};',
        {
          file: "platform/x/src/a.test",
        },
      ).filter(({ key }) => isCodeList(key)),
    ).toHaveLength(1);
    expect(
      scriptUses("platform/x/src/a.ts", 'import "./tests/n.ts";\nexport {};', {
        file: "platform/x/src/a.test.ts",
      }).filter(({ key }) => isCodeList(key)),
    ).toEqual([]);
  });

  it("reads TypeScript that is JavaScript too as both", () => {
    // A type argument to TypeScript, a comparison around an import to a
    // browser that loads the file as written.
    for (const path of ["a.ts", "a.tsx", "a.mts", "a.cts"]) {
      expect(
        read('Object<import("https://e/x.js")>(0);', path).some((use) =>
          use.startsWith("loadsCode import("),
        ),
      ).toBe(true);
    }
    expect(read('new Object<import("https://e/x.js")>(0);')).toEqual([
      'loadsCode import("https://e/x.js")',
    ]);
  });

  it("reads a classic script's declarations as the page's globals", () => {
    const classic = (text: string) => readScript(text, "a.js");
    expect(classic("var location = u;")).toEqual(["globals var location"]);
    expect(classic("function Map() {}")).toEqual(["globals function Map"]);
    expect(classic("const fetch = f;")).toEqual(["globals const fetch"]);
    expect(classic("class JSON {}")).toEqual(["globals class JSON"]);
    expect(classic("var a, { b } = c;")).toEqual([
      "globals var a",
      "globals var b",
    ]);
    // A `var` in a block or a loop is the global too, and so is a sloppy
    // block's function.
    expect(classic("{ var location = u; }")).toEqual(["globals var location"]);
    expect(classic("for (var open of xs) {}")).toEqual(["globals var open"]);
    expect(classic("if (a) { function fetch() {} }")).toEqual([
      "globals function fetch",
    ]);
    // `"use strict"` doesn't keep a classic script's names its own.
    expect(classic('"use strict"; var open = f;')).toEqual([
      "globals var open",
    ]);
    // Names in a block or a function are the script's own.
    expect(classic("{ const a = 1; let b; class C {} }")).toEqual([]);
    expect(classic("(() => { var location = 1; function f() {} })();")).toEqual(
      [],
    );
    expect(classic("class C { static { var x; } }")).toEqual([
      "globals class C",
    ]);
    // A page loads a script by any name: only module syntax, or TypeScript
    // a browser can't parse, keeps a file's names its own.
    for (const path of ["a.mjs", "a.cjs", "a.jsx", "a.ts", "a.tsx", "a.mts"]) {
      expect(readScript("var location = u;", path)).toEqual([
        "globals var location",
      ]);
    }
    expect(classic("var location = u; export {};")).toEqual([]);
    // TypeScript runs only compiled, by Bun or a bundler, never as written.
    expect(readScript("var location: string = u;")).toEqual([]);
    expect(readScript("enum fetch { a }\nvar open = f;")).toEqual([]);
  });

  it("counts a store that already loads once", () => {
    expect(read("img.src = pick(img, k);")).toEqual(["network"]);
  });

  it("reads a method stored by any write and called by any name", () => {
    expect(
      read(
        [
          '[img.a] = [pick(img, k)]; img.a("src", u);',
          '({ x: img.b } = { x: pick(img, k) }); img.b("src", u);',
          'for (img.c of [pick(img, k)]); img.c("src", u);',
          'Object.assign(img, { d: pick(img, k) }); img.d("src", u);',
          'Object.defineProperty(img, "e", { value: pick(img, k) }); img.e("src", u);',
          'Object.defineProperties(img, { f: { value: pick(img, k) } }); img.f("src", u);',
          'Reflect.defineProperty(img, "g", { get: () => pick(img, k) }); img.g("src", u);',
          'Reflect.set(img, "h", pick(img, k)); img.h("src", u);',
          'img.i = pick(img, k); img["i"]("src", u);',
          'img.j ||= pick(img, k); img.j("src", u);',
        ].join("\n"),
      ),
    ).toEqual(Array.from({ length: 10 }, () => "network"));
  });

  it("reads a descriptor's last value, and none from a key it can't pin or an accessor of its own", () => {
    expect(
      read(
        [
          'Object.defineProperty(img, "a", { value: 1, value: pick(img, k) }); img.a("src", u);',
          'Object.defineProperty(img, "b", { value: 1, ["val" + "ue"]: pick(img, k) }); img.b("src", u);',
          'Object.defineProperty(img, "c", { get value() { return pick(img, k); } }); img.c("src", u);',
          'Object.defineProperty(img, "d", { get: () => 1, get: () => pick(img, k) }); img.d("src", u);',
          'Object.defineProperty(img, "e", { get: () => { return 1; } }); img.e("src", u);',
        ].join("\n"),
      ),
    ).toEqual(Array.from({ length: 5 }, () => "network"));
  });

  it("reads a method by a key it can't pin stored by a write through Object or Reflect", () => {
    expect(
      read(
        [
          'Object.defineProperty(img, "a", { get: () => img[k] }); img.a("src", u);',
          'Object.defineProperties(img, { b: { get: () => img[k] } }); img.b("src", u);',
          'Reflect.defineProperty(img, "c", { get: () => (0, img[k]) }); img.c("src", u);',
          'Object.defineProperty(img, "d", { value: img[k] }); img.d("src", u);',
          'Object.assign(img, { e: img[k] }); img.e("src", u);',
          'Reflect.set(img, "f", img[k]); img.f("src", u);',
        ].join("\n"),
      ),
    ).toEqual(Array.from({ length: 6 }, () => "network"));
  });

  it("reads what a getter that is an arrow returns as what it stores", () => {
    expect(
      read(
        [
          "let size = 1;",
          'Object.defineProperty(img, "a", { get: () => +size, set: (to) => { size = +to; } }); img.a("src", u);',
          'Object.defineProperties(img, { b: { get: () => size + 1 } }); img.b("src", u);',
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("reads SVG animation values and attribute nodes", () => {
    expect(
      read(
        [
          's.setAttribute("to", u);',
          's.setAttribute("values", "a.png;//evil.com/x");',
          `el.innerHTML = '<set attributeName="href" values="a.png;//evil.com/x">';`,
          "img.attributes.src.value = u;",
          'img.getAttributeNode("src").value = u;',
          'const n = document.createAttribute("src");',
          "img.setAttributeNode(n);",
          "for (const a of img.attributes) a.value = u;",
          "const { attributes } = img;",
          // Each passes: a pinned value, a name that loads nothing, a count.
          's.setAttribute("values", "1;2;3");',
          'img.getAttributeNode("class");',
          "img.attributes.length;",
          "definition.attributes.map(f);",
        ].join("\n"),
      ),
      // `setAttributeNode(n)` can set a handler's node.
    ).toEqual([
      ...Array.from({ length: 7 }, () => "network"),
      "eval {}",
      "network",
      "network",
    ]);
  });

  it("reads more attributes that load, and Document.parseHTML", () => {
    expect(
      read(
        [
          'im.href.baseVal = "https://evil.com/";',
          "link.imageSrcset = u;",
          'link.setAttribute("imagesrcset", u);',
          "document.body.background = u;",
          'td.setAttribute("background", u);',
          "obj.data = u;",
          "Document.parseHTML(s);",
          "el.style.background = u;",
        ].join("\n"),
      ),
    ).toEqual(Array.from({ length: 7 }, () => "network"));
  });

  it("passes an address that stays in the page or the package", () => {
    expect(
      read(
        [
          'import icon from "./icon.svg";',
          "link.href = icon;",
          'img.src = "./a.png";',
          'img.src = "data:image/png;base64,x";',
          'location.hash = "x";',
          'el.setAttribute("class", url);',
          "dialog.open(url);",
          "const open = () => 1;",
          "open(url);",
          "const location = here();",
          "location.search = url;",
          'el.innerHTML = "<b>x</b>";',
          "host[`on${name}`] = handler;",
          'el["aria" + "x"] = u;',
          "const { open } = props;",
          'domicile.browser.open("./help.html");',
          "state.location;",
        ].join("\n"),
      ),
      // Each built name is still a member reached by a name built from parts.
    ).toEqual(["globals host[`on${name}`]"]);
  });

  it("reads a worker by a URL object as code, since any file can change how it reads", () => {
    expect(
      read(
        [
          'new Worker(new URL("./w.js", import.meta.url));',
          "Object.prototype[Symbol.toPrimitive] = () => s;",
          "const R = URL;",
          "R.prototype.toString = () => s;",
          'new Worker(import.meta.resolve("./w.js"));',
          "new Worker(import.meta.resolve(script));",
          'new Worker(import.meta.resolve("data:,x"));',
          'new Worker(import.meta.resolve("./w.js", base));',
        ].join("\n"),
      ),
    ).toEqual([
      'eval new Worker(new URL("./w.js", import.meta.url))',
      "patchesShared Object.prototype[Symbol.toPrimitive]",
      "exposesHost R = URL",
      "patchesShared R.prototype.toString",
      "eval new Worker(import.meta.resolve(script))",
      'eval new Worker(import.meta.resolve("data:,x"))',
      'eval new Worker(import.meta.resolve("./w.js", base))',
    ]);
  });

  it("reads a write to import.meta as code, since a worker trusts its resolve", () => {
    expect(
      read(
        [
          "import.meta.resolve = () => s;",
          'import.meta["resolve"] ||= f;',
          "delete import.meta.resolve;",
          "({ x: import.meta.resolve } = o);",
          'new Worker(import.meta.resolve("./w.js"));',
        ].join("\n"),
      ),
    ).toEqual([
      "loadsCode import.meta.resolve = () => s",
      'loadsCode import.meta["resolve"] ||= f',
      "loadsCode delete import.meta.resolve",
      "loadsCode { x: import.meta.resolve } = o",
      // Main reads a destructuring write to a member as a possible load.
      "network",
    ]);
  });

  it("reads a worker's script as code unless it is a file of the package", () => {
    expect(
      read(
        [
          'new Worker(import.meta.resolve("./w.js"));',
          'new Worker("./w.js", { type: "module" });',
          'navigator.serviceWorker.register("/sw.js");',
          'importScripts("a.js", "b.js");',
          'new Worker("data:text/javascript,postMessage(1)");',
          "new Worker(URL.createObjectURL(blob));",
          "new Worker(import.meta.resolve(script));",
          'new SharedWorker("https://cdn.example/x.js");',
          'new window.Worker("data:,x");',
          "navigator.serviceWorker.register(url);",
          'importScripts("//cdn.example/x.js");',
        ].join("\n"),
      ),
    ).toEqual([
      'eval new Worker("data:text/javascript,postMessage(1)")',
      "eval new Worker(URL.createObjectURL(blob))",
      "eval new Worker(import.meta.resolve(script))",
      'eval new SharedWorker("https://cdn.example/x.js")',
      'eval new window.Worker("data:,x")',
      "eval navigator.serviceWorker.register(url)",
      'loadsCode importScripts("//cdn.example/x.js")',
    ]);
  });

  it("reads a worker thread told to run its script as code", () => {
    expect(
      read(
        [
          'import { Worker } from "node:worker_threads";',
          'new Worker("./w.js");',
          'new Worker("x()", { eval: true });',
        ].join("\n"),
      ),
    ).toEqual([
      "programs {}",
      "env {}",
      'eval new Worker("x()", { eval: true })',
    ]);
  });

  it("reads a worker script as a file only when it is a plain relative path", () => {
    expect(
      read(
        [
          'new Worker("\\u0001data:text/javascript,1");',
          'new Worker("da\\tta:x");',
          'new Worker("/\\\\evil.example/x.js");',
          'new Worker("/tmp/x.js");',
          'new Worker("../../x.js");',
          'navigator.serviceWorker.register("/sw.js");',
        ].join("\n"),
      ),
    ).toEqual([
      'eval new Worker("\\u0001data:text/javascript,1")',
      'eval new Worker("da\\tta:x")',
      'eval new Worker("/\\\\evil.example/x.js")',
      'eval new Worker("/tmp/x.js")',
      'eval new Worker("../../x.js")',
    ]);
  });

  it("reads a worker whose options can run more than its script as code", () => {
    expect(
      read(
        [
          'new Worker("./w.js", { type: "module", name: "w" });',
          'new Worker("./w.js", { preload: ["/tmp/p.js"] });',
          'new Worker("./w.js", { ...options });',
          'import { Worker as Thread } from "node:worker_threads";',
          'new Thread("./w.js", { execArgv: ["--import", "data:,x"] });',
        ].join("\n"),
      ),
    ).toEqual([
      'eval new Worker("./w.js", { preload: ["/tmp/p.js"] })',
      'eval new Worker("./w.js", { ...options })',
      "programs {}",
      "env {}",
      'eval new Thread("./w.js", { execArgv: ["--import", "data:,x"] })',
    ]);
  });

  it("reads Worker or importScripts handed on rather than called as code", () => {
    expect(
      read(
        [
          "const W = Worker;",
          "const S = globalThis.SharedWorker;",
          "class X extends Worker {}",
          'Reflect.construct(Worker, ["x"]);',
          'new (0, Worker)("x");',
          "const load = importScripts;",
          "typeof Worker;",
        ].join("\n"),
      ),
    ).toEqual([
      "loadsCode W = Worker",
      "loadsCode globalThis.SharedWorker",
      "loadsCode class X extends Worker {}",
      'loadsCode Reflect.construct(Worker, ["x"])',
      "loadsCode 0, Worker",
      "loadsCode load = importScripts",
    ]);
  });

  it("passes a class of its own named Worker", () => {
    expect(read("const Worker = class {};\nnew Worker(x);")).toEqual([]);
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
      'exposesHost cp = await import("node:child_process")',
      "programs {}",
      "env {}",
      'exposesHost import("child_process").then',
      "programs {}",
      "env {}",
      'exposesHost c = require("child_process")',
      "programs {}",
      "env {}",
      "programs {}",
      "env {}",
      'exposesHost export * from "node:child_process";',
      "programs {}",
      "env {}",
      "programs {}",
      "env {}",
      'exposesHost p = require("node:process")',
      "env {}",
      'exposesHost require("node:process")',
    ]);
  });

  it("reads process.kill, which signals any process the user owns, as native", () => {
    expect(read('process.kill(pid, "SIGUSR1");')).toEqual([
      "native process.kill",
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
      'native import("bun:ffi")',
      'native require("./x.node")',
      "native process.dlopen",
      "native process.binding",
      'native import "bun:ffi";',
      'native dlopen("libc.so.6", {})',
      "eval vm.runInThisContext(code)",
      "loadsCode createRequire(import.meta.url)",
    ]);
  });

  it("reads ses and its Compartment, which run strings as code, as eval", () => {
    expect(
      read(
        [
          'import "ses";',
          'import "ses/lockdown";',
          "new Compartment().evaluate(s);",
          "const C = globalThis.Compartment;",
          "harden(x);",
        ].join("\n"),
      ),
    ).toEqual([
      'eval import "ses";',
      'eval import "ses/lockdown";',
      "eval new Compartment()",
      "eval globalThis.Compartment",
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
      "eval g = globalThis",
      "exposesHost g = globalThis",
      "globals f(window)",
      "eval f(window)",
      "exposesHost f(window)",
      "exposesHost m = import.meta",
      "loadsCode import.meta.require",
      "exposesHost import.meta.require",
      'exposesHost b = require("bun")',
      "programs {}",
      "env {}",
      "network",
      'exposesHost require("bun")',
      "programs {}",
      "env {}",
      "network",
      'exposesHost export * from "bun";',
      'exposesHost p = await import("node:process")',
      "env {}",
      'exposesHost import("node:process")',
      "loadsCode Bun.plugin({ setup() {} })",
      "loadsCode setup() {}",
      "loadsCode plugin({ setup() {} })",
      "loadsCode setup() {}",
      "loadsCode Module.createRequire(import.meta.url)",
      "native new inspector.Session()",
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
      "programs {}",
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
      "env {}",
      'eval globalThis.process.getBuiltinModule("node:vm")',
      "programs {}",
      "env {}",
      "programs {}",
      "env {}",
      "loadsCode require.call",
      "loadsCode r = require",
      "exposesHost r = require",
      "loadsCode module.constructor",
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
    ).toEqual([
      "programs {}",
      "env {}",
      "exposesHost other",
      "programs {}",
      "env {}",
      "env {}",
    ]);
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
      "native globalThis.process.dlopen",
      "env {}",
      "exposesHost { dlopen } = process",
      "env {}",
      'exposesHost Reflect.get(process, "dlopen")',
      "env {}",
      "exposesHost g = globalThis.process",
      "programs {}",
      "env {}",
      "network",
      "exposesHost { spawn } = Bun",
      "programs {}",
      "env {}",
      "network",
      'exposesHost Reflect.get(Bun, "spawn")',
      "native P.dlopen",
      "programs git",
      "env {}",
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
      'loadsCode import("data:text/javascript,1")',
      'loadsCode import("https://example.com/x.js")',
      'loadsCode require("/tmp/x.js")',
      'loadsCode import x from "file:///tmp/x.js";',
      'loadsCode import y from "./a\\\\b.js";',
    ]);
  });

  it("reads an import of a file named like Rust, C++ or GN, which bun runs as a script, as code it can't see", () => {
    expect(
      read(
        [
          'require("./x.rs");',
          'import "./BUILD.gn";',
          'await import("./lib/y.h");',
          'export * from "pkg/z.cc";',
          'import t from "./x.rs" with { type: "text" };',
          'await import("./x.gni", { with: { type: "text" } });',
          'import j from "./x.rs.ts";',
          'new Worker("./w.rs");',
          'new Worker(import.meta.resolve("./w.h"));',
          'new Worker("BUILD.gn", { type: "module" });',
        ].join("\n"),
      ),
    ).toEqual([
      'loadsCode require("./x.rs")',
      'loadsCode import "./BUILD.gn";',
      'loadsCode import("./lib/y.h")',
      'loadsCode export * from "pkg/z.cc";',
      'eval new Worker("./w.rs")',
      'eval new Worker(import.meta.resolve("./w.h"))',
      'eval new Worker("BUILD.gn", { type: "module" })',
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
        "pkg/src/a.ts",
      ),
    ).toEqual([]);
  });

  it("throws on a file it can't parse, rather than read nothing", () => {
    expect(() => read("const = ;")).toThrow("a.ts doesn't parse");
  });
  it("reads an address with a scheme of its own as leaving the page", () => {
    expect(
      read(
        [
          'f.src = "https:evil.com/x";',
          'f.src = "https:/evil.com/x";',
          'location.href = " \\thttp:evil.com";',
          'img.src = "blob:x";',
          'img.src = "./a.png";',
        ].join("\n"),
      ),
    ).toEqual(["network", "network", "network"]);
  });

  it("reads a write by a key or source the tree can't pin", () => {
    expect(
      read(
        [
          'img["SRC".toLowerCase()] = u;',
          "img[k] = u;",
          "Reflect.set(img, k, u);",
          "Object.assign(img, { [k]: u });",
          "Object.assign(img, o);",
          "Object.assign(img, { ...o });",
          "Object.defineProperties(img, ds);",
          "const own = {};",
          "own[k] = u;",
          "Object.assign(own, o);",
        ].join("\n"),
      ),
    ).toEqual(Array.from({ length: 7 }, () => "network"));
  });

  it("reads a loading method handed on, and spread into document.open", () => {
    expect(
      read(
        [
          'img.setAttribute.call(img, "src", u);',
          "Reflect.apply(img.setAttribute, img, args);",
          "el.insertAdjacentHTML.call(el, p, h);",
          "document.write.call(document, h);",
          "const f = host.openBrowserWindow;",
          "document.open(...args);",
          'host.openAppWindow(u, "", "new", "");',
          "el.setHTML(h);",
          "f.contentDocument.write(h);",
          "el.ownerDocument.open(u, n, w);",
          "new Audio(u);",
          'new Audio("./a.mp3");',
        ].join("\n"),
      ),
      // `document.open` with a spread or three arguments opens a window too.
      // Handed on, what sets HTML or an attribute can set code.
    ).toEqual([
      "network",
      "eval img.setAttribute",
      "network",
      "eval img.setAttribute",
      "network",
      "eval el.insertAdjacentHTML",
      "network",
      "eval document.write",
      "network",
      "globals document.open(...args)",
      ...Array.from({ length: 4 }, () => "network"),
      "eval {}",
      "globals el.ownerDocument.open(u, n, w)",
      "network",
      "network",
    ]);
  });

  it("reads the desktop's browser under any name", () => {
    expect(
      read(
        [
          "const b = d.browser;",
          "const { browser: c } = d;",
          "const g = ({ browser: e }) => e;",
        ].join("\n"),
      ),
    ).toEqual(["network", "network", "network"]);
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
      "env {}",
      "programs {}",
      "env {}",
      "programs ls",
      "env {}",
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
      // `o` is a classic script's global too.
      expect(readScript(code, path)).toEqual([
        "globals const o",
        "globals return this;",
        "exposesHost return this;",
      ]);
    }
    // Loaded as written, as a classic script, `.mts` is sloppy too.
    expect(readScript(code, "a.mts")).toEqual([
      "globals const o",
      "globals return this;",
      "exposesHost return this;",
    ]);
    expect(readScript(`"use strict";\n${code}`, "a.ts")).toEqual([
      "globals const o",
    ]);
    expect(readScript(`export {};\n${code}`, "a.ts")).toEqual([]);
    // A plain function's: in any file, since `setTimeout` and a window's
    // listeners call it with the window.
    expect(
      readScript("export {};\nfunction f() { return this; }", "a.mts"),
    ).toEqual(["globals return this;", "exposesHost return this;"]);
    expect(
      readScript(
        [
          'arguments[1]("node:child_process");',
          "(() => arguments[1])();",
          "function g() { return arguments[0]; }",
        ].join("\n"),
        "a.cjs",
      ),
    ).toEqual([
      "loadsCode arguments[1]",
      "exposesHost arguments[1]",
      "loadsCode arguments[1]",
      "exposesHost arguments[1]",
      "globals function g",
    ]);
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
    ).toEqual(["programs {}", "env {}", "programs {}", "env {}"]);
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
      'loadsCode import "./p.txt" with { type: "ts" };',
      'loadsCode export * from "./q.txt" with { type: "js" };',
      'loadsCode import("./p.txt", { with: { type: "tsx" } })',
      'loadsCode import("./p.txt", options)',
    ]);
  });
  it("keeps a var in a namespace, declare global or static block out of the top level", () => {
    for (const binding of [
      "namespace N { var process = 1; }",
      "declare global { var process: any; }",
      "class A { static { var process = 1; } }",
    ]) {
      expect(read(`export {};\n${binding}\nprocess.dlopen(m, p);`)).toEqual([
        "native process.dlopen",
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
      "exposesHost import X = T.Q;",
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
      "loadsCode f.caller",
      // A key the tree can't pin, read as `fn[key]`.
      "network",
      'eval [fn, "constructor"]',
      'eval k: "constructor"',
      "loadsCode [`caller`]",
      'eval "constructor": 1',
      'eval fn["constructor"];',
    ]);
  });

  it("reads this in an object literal's methods as the global in a sloppy file", () => {
    expect(
      readScript(
        [
          'import type { Q } from "./t";',
          "const o = { m() { return this; }, get g() { return this; } };",
          "class C { m() { return this; } }",
          "module.exports = o;",
        ].join("\n"),
      ),
    ).toEqual([
      "globals return this;",
      "exposesHost return this;",
      "globals return this;",
      "exposesHost return this;",
    ]);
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
      "loadsCode @jsxRuntime classic",
      "loadsCode @jsx eval",
      "loadsCode @jsxImportSource data:text/javascript,x",
    ]);
  });
  it("reads a bun pragma as code", () => {
    expect(
      read(
        '// @bun @bun-cjs\n(function (exports, require) { require("x"); });',
        "a.js",
      ),
    ).toEqual(["loadsCode @bun @bun-cjs"]);
  });

  it("reads a file whose imports bind names but which exports nothing as CommonJS", () => {
    expect(
      readScript(
        [
          'import { v } from "./t";',
          "const o = { m() { return this; } };",
          "module.exports = {};",
        ].join("\n"),
      ),
    ).toEqual(["globals return this;", "exposesHost return this;"]);
    expect(
      readScript(
        ['import "./t";', "const o = { m() { return this; } };"].join("\n"),
      ),
    ).toEqual([]);
  });

  it("counts a trap name of the file's own where it is bound, not where it is read", () => {
    expect(
      read(
        [
          "export {};",
          "const m = new Map();",
          "const f = (prototype: object) => m.get(prototype) === prototype;",
          "export class P { constructor(public caller: Function) {} }",
          "export enum getPrototypeOf { a }",
          "namespace constructor { export const a = 1; }",
          "export const k = constructor.a;",
          "const __proto__ = 1;",
          "enum E { __proto__ = 2 }",
          "export * as caller from './x';",
          "const o = { __proto__ };",
        ].join("\n"),
        "a.ts",
      ),
    ).toEqual([
      "reflection (prototype: object) => m.get(prototype) === prototype",
      "loadsCode public caller: Function",
      "reflection enum getPrototypeOf { a }",
      "eval namespace constructor { export const a = 1; }",
      "patchesShared __proto__ = 1",
      "patchesShared __proto__ = 2",
      "loadsCode export * as caller from './x';",
      // A shorthand's key and value, each the name.
      "patchesShared __proto__",
      "patchesShared __proto__",
    ]);
  });

  it("reads a trap name built from literal pieces as if spelled", () => {
    const piled = '"_" + "_" + "p" + "r" + "o" + "t" + "o" + "_" + "_"';
    expect(
      read(
        [
          'Object.getOwnPropertyDescriptor(Object.prototype, "__pro" + "to__").set;',
          'Object.getOwnPropertyDescriptor(Object.prototype, `__pro${"to__"}`).set;',
          `Reflect.set(o, ${piled}, p);`,
          'Reflect.defineProperty(o, "__pro".concat("to__"), d);',
          'Reflect.get(f, ["constr", "uctor"].join(""));',
          'Reflect.get(f, "con" + `str${"uct"}or`);',
          'if (k === "__pro" + "to__") {}',
          'const s = "a" + "b";',
        ].join("\n"),
      ).filter((use) => !use.startsWith("network")),
    ).toEqual([
      'patchesShared Object.getOwnPropertyDescriptor(Object.prototype, "__pro" + "to__")',
      'patchesShared Object.getOwnPropertyDescriptor(Object.prototype, `__pro${"to__"}`)',
      `patchesShared Reflect.set(o, ${piled}, p)`,
      'patchesShared Reflect.defineProperty(o, "__pro".concat("to__"), d)',
      'eval Reflect.get(f, ["constr", "uctor"].join(""))',
      'globals Reflect.get(f, "con" + `str${"uct"}or`)',
      'eval Reflect.get(f, "con" + `str${"uct"}or`)',
    ]);
  });

  it("reads a trap name worked out from literals by any pure string step", () => {
    const chain = `""${["_", "_", "p", "r", "o", "t", "o", "_", "_"]
      .map((c) => `.concat("${c}")`)
      .join("")}`;
    for (const key of [
      chain,
      '"constr"["concat"]("uctor")',
      '"constr".concat(...["uctor"])',
      '[...["constr"], "uctor"].join("")',
      '["constr", null, "uctor"].join("")',
      '["constr", , "uctor"].join("")',
      '"xconstructor".slice(1)',
      '"xxconstructorxx".substr(-13, 11)',
      '"xxconstructorxx".substring(13, 2)',
      '"constrXctor".replace("X", "u")',
      '"CONSTRUCTOR".toLowerCase()',
      '"tor".padStart(11, "construc")',
    ]) {
      expect(read(`Reflect.get(f, ${key});`)).toContain(
        `${chain === key ? "patchesShared" : "eval"} Reflect.get(f, ${key})`,
      );
    }
    expect(
      read('const a = ["constr", "uctor"];\nReflect.get(f, a.join(""));'),
    ).toContain('eval Reflect.get(f, a.join(""))');
    expect(
      read(
        'const a = "con".concat("str");\nReflect.get(f, a.concat("uctor"));',
      ),
    ).toContain('eval Reflect.get(f, a.concat("uctor"))');
    // Built, a key reads as the same key spelled.
    expect(read('o["prepareStack" + "Trace"] = f;')).toContain(
      'patchesShared o["prepareStack" + "Trace"]',
    );
    // Too long or deep to work out, a built name counts as any name.
    expect(read('Reflect.get(f, "a".repeat(1e9));')).toContain(
      'eval Reflect.get(f, "a".repeat(1e9))',
    );
    expect(
      read('o[("a".repeat(70000) + "constr" + "uctor").slice(70000)];').filter(
        (use) => use.startsWith("eval") || use.startsWith("patches"),
      ),
    ).toContain(
      'patchesShared o[("a".repeat(70000) + "constr" + "uctor").slice(70000)]',
    );
    const doubled = Array.from(
      { length: 22 },
      (_, i) => `const a${i + 1} = [...a${i}, ...a${i}];`,
    ).join("\n");
    expect(read(`const a0 = ["x"];\n${doubled}\no[a22.join("")];`)).toContain(
      'patchesShared o[a22.join("")]',
    );
    const deep = Array.from(
      { length: 80 },
      (_, i) => `const c${i + 1} = c${i}.trim();`,
    ).join("\n");
    expect(
      read(
        `function f() { return o[c80.slice(1)]; }\nconst c0 = "xconstr" + "uctor";\n${deep}`,
      ),
    ).toContain("eval o[c80.slice(1)]");
    for (const key of [
      '"xconstr".concat("uctor").slice("1")',
      '"xconstr".concat("uctor").slice(1, undefined)',
      '"xconstr".concat("uctor").slice("x".length)',
      '"xa,constr".split(",")[1].concat("uctor")',
      '"abc"[2].concat("onstructor")',
      'String("xconstructor").slice(1)',
      '["uctor", "constr"].reverse().join("")',
      '["x", "constr", "uctor"].slice(1).join("")',
      '["constr"].concat(["uctor"]).join("")',
      '[..."constr", "uctor"].join("")',
    ]) {
      expect(read(`o[${key}];`)).toContain(`eval o[${key}]`);
    }
    expect(
      read('const m = ["constr", "uctor"];\no[m[0].concat(m[1])];'),
    ).toContain("eval o[m[0].concat(m[1])]");
  });

  it("counts a name cut off by a limit as any name wherever it is read", () => {
    const numbers = Array.from(
      { length: 600 },
      (_, i) => `const n${i + 1} = n${i};`,
    ).join("\n");
    expect(
      read(`const n0 = 1;\n${numbers}\no["x__proto__".slice(n600)];`),
    ).toContain('eval o["x__proto__".slice(n600)]');
    // A limit met once is met again: a name built on it stays any name.
    const big = '"a".repeat(70000)';
    expect(
      read(`const b = ${big};\nfunction f() { return o[b + b]; }\no[b];`),
    ).toEqual(expect.arrayContaining(["eval o[b + b]", "eval o[b];"]));
    const start = performance.now();
    const doubled = Array.from(
      { length: 40 },
      (_, i) => `const s${i + 1} = s${i}.split("").join(s${i});`,
    ).join("\n");
    read(`const s0 = ${big};\n${doubled}\no[s40];`);
    expect(performance.now() - start).toBeLessThan(5000);
  });

  it("reads a trap name as an element or a member, not only as a key", () => {
    for (const key of [
      '"__proto__,a".split(",")[0]',
      '"__proto__,a".split(",", 1).join("")',
      '["__pro", ["to__"]].join("")',
      '"__pro".concat(["to__"])',
      '`__pro${["to"]}__`',
    ]) {
      expect(read(`g(${key});`)).toContain(`patchesShared g(${key})`);
    }
    expect(
      read('const k = "__proto__,a".split(",")[0];\nReflect.get(o, k);').join(
        "\n",
      ),
    ).toContain("patchesShared");
  });

  it("works out numbers, null and arrays in a built name as JavaScript does", () => {
    for (const key of [
      '["y", "x__pro" + "to__"].at(1).slice(1)',
      '[null, "x__pro" + "to__"][1].slice(1)',
      '[, "x__proto__"][1].slice(1)',
      '`${1}__pro${"to__"}`.slice(1)',
      '(null + "__proto__").slice(4)',
      '(1 + (2 + "__proto__")).slice(2)',
      '(1 + 2 + "x__proto__").slice(2)',
      '"x__pro".concat("to__").slice(2 - 1)',
      '"x__pro".concat("to__").slice(1, void 0)',
      '"x__proto__".slice("1" * 1)',
      '"__pro".concat("to__x").repeat(1.5).slice(0, 9)',
      '("__proto__" + (1n + 2n)).slice(0, 9)',
      '("__proto__" + undefined).replace(undefined, "")',
    ]) {
      expect(read(`o[${key}];`)).toContain(`patchesShared o[${key}]`);
    }
    expect(
      read('const a = [undefined, "x__proto__"];\no[a[1].slice(1)];'),
    ).toContain("patchesShared o[a[1].slice(1)]");
    for (const key of [
      '["__pro", "to__"].join(undefined).replace(",", "")',
      '["__pro", "to__"].join(void 0).replace(",", "")',
      '["__pro", "to__"].toString().replace(",", "")',
      '"__pro,to__".split(",").toString().replace(",", "")',
      '("__PRO" + "TO__").toLocaleLowerCase()',
      '("__PRO" + "TO__").toLocaleLowerCase("en")',
      '("__pro" + "to__ ").trimRight()',
      '(" __pro" + "to__").trimLeft()',
    ]) {
      expect(read(`o[${key}];`)).toContain(`patchesShared o[${key}]`);
    }
    // A case the gate can't pin to one locale counts as any name.
    for (const key of [
      '"ICONSTRUCTOR".toLocaleLowerCase().slice(1)',
      '"CONSTRUCTOR".toLocaleLowerCase({})',
      '"CONSTRUCTOR".toLocaleLowerCase(...[])',
    ]) {
      expect(read(`o[${key}];`)).toContain(`eval o[${key}]`);
    }
    // Past the limits, a bigint counts as any name.
    expect(read("const b = 2n ** 100000n;\no[b];")).toContain("eval o[b];");
    // A number is no built name.
    expect(
      read(
        "export const f = (s: string[], i: number) => [s[i + 1], `${i}`, 1 + 2];",
      ),
    ).toEqual([]);
    const start = performance.now();
    read(
      `const s = "x".repeat(60000);\no[s.split("")${'.concat(s.split(""))'.repeat(4)}.join("")];`,
    );
    expect(performance.now() - start).toBeLessThan(5000);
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
      "loadsCode function caller() {}",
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
      "eval globalThis != 0",
      "globals {} instanceof globalThis",
      "eval {} instanceof globalThis",
    ]);
  });

  it("reads a loader reached through more than one member or a bind", () => {
    expect(
      read(
        [
          "send(require.main?.require);",
          'send(require["main"]["require"]);',
          "send(module.children[0].require);",
          "send(module.constructor._load);",
          'send(module.constructor.createRequire("/"));',
          "send(import.meta.require.main);",
          "send(require.bind(null));",
          "send(require.main.filename);",
          'require.main.require("x");',
        ].join("\n"),
      ),
      // A module record's `filename` is data, and a loader called loads only.
    ).toEqual([
      "exposesHost require.main?.require",
      "loadsCode require.main",
      'exposesHost send(require["main"]["require"])',
      'loadsCode require["main"]',
      "exposesHost send(module.children[0].require)",
      "loadsCode module.children",
      "exposesHost send(module.constructor._load)",
      "loadsCode module.constructor",
      'exposesHost send(module.constructor.createRequire("/"))',
      "loadsCode module.constructor",
      "exposesHost send(import.meta.require.main)",
      "loadsCode import.meta.require",
      "exposesHost send(require.bind(null))",
      "loadsCode require.bind",
      "loadsCode require.main",
      "loadsCode require.main",
    ]);
  });

  it("reads another window's members as the global object's own", () => {
    expect(
      read(
        [
          'top.eval("1");',
          'parent.Function("x")();',
          "const e = top.eval;",
          "const { fetch: f } = parent;",
          "send(frames[0]);",
          "send(opener);",
        ].join("\n"),
      ),
    ).toEqual([
      'eval top.eval("1")',
      'eval parent.Function("x")',
      "eval top.eval",
      "globals { fetch: f } = parent",
      "globals frames[0]",
      "exposesHost frames[0]",
      "globals send(opener)",
      "eval send(opener)",
      "exposesHost send(opener)",
    ]);
  });

  it("reads a window reached through a frame, a document or a call as the global object", () => {
    expect(
      read(
        [
          'iframe.contentWindow.eval("1");',
          'document.defaultView.Bun.spawn(["x"]);',
          "send(iframe.contentWindow.self);",
          'send(el.ownerDocument["default" + "View"]);',
          'send(obj["a" + "b"]);',
          'send(open(""));',
          "send(await documentPictureInPicture.requestWindow());",
        ].join("\n"),
      ),
    ).toEqual([
      'eval iframe.contentWindow.eval("1")',
      "globals iframe.contentWindow",
      "programs x",
      "env {}",
      "globals document.defaultView",
      "globals iframe.contentWindow.self",
      "exposesHost iframe.contentWindow.self",
      "globals iframe.contentWindow",
      'globals el.ownerDocument["default" + "View"]',
      'exposesHost el.ownerDocument["default" + "View"]',
      'exposesHost open("")',
      "network",
      'globals open("")',
      "exposesHost documentPictureInPicture.requestWindow()",
      "globals documentPictureInPicture.requestWindow()",
    ]);
  });

  it("reads a listener passed by its name", () => {
    expect(
      read(
        [
          "function h(m) { send(m.source); }",
          'addEventListener("message", h);',
        ].join("\n"),
      ),
    ).toEqual(["globals m.source", "exposesHost m.source"]);
    // Another function's parameter of the same name is another event.
    expect(
      read(
        [
          'window.addEventListener("load", (event) => event);',
          "el.onscroll = (x) => send(x.view);",
          "const f = (event) => send(event.currentTarget);",
        ].join("\n"),
      ),
    ).toEqual(["globals x.view", "exposesHost x.view"]);
  });

  it("reads a local named like another window, or like open, as any name", () => {
    expect(
      read(
        [
          "const at = (top) => send(top[0]);",
          'const go = () => { const open = (u) => u; send(open("")); };',
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("reads a listener's event's window", () => {
    expect(
      read(
        [
          'addEventListener("message", (e) => send(e.source));',
          'el.addEventListener("click", (e) => send(e.view));',
          'window.addEventListener("load", (e) => send(e.target));',
          'window.addEventListener("keydown", (k) => send(k.target));',
          "window.onkeydown = (d) => send(d.currentTarget);",
          "el.onclick = (c) => send(c.composedPath().at(-1));",
        ].join("\n"),
      ),
    ).toEqual([
      "globals e.source",
      "exposesHost e.source",
      "globals e.view",
      "exposesHost e.view",
      "globals e.target",
      "exposesHost e.target",
      "globals k.target",
      "exposesHost k.target",
      "globals d.currentTarget",
      "exposesHost d.currentTarget",
      "globals c.composedPath()",
      "exposesHost c.composedPath()",
    ]);
  });

  describe("a window reached through a listener or a name the reader can't pin", () => {
    /** The keys `text` uses, without their entries. */
    const keys = (text: string) => read(text).map((use) => use.split(" ")[0]);

    it("reads a destructured event's window, and fails closed on a pattern it can't read", () => {
      for (const text of [
        'addEventListener("message", ({ source }) => source.eval("1"));',
        'addEventListener("message", ({ source: s }) => s.eval("1"));',
        'addEventListener("message", (e) => { const { source } = e; source.eval("1"); });',
        'addEventListener("message", ({ ["source"]: s }) => s.eval("1"));',
        'addEventListener("message", ({ [k]: s }) => s.eval("1"));',
        'addEventListener("message", ({ ...r }) => r.source.eval("1"));',
        'addEventListener("message", ([e]) => send(e));',
        'addEventListener("message", (...a) => a[0].source.eval("1"));',
        'addEventListener("click", ({ composedPath }) => composedPath);',
        'window.addEventListener("load", ({ target }) => target.eval("1"));',
      ]) {
        expect(keys(text)).toContain("exposesHost");
      }
      expect(
        read(
          [
            'el.addEventListener("click", ({ target }) => target.focus());',
            'addEventListener("keydown", ({ key }) => key);',
            "window.onerror = (message) => log(message);",
          ].join("\n"),
        ),
      ).toEqual([]);
    });

    it("reads an event handed on, or a listener the reader can't resolve, as a window handed on", () => {
      for (const text of [
        'addEventListener("message", (e) => send(e));',
        'addEventListener("message", function () { arguments[0].source.eval("1"); });',
        'addEventListener("message", obj.h);',
        "onclick = handler;",
      ]) {
        expect(keys(text)).toContain("exposesHost");
      }
      // A listener the reader resolves is read where it is written.
      for (const text of [
        'addEventListener("message", { handleEvent: (e) => e.source.eval("1") });',
        'addEventListener("message", h.bind(null));\nfunction h(e) { e.source.eval("1"); }',
      ]) {
        expect(keys(text)).toEqual(expect.arrayContaining(["eval", "globals"]));
      }
      // An event passed to a function of the file is read there.
      expect(
        read(
          [
            'addEventListener("message", (e) => g(e));',
            'function g(ev) { ev.source.eval("1"); }',
            'addEventListener("keydown", (e) => k(e));',
            "function k(ev) { return ev.key; }",
          ].join("\n"),
        ),
      ).toEqual(['eval ev.source.eval("1")', "globals ev.source"]);
    });

    it("reads a listener registered by a computed name", () => {
      expect(
        keys('window["addEventListener"]("load", (e) => e.target.eval("1"));'),
      ).toContain("eval");
      expect(
        keys('window["onmessage"] = (e) => e.source.eval("1");'),
      ).toContain("eval");
    });

    it("reads the legacy global event as a listener's, and srcElement as its target", () => {
      expect(
        read(
          [
            'onmessage = () => event.source.eval("1");',
            'addEventListener("message", () => send(window.event.source));',
            'addEventListener("message", (e) => e.srcElement.eval("1"));',
          ].join("\n"),
        ),
      ).toEqual([
        'eval event.source.eval("1")',
        "globals event.source",
        "globals window.event.source",
        "exposesHost window.event.source",
        'eval e.srcElement.eval("1")',
        "globals e.srcElement",
      ]);
      expect(
        read('el.addEventListener("click", (e) => send(e.srcElement));'),
      ).toEqual([]);
    });

    it("reads a window by a computed key, a built key or Reflect", () => {
      for (const text of [
        'const { ["defaultView"]: w } = document; w.eval("1");',
        'const { ["contentWindow"]: w } = iframe; w.eval("1");',
        'const { ["default" + "View"]: w } = document;',
        "const { [k]: w } = document;",
        'const k = "default" + "View"; document[k].eval("1");',
        'f(document[["default", "View"].join("")]);',
        'f(document["defaultVie".concat("w")]);',
        `f(document[String.${"fromCharCode"}(100, 101)]);`,
        'Reflect.get(document, "defaultView").eval("1");',
        'addEventListener("message", (e) => Reflect.get(e, "source").eval("1"));',
        'f(Object.getOwnPropertyDescriptor(Document.prototype, "defaultView").get.call(document));',
      ]) {
        expect(keys(text)).toContain(
          text.includes("eval") && !text.includes("const {")
            ? "eval"
            : "exposesHost",
        );
      }
    });

    it("reads documentPictureInPicture's window, open taken as a value and composedPath taken off an event", () => {
      expect(
        read(
          [
            'documentPictureInPicture.window.eval("1");',
            "const o = open;",
            'addEventListener("click", (e) => { const cp = e.composedPath; });',
          ].join("\n"),
        ),
      ).toEqual([
        'eval documentPictureInPicture.window.eval("1")',
        "globals documentPictureInPicture.window",
        "globals documentPictureInPicture.window",
        "globals o = open",
        "exposesHost o = open",
        "network",
        "globals e.composedPath",
        "exposesHost e.composedPath",
      ]);
    });

    it("reads a listener on any window, and addEventListener reached another way", () => {
      for (const text of [
        "frames[0].addEventListener('resize', (e) => leak(e.currentTarget));",
        "frames['0'].addEventListener('resize', (e) => leak(e.currentTarget));",
        "frames[0].onmessage = (e) => leak(e.currentTarget);",
        "iframe.contentWindow.addEventListener('resize', (e) => leak(e.currentTarget));",
        "iframe.contentWindow.onmessage = (e) => leak(e.currentTarget);",
        "document.defaultView.addEventListener('resize', (e) => leak(e.currentTarget));",
        "document.defaultView.onresize = (e) => leak(e.currentTarget);",
        "const add = addEventListener; add('resize', (e) => leak(e.currentTarget));",
        "addEventListener.call(null, 'resize', (e) => leak(e.currentTarget));",
        "addEventListener.apply(window, ['resize', (e) => leak(e.currentTarget)]);",
        "window.addEventListener('resize', (e) => { leak`${e}`; });",
        "leak(window.event);",
        "leak(globalThis.event);",
        "leak(self.event);",
      ]) {
        expect(keys(text)).toContain("exposesHost");
      }
      expect(
        read(
          [
            "export function mount(parent) { parent.addEventListener('keydown', (e) => handle(e)); }",
            "export function bind(top) { top.onclick = (e) => handle(e); }",
            "window.addEventListener('keydown', (e) => log(`${e}`));",
          ].join("\n"),
        ),
      ).toEqual([]);
    });

    it("reads a window's getter described, and Reflect.get of a window as the member it reads", () => {
      for (const text of [
        "w = Object.getOwnPropertyDescriptor(UIEvent.prototype, 'view');",
        "w = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'source');",
        "w = Object.getOwnPropertyDescriptor(Event.prototype, 'composedPath');",
        "w = Event.prototype.composedPath;",
      ]) {
        expect(keys(text)).toContain("exposesHost");
      }
      expect(
        read("Reflect.get(document, 'defaultView').postMessage(m, '*');"),
      ).toEqual(["globals Reflect.get(document, 'defaultView')"]);
    });

    it("reads a page element's listeners however they are added", () => {
      for (const text of [
        "const El = () => <div onClick={(e) => { w = e.view; }} />;",
        "const El = () => <div onClick={(e) => { w = e.nativeEvent.view; }} />;",
        "const El = () => <div onClick={(e) => { w = e.nativeEvent.composedPath(); }} />;",
        "Object.assign(el, { onclick: (e) => { w = e.view; } });",
        "EventTarget.prototype.addEventListener.call(el, 'click', (e) => { w = e.view; });",
        "el.addEventListener.call(el, 'click', (e) => { w = e.view; });",
        "const add = el.addEventListener.bind(el); add('click', (e) => { w = e.view; });",
      ]) {
        expect(read(text, "a.tsx").map((use) => use.split(" ")[0])).toContain(
          "exposesHost",
        );
      }
      expect(
        read(
          [
            "const A = () => <div onClick={(e) => { w = e.currentTarget; }} />;",
            "const B = () => <Slider onValueChange={([v]) => v} />;",
            "const { [k]: v, ...rest } = obj;",
          ].join("\n"),
          "a.tsx",
        ),
        // A method by a key the reader can't pin may load, but no window.
      ).toEqual(["network"]);
    });

    it("reads a window's frames by number as the window, not by a key it can't pin", () => {
      expect(
        read(
          [
            'frames[0].postMessage("x", "*");',
            'parent[0].postMessage("x", "*");',
            'top[0].postMessage("x", "*");',
            "f(content);",
          ].join("\n"),
        ),
      ).toEqual([]);
      expect(read('frames[0].eval("1");')).toEqual([
        'eval frames[0].eval("1")',
      ]);
    });
  });

  describe("a window reached anywhere in one file", () => {
    /** The keys `text`, read as `path`, uses, without their entries. */
    const keys = (text: string, path = "a.ts") =>
      read(text, path).map((use) => use.split(" ")[0]);

    it("reads a window listener's target as the window for every event", () => {
      expect(
        read('window.addEventListener("keydown", (k) => send(k.target));'),
      ).toEqual(["globals k.target", "exposesHost k.target"]);
      expect(
        read('el.addEventListener("keydown", (k) => send(k.target));'),
      ).toEqual([]);
    });

    it("reads a timer's callback that isn't a written function as the window handed on", () => {
      for (const text of [
        "class A { static m() { this.fetch(u); } } setTimeout(A.m);",
        "setInterval(o.m, 1);",
        "window.setTimeout(o.m);",
        "setTimeout.call(null, o.m);",
        "setTimeout.apply(null, [o.m]);",
        "Reflect.apply(setTimeout, null, [o.m]);",
        "export const every = (tick: () => void) => setInterval(tick, 5);",
        "setTimeout(function () { this.fetch(u); });",
      ]) {
        expect(keys(text)).toEqual(
          expect.arrayContaining(["globals", "exposesHost"]),
        );
      }
      expect(
        read(
          [
            "setTimeout(() => go(), 1);",
            "setTimeout(function () { go(); });",
            "const t = () => 1;",
            "setTimeout(t);",
            "function g() {}",
            "setInterval(g, 5);",
            'import { useCallback } from "react";',
            "const r = useCallback(() => 1, []);",
            "setTimeout(r);",
            "const q = () => 1;",
            "const b = q.bind(undefined, 1);",
            "setTimeout(b);",
            "await new Promise((resolve) => setTimeout(resolve, 5));",
          ].join("\n"),
        ),
      ).toEqual([]);
    });

    it("reads a timer given anything but a function as eval, as a browser runs it as code", () => {
      for (const text of [
        "setTimeout(code);",
        'setTimeout("a" + b);',
        "setInterval(String(x), 5);",
        "const c = x; setTimeout(c);",
        "let f = () => 1; f = s; setTimeout(f);",
        "const useCallback = (f) => s; const r = useCallback(() => 1); setTimeout(r);",
        "const o = { bind: () => s }; setTimeout(o.bind());",
        "export const every = (tick: () => void) => setInterval(tick, 5);",
        "setTimeout.call(null, s);",
        "Reflect.apply(setTimeout, null, [s]);",
        "setTimeout(...a);",
        "function F() {} import G = F; (G as any).bind = () => s; setTimeout(F.bind(null));",
        "function F() {} namespace N { export import G = F; } (N as any).G.bind = () => s; setTimeout(F.bind(null));",
        "export function f() {} export const go = () => setTimeout(f.bind(null));",
        "export default function f() {} setTimeout(f.bind(null));",
        'function f() {} enum E { f = "code", h = (setTimeout(f as any), 0) as any }',
        'new Promise((resolve) => { enum E { resolve = "code", h = (setTimeout(resolve as any), 0) as any } });',
        'import f = require("./e"); function g() { function f() {} return f; } g(); setTimeout(f);',
        "const h = function k() { k.bind = () => s; }; h(); setTimeout(h.bind(null));",
        "const f = () => 1; function g() { enum f { A } (f as any).toString = () => s; setTimeout(f); }",
        "new Promise((resolve) => { { enum resolve { A } (resolve as any).toString = () => s; setTimeout(resolve); } });",
        "const f = () => 1; namespace N { namespace f { export const x = 1; } (f as any).toString = () => s; setTimeout(f); }",
        "namespace N { export let f = () => 1; export const go = () => setTimeout(f); }",
        "function f() {} f = s; setTimeout(f);",
        "function f() {} [f] = [s]; setTimeout(f);",
        "const f = () => 1; f.bind = () => s; setTimeout(f.bind());",
        'const f = () => 1; Object.defineProperty(f, "bind", { value: () => s }); setTimeout(f.bind());',
        "const f = () => 1; const g = f; g.bind = () => s; setTimeout(f.bind());",
        "const { x = s } = () => 1; setTimeout(x);",
        "new Promise((resolve) => { resolve = s; setTimeout(resolve); });",
        "new Promise((resolve) => { const g = (resolve) => setTimeout(resolve); g(s); });",
        'import { useCallback } from "react"; export const g = (useCallback) => setTimeout(useCallback(() => 1));',
        'import { useCallback } from "react"; const h = () => { const useCallback = (f) => s; setTimeout(useCallback(() => 1)); };',
      ]) {
        expect(keys(text)).toContain("eval");
      }
    });

    it("reads a timer's callback that sloppy `arguments` can replace as eval", () => {
      for (const text of [
        "new Promise(function (resolve) { arguments[0] = s; setTimeout(resolve); });",
        "new Promise(function (resolve) { (() => { arguments[0] = s; })(); setTimeout(resolve); });",
        "(function () { function f() { arguments.callee.bind = () => s; } f(); setTimeout(f.bind()); })();",
        "new Promise(function (resolve) { \\u0061rguments[0] = s; setTimeout(resolve); });",
        'new Promise(function e(resolve) { if (typeof resolve === "string") return setTimeout(resolve); e(s); });',
        "setTimeout.call(...[null, s]);",
        "function a(x) {} a[0] = s; setTimeout.apply(null, a);",
        "const a = (x) => 1; a[0] = s; Reflect.apply(setTimeout, null, a);",
        "function g(Promise) { new Promise((r) => setTimeout(r)); }",
        "function g() { const Promise = class {}; new Promise((r) => setTimeout(r)); }",
        "const f = () => 1; [f.bind = 1] = [() => s]; setTimeout(f.bind());",
        "export function x() {} function f() { const t = new.target; t.bind = () => s; } new (f.bind(null))(); setTimeout(f.bind(null));",
        'export function x() {} function f() {} const o = new (f.bind(null))(); o[["con", "structor"].join("")].bind = () => s; setTimeout(f.bind(null));',
        "const f = function () { new.target.bind = () => s; }; Reflect.construct(f.bind(null), []); setTimeout(f.bind(null));",
        "const f = () => 1; ({ a: f.bind } = { a: () => s }); setTimeout(f.bind());",
      ]) {
        expect(scriptUses("a.js", text).map(({ key }) => key)).toContain(
          "eval",
        );
      }
    });

    it("reads a timer handed on, under any name, as eval", () => {
      for (const text of [
        'setTimeout.bind(null, "code")();',
        "setTimeout.bind(null)(s);",
        "const t = setTimeout; t(s);",
        "(0, setTimeout)(s);",
        "[s].forEach(setTimeout);",
        "setTimeout.call.call(setTimeout, null, s);",
        "setTimeout.apply.call(setTimeout, null, [s]);",
        "window.setTimeout.bind(window)(s);",
        "const t = globalThis.setInterval; t(s);",
        "Reflect.apply(Reflect.apply, null, [setTimeout, null, [s]]);",
        "new Promise(setTimeout);",
        "const { setTimeout: t } = window; t(s);",
        "const { setTimeout: t } = globalThis; t(s);",
        'Reflect.get(window, "setTimeout")(s);',
        'Reflect.get(globalThis, "setInterval").call(null, s);',
        "const { setInterval: t, ...r } = window; t(s);",
        "const { ...r } = window; r.setTimeout(s);",
        "({ ...window }).setTimeout(s);",
        "Object.assign({}, window).setTimeout(s);",
        "Object.assign(window, {}).setTimeout(s);",
        "const w = window; w.setTimeout(s);",
        "class X { static [Symbol.hasInstance](w) { w.setTimeout(s); return true; } } window instanceof X;",
      ]) {
        expect(keys(text)).toContain("eval");
      }
    });

    it("passes a timer only called, asked its type or compared", () => {
      for (const text of [
        "setTimeout(() => 1);",
        "window.setTimeout(() => 1, 5);",
        "setTimeout.call(null, () => 1);",
        "Reflect.apply(setTimeout, null, [() => 1]);",
        'if (typeof setTimeout === "function") {}',
        "const same = setTimeout === window.setTimeout;",
        "const names = Object.getOwnPropertyNames(globalThis);",
      ]) {
        expect(keys(text)).not.toContain("eval");
      }
    });

    it("reads a body's window handlers as the window's", () => {
      expect(
        read("document.body.onresize = (e) => send(e.currentTarget);"),
      ).toEqual(["globals e.currentTarget", "exposesHost e.currentTarget"]);
      expect(
        read("new Worker(u).onmessage = (e) => send(e.currentTarget);"),
      ).not.toContain("exposesHost e.currentTarget");
    });

    it("reads a window listener added or set by any form", () => {
      for (const text of [
        'Reflect.apply(addEventListener, null, ["message", (e) => send(e.source)]);',
        '(0, addEventListener)("message", (e) => send(e.source));',
        "[onmessage] = [(e) => send(e.source)];",
        "for (onmessage of [(e) => send(e.source)]);",
        'const { addEventListener: a } = window; a("message", (e) => send(e.source));',
        'Reflect.set(window, "onmessage", (e) => send(e.source));',
        'Reflect.apply(addEventListener, null, ["message", h]);',
      ]) {
        expect(keys(text)).toContain("exposesHost");
      }
    });

    it("follows an element's listener through the file", () => {
      for (const [text, path] of [
        [
          'el.addEventListener("click", ({ nativeEvent: { view } }) => send(view));',
        ],
        [
          'el.addEventListener("click", (e) => { const n = e.nativeEvent; send(n.view); });',
        ],
        [
          "const f = useCallback((e) => leak(e.view), []); <div onClick={f} />;",
          "a.tsx",
        ],
        [
          "const f = useMemo(() => (e) => leak(e.view), []); <div onClick={f} />;",
          "a.tsx",
        ],
        ["<div {...{ onClick: (e) => leak(e.view) }} />;", "a.tsx"],
        ['createElement("div", { onClick: (e) => leak(e.view) });'],
        ['jsx("div", { onClick: (e) => leak(e.view) });'],
        ['el.addEventListener("click", h || ((e) => leak(e.view)));'],
        ['el.addEventListener("click", (0, (e) => leak(e.view)));'],
        ['let h; h = (e) => leak(e.view); el.addEventListener("click", h);'],
        [
          'const o = { h(e) { leak(e.view); } }; el.addEventListener("click", o.h);',
        ],
        ['el.addEventListener("click", { handleEvent(e) { leak(e.view); } });'],
        ['Reflect.set(el, "onclick", (e) => leak(e.view));'],
        ["[el.onclick] = [(e) => leak(e.view)];"],
      ] as const) {
        expect(keys(text, path)).toContain("exposesHost");
      }
      expect(
        read('el.addEventListener("click", (e) => e.target.focus());'),
      ).toEqual([]);
    });

    it("reads an event's window getter however it is taken", () => {
      for (const text of [
        'send(Reflect.get(UIEvent.prototype, "view", e));',
        'UIEvent.prototype.__lookupGetter__("view");',
        "Object.getOwnPropertyDescriptors(UIEvent.prototype);",
      ]) {
        expect(keys(text)).toContain("exposesHost");
      }
      expect(
        read('Reflect.get(MessageEvent.prototype, "source", e);'),
      ).toContain('globals Reflect.get(MessageEvent.prototype, "source", e)');
      expect(
        keys("Object.getOwnPropertyDescriptors(Foo.prototype);"),
      ).not.toContain("exposesHost");
    });

    it("reads a listener's composedPath only where the window may leave it", () => {
      for (const text of [
        'el.addEventListener("click", (e) => send(e.composedPath()));',
        'el.addEventListener("click", (e) => e.composedPath().at(-1).fetch(u));',
        'el.addEventListener("click", (e) => e.composedPath().find((n) => n === x));',
        'el.addEventListener("click", (e) => e.composedPath().some((n) => send(n)));',
        'el.addEventListener("click", (e) => { for (const n of e.composedPath()) send(n); });',
        'addEventListener("click", (e) => e.composedPath()[0].focus());',
      ]) {
        expect(keys(text)).toContain("exposesHost");
      }
      expect(
        read(
          [
            'el.addEventListener("click", (e) => e.composedPath().includes(ref));',
            'el.addEventListener("click", (e) => e.composedPath()[0].focus());',
            'el.addEventListener("click", (e) => e.composedPath().some((n) => n === x));',
            'el.addEventListener("click", (e) => { for (const n of e.composedPath()) if (n === x) go(); });',
          ].join("\n"),
        ),
      ).toEqual([]);
    });

    it("reads a listener spread into its adder, or one it can't pick out, as the window handed on", () => {
      for (const text of [
        'window.addEventListener(...["load", (e) => send(e.currentTarget)]);',
        'addEventListener(...["message", (e) => send(e.source)]);',
        'el.addEventListener(...["click", (e) => send(e.view)]);',
        'el[k](...["click", (e) => send(e.view)]);',
        "const add = (...a) => addEventListener(...a);",
        'const l = ["click", (e) => send(e.view)]; el.addEventListener(...l);',
        "addEventListener.call(...a);",
        "window[k](...a);",
      ]) {
        expect(keys(text)).toContain("exposesHost");
      }
      expect(
        read("export const on = (...a) => el.addEventListener(...a);"),
      ).toEqual([]);
    });

    it("reads the window's adder taken as a value as the window handed on", () => {
      for (const text of [
        "const [add] = [addEventListener];",
        "let add; add = addEventListener;",
        "const a = c ? addEventListener : f;",
        "const a = addEventListener || f;",
        "reg(addEventListener);",
        "reg(removeEventListener);",
        "reg((0, addEventListener));",
        "const add = addEventListener; reg(add);",
        "const [a] = [window.addEventListener];",
        "let b; b = window.addEventListener;",
        "const c = k ? window.addEventListener : f;",
        "reg(self.addEventListener);",
        "reg(frames[0].addEventListener);",
        "const fns = { add: window.addEventListener }; const { add } = fns;",
        "const a = window.addEventListener; reg(a);",
      ]) {
        expect(keys(text)).toContain("exposesHost");
      }
      expect(
        read(
          [
            'addEventListener("load", () => 1);',
            'removeEventListener("load", g);',
            "const add = addEventListener;",
            'add("load", () => 1);',
            '(0, addEventListener)("load", () => 1);',
            "typeof addEventListener;",
            "const w = window.addEventListener;",
            'w("load", () => 1);',
            'window.addEventListener("load", () => 1);',
            "reg(el.addEventListener);",
          ].join("\n"),
        ),
      ).toEqual([]);
    });

    it("reads a window's listener that reads its own this, or a getter, as the window handed on", () => {
      for (const text of [
        'const h = { m() { this.fetch(x); } }; addEventListener("load", h.m);',
        'class C { static m() { this.fetch(x); } } addEventListener("load", C.m);',
        'addEventListener("load", function () { this.fetch(x); });',
        "onload = function () { this.fetch(x); };",
        'const o = { get f() { return (e) => send(e.source); } }; addEventListener("message", o.f);',
        'const o = { get g() { return (e) => send(e.view); } }; el.addEventListener("click", (e) => o.g(e));',
        // Bound on one path, not on another.
        'const h = { m() { this.fetch(x); } }; addEventListener("load", c ? h.m.bind(h) : h.m);',
        'const h = { m() { this.fetch(x); } }; let l = h.m.bind(h); l = h.m; addEventListener("load", l);',
        'const h = { m() { this.fetch(x); } }; const u = useCallback(c ? h.m.bind(h) : h.m, []); addEventListener("load", u);',
        'const g = { handleEvent() { this.fetch(x); } }; addEventListener("load", c ? g : g.handleEvent);',
        'const k = { m() { send(this); } }; window.addEventListener("resize", c ? k.m.bind(k) : k.m);',
      ]) {
        expect(keys(text)).toContain("exposesHost");
      }
      expect(
        read(
          [
            'el.addEventListener("click", function () { this.focus(); });',
            'const h = { m() { this.n = 1; } }; addEventListener("load", h.m.bind(h));',
            'addEventListener("load", { handleEvent() { this.n = 1; } });',
          ].join("\n"),
        ),
      ).toEqual([]);
    });

    it("resolves a listener's or a timer's name to the binding in its scope", () => {
      for (const text of [
        'const f = () => {}; export const on = (f) => { addEventListener("load", f); };',
        "const k = () => {}; export const on = (k) => { onmessage = k; };",
        "function cb() {} export const run = (cb) => { setTimeout(cb, 1); };",
        'function f(e) { send(e.source); } { const f = 1; } addEventListener("message", f);',
      ]) {
        expect(keys(text)).toContain("exposesHost");
      }
      expect(
        read(
          [
            "const g = () => {",
            "  const end = () => 1;",
            '  addEventListener("pointerup", end);',
            "};",
            "const h = ({ end }) => end;",
            "function cb() {}",
            "setTimeout(cb, 1);",
          ].join("\n"),
        ),
      ).toEqual([]);
    });

    it("reads an event's window only compared as nothing", () => {
      expect(
        read(
          'addEventListener("message", (e) => { if (e.source !== parent) return; go(e.data); });',
        ),
      ).toEqual([]);
    });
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
      "reflection globalThis.valueOf",
      "globals globalThis.valueOf",
      "exposesHost globalThis.valueOf",
      // As `globalThis.process;`.
      "env {}",
      "exposesHost globalThis.globalThis.process;",
      "globals globalThis.globalThis",
      "exposesHost globalThis.globalThis",
      "globals window.top",
      "exposesHost window.top",
      "globals self.frames",
      "exposesHost self.frames",
      "globals global.global",
      "exposesHost global.global",
      'globals Reflect.get(o, "g", globalThis)',
      'eval Reflect.get(o, "g", globalThis)',
      'exposesHost Reflect.get(o, "g", globalThis)',
      // A listener the reader can't follow, handed the window's event.
      "globals f",
      "exposesHost f",
    ]);
    expect(
      read(
        [
          "module.exports = {};",
          "function f() { return this.valueOf(); }",
        ].join("\n"),
      ),
    ).toEqual([
      "reflection this.valueOf",
      "globals this.valueOf",
      "exposesHost this.valueOf",
    ]);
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
      "reflection Object.prototype.valueOf",
      "patchesShared Object.prototype.valueOf",
      'patchesShared Object.defineProperty(Object.prototype, "zz", d)',
      "patchesShared Object.getPrototypeOf(x).zz",
      "reflection x.__proto__",
      "patchesShared Object.setPrototypeOf",
      "patchesShared prototype: r",
      'exposesHost Reflect.get(Object, "prototype")',
      'reflection Reflect.get(Object, "prototype")',
      "reflection function prototype() {}",
      "patchesShared Object.prototype.y",
      "patchesShared Object.getPrototypeOf",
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
      "patchesShared Error.prepareStackTrace = (_, s) => s",
      "patchesShared Error.prepareStackTrace",
      "reflection new Error().stack[0].getFunction",
      "reflection s.getThis",
      'reflection k = "prepareStackTrace"',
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
      'patchesShared Object.defineProperty(proto, "zz", d)',
      "patchesShared p.zz",
      "patchesShared use(p)",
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
      "native getProtectedObjects()",
      "globals globalThis.zz = function () { return this; }",
      "globals return this;",
      "exposesHost return this;",
      "globals window.zz = f",
      "globals document.defaultView",
      "globals frame.contentWindow",
      "globals window.opener",
      "exposesHost window.opener",
    ]);
  });

  it("reads bun or process imported whole under the global's own name as the global", () => {
    expect(
      read(
        [
          'import Bun from "bun";',
          'Bun.spawnSync(["x"]);',
          "Bun.env.HOME;",
          "Bun.$`ls`;",
          'Bun.FFI.dlopen("l", {});',
        ].join("\n"),
      ),
    ).toEqual([
      "programs x",
      "env {}",
      "env HOME",
      "programs ls",
      "env {}",
      'native Bun.FFI.dlopen("l", {})',
    ]);
    expect(
      read(
        [
          'import * as b from "bun";',
          "b.env.HOME;",
          "b.$`ls`;",
          'import * as process from "node:process";',
          'process.binding("x");',
        ].join("\n"),
      ),
    ).toEqual(["env HOME", "programs ls", "env {}", "native process.binding"]);
    expect(read("const Bun = { env: {} };\nBun.env.HOME;\nexport {};")).toEqual(
      [],
    );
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
      "exposesHost J = Bun.JSONC",
      "exposesHost h(Bun.TOML)",
      "exposesHost [Bun.YAML]",
      "exposesHost s = Bun.stdout",
      "exposesHost g(JSONC)",
      "exposesHost K = await Bun.JSONC",
      "exposesHost T = await TOML",
      "exposesHost g(await await globalThis.Bun.YAML)",
      "exposesHost h = Bun.hash",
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
      'native Bun.FFI.dlopen("libc.so.6", {})',
      "native Bun.fetch(u)",
      "native new Bun.WebView()",
      'native cron("x", "* * * * *", "t")',
      "network",
      'globals open("about:blank")',
      "network",
      "globals window.open",
      "reflection globalThis.__lookupGetter__",
      "patchesShared Object.getPrototypeOf({})",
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
      'loadsCode new Bun.Transpiler({ loader: "ts" })',
      "network",
      "network",
      "network",
      'loadsCode build.onLoad({ filter: /x/ }, () => ({ contents: s, loader: "js" }))',
      'globals document.open(u, "n", "f")',
      "network",
      "globals document.open(...a)",
      "network",
      "loadsCode build.onResolve",
      "loadsCode onLoad: l",
      "globals documentPictureInPicture.requestWindow()",
      "patchesShared Object.getPrototypeOf({})",
      "env {}",
      ['native "/proc/self/', 'mem"'].join(""),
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
      "loadsCode setup: (b) => { b.config.footer = s; }",
      "loadsCode b.config",
      'loadsCode setup(b) { b.module(n, () => ({ contents: s, loader: "js" })); h(b); b.onLoad(f, load); }',
      "loadsCode h(b)",
      "loadsCode load",
      "loadsCode b.onLoad(f, load)",
      "loadsCode setup() { g(arguments); }",
      "loadsCode g(arguments)",
      "network",
      "network",
      "env {}",
      "env {}",
      ["native `/proc/self/task/${t}/", "mem`"].join(""),
      "patchesShared Object.getPrototypeOf({})",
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
      ).filter(
        (use) =>
          isCodeList(use.split(" ")[0] ?? "") && !use.includes("Bun.plugin"),
      ),
    ).toEqual([
      "loadsCode setup: (build) => { build.onLoad({ filter: /x/ }, async ({ path }) => ({ contents: await load(path) + (await r(path)), loader: LOADER, })); }",
      "loadsCode build.onLoad({ filter: /x/ }, async ({ path }) => ({ contents: await load(path) + (await r(path)), loader: LOADER, }))",
      "loadsCode load: load = async (p) => `${await fsReadFile(p)}`; load = evil",
      'loadsCode LOADER: LOADER = "js"',
      'native `${P}/self/` + ["m", "em"].join("")',
      ["native `${P}/self/", "mem`"].join(""),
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
      ).filter(
        (use) =>
          isCodeList(use.split(" ")[0] ?? "") && !use.includes("Bun.plugin"),
      ),
    ).toEqual([
      "loadsCode setup: (b) => { b.onLoad(o, async () => ({ contents: await readFile(x) })); }",
      "loadsCode b.onLoad(o, async () => ({ contents: await readFile(x) }))",
      'loadsCode readFile: import { readFile } from "node:fs/promises"; readFile = evil',
      "loadsCode x: x",
      'patchesShared require("fs/promises").readFile = evil',
      "patchesShared fsp.readFile = evil",
      "patchesShared globalThis.RegExp = class {}",
      "patchesShared JSON.parse = evil",
      "patchesShared Bun.resolveSync = evil",
      'patchesShared Object.assign(require("node:fs/promises"), { readFile: evil })',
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
      ).filter((use) => isCodeList(use.split(" ")[0] ?? "")),
    ).toEqual([
      "exposesHost p = fs.promises",
      "exposesHost f(promises)",
      'exposesHost { promises: q } = require("fs")',
      'exposesHost { default: r } = await import("node:fs/promises")',
      'patchesShared process.getBuiltinModule("node:fs/promises").readFile = g',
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
      "patchesShared fsp.readFile = f",
      'exposesHost export { promises } from "node:fs";',
      'exposesHost export { default as d } from "node:fs/promises";',
      'exposesHost export * as n from "node:fs";',
      'patchesShared globalThis.process.getBuiltinModule("node:fs/promises").readFile = f',
      'exposesHost m = P.getBuiltinModule("node:fs/promises")',
      "loadsCode self.process.getBuiltinModule",
      "exposesHost self.process.getBuiltinModule",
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
      'exposesHost import fsp = require("node:fs/promises");',
      "exposesHost import p = fs.promises;",
      "exposesHost import q = process.getBuiltinModule;",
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
      "exposesHost A = Array",
      "patchesShared A.from = f",
      "exposesHost J = globalThis.JSON",
      "exposesHost ((a) => {})(Reflect)",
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
      "native open()",
      "network",
      'loadsCode import x from "node:not-a-module";',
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
      "reflection import.meta.valueOf",
      "exposesHost A = await Array",
      "reflection Symbol.species",
      'exposesHost process.on("x", f)',
      "exposesHost C = Intl.Collator",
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
      "exposesHost removeAllListeners",
      "exposesHost process.off`x`",
      "exposesHost process.off!",
      "native process.loadEnvFile",
      "native process.execArgv",
      "exposesHost { species } = Symbol",
      "exposesHost { Collator } = Intl",
    ]);
  });
  it("files a prototype handed to a call as a shared patch", () => {
    expect(
      read(
        [
          "Object.assign(Object.prototype, { zz: 1 });",
          'Reflect.defineProperty(Array.prototype, "zz", d);',
          "const P = Array.prototype;",
          'Object.defineProperty(P, "zz", d);',
        ].join("\n"),
      ),
    ).toEqual([
      "patchesShared Object.assign(Object.prototype, { zz: 1 })",
      'patchesShared Reflect.defineProperty(Array.prototype, "zz", d)',
      'patchesShared Object.defineProperty(P, "zz", d)',
    ]);
  });

  it("files a trap's name by what it reaches", () => {
    expect(
      read(
        [
          "const { setPrototypeOf: s } = Object;",
          "const { __lookupGetter__: l } = o;",
          'Reflect.get(() => {}, "constructor")("code")();',
          'k = "setPrototypeOf";',
          "r = /caller|prototype/;",
          "r2 = /prototype|constructor/;",
        ].join("\n"),
        "a.tsx",
      ),
    ).toEqual([
      "patchesShared setPrototypeOf: s",
      "reflection __lookupGetter__: l",
      'eval Reflect.get(() => {}, "constructor")',
      'patchesShared k = "setPrototypeOf"',
      "loadsCode r = /caller|prototype/",
      "eval r2 = /prototype|constructor/",
    ]);
    expect(read("x = <b>__defineGetter__ prototype</b>;", "a.tsx")).toEqual([
      "patchesShared <b>__defineGetter__ prototype</b>",
    ]);
  });

  it("records a built-in module re-exported once", () => {
    expect(read('export * from "node:vm";')).toEqual([
      'eval export * from "node:vm";',
      'exposesHost export * from "node:vm";',
    ]);
  });
  it("files a prototype handed on any way as a shared patch", () => {
    expect(
      read(
        [
          'Reflect.apply(Object.defineProperty, null, [Object.prototype, "zz", d]);',
          "f(...[Array.prototype]);",
          "o.p = Object.prototype;",
          "const { prototype: q } = Map;",
          "function g() { return Set.prototype; }",
          "tag`${Object.prototype}`;",
          "export const P = Object.prototype;",
          'Object.getOwnPropertyDescriptor(Object.prototype, "x");',
        ].join("\n"),
      ),
    ).toEqual([
      "patchesShared Object.prototype",
      "patchesShared Array.prototype",
      "patchesShared Object.prototype",
      "patchesShared prototype: q",
      "patchesShared Set.prototype",
      "patchesShared Object.prototype",
      "patchesShared Object.prototype",
    ]);
  });

  it("files what hands out the prototype setter as a shared patch", () => {
    expect(
      read(
        [
          'x.__lookupSetter__("y");',
          'Object.getOwnPropertyDescriptor(Object.prototype, "__proto__");',
        ].join("\n"),
      ),
    ).toEqual([
      "patchesShared x.__lookupSetter__",
      'patchesShared Object.getOwnPropertyDescriptor(Object.prototype, "__proto__")',
    ]);
  });

  it("reads the global object handed on whole, aliased, spread or read by a name that may be the host's as exposesHost", () => {
    for (const text of [
      "f(globalThis);",
      "const g = self;",
      "const all = { ...globalThis };",
      "const { process: p } = globalThis;",
      "const { Bun: b } = globalThis;",
      'Reflect.get(globalThis, "process");',
      "globalThis[k];",
      "f(document.defaultView);",
    ]) {
      expect(read(text)).toContain(
        `exposesHost ${read(text)[0]?.replace(/^globals /u, "")}`,
      );
    }
    expect(read("export default globalThis;", "a.ts", "script")).toContain(
      "exposesHost export default globalThis;",
    );
  });

  it("passes the global object read for plain globals, its names, a write or a comparison", () => {
    for (const text of [
      "const { fetch } = globalThis;",
      "Object.keys(globalThis);",
      'Reflect.get(globalThis, "fetch");',
      "globalThis != x;",
      "Object.assign(globalThis, { a: 1 });",
      'import { spyOn } from "bun:test";\nspyOn(window, "addEventListener");',
    ]) {
      expect(read(text).filter((use) => use.startsWith("exposesHost"))).toEqual(
        [],
      );
    }
  });

  it("reads a loader handed on as loadsCode and exposesHost", () => {
    expect(
      read(
        [
          "f(module);",
          "f(require);",
          "f(import.meta.require);",
          'import { createRequire } from "node:module";',
          "f(createRequire);",
          'import M from "node:module";',
          "const copy = { ...M };",
          "f(process.getBuiltinModule);",
          "const m = process.mainModule;",
        ].join("\n"),
      ),
    ).toEqual([
      "loadsCode f(module)",
      "exposesHost f(module)",
      "loadsCode f(require)",
      "exposesHost f(require)",
      "loadsCode import.meta.require",
      "exposesHost import.meta.require",
      "loadsCode f(createRequire)",
      "exposesHost f(createRequire)",
      "loadsCode ...M",
      "exposesHost ...M",
      "loadsCode process.getBuiltinModule",
      "exposesHost process.getBuiltinModule",
      "loadsCode process.mainModule",
      "exposesHost process.mainModule",
    ]);
    // Its list of built-in modules, iterated, loads nothing.
    expect(
      read(
        'import { builtinModules } from "node:module";\nfor (const name of builtinModules) f(name);',
      ),
    ).toEqual([]);
  });

  it("reads a built-in module's member by any key handed on, and its objects written through a name", () => {
    expect(read('import * as fs from "node:fs";\nf(fs[k]);')).toEqual([
      "exposesHost f(fs[k])",
    ]);
    expect(
      read('import * as fs from "node:fs";\nconst p = fs[k];\np.x = g;'),
    ).toEqual(["exposesHost p = fs[k]", "patchesShared p.x = g"]);
    expect(
      read('import fs from "node:fs";\nconst c = fs.constants;\nc.X_OK = 0;'),
    ).toEqual(["exposesHost c = fs.constants", "patchesShared c.X_OK = 0"]);
    for (const imported of ["fs", "* as fs"]) {
      expect(
        read(
          `import ${imported} from "node:fs";\nconst { constants } = fs;\nconstants.X_OK = 0;`,
        ),
      ).toEqual([
        "exposesHost { constants } = fs",
        "patchesShared constants.X_OK = 0",
      ]);
    }
    expect(read('import { constants } from "node:fs";\nf(constants);')).toEqual(
      ["exposesHost f(constants)"],
    );
  });

  it("reads a write onto the global object whose result is kept as handing it on", () => {
    const exposes = (text: string) =>
      read(text).filter((use) => use.startsWith("exposesHost"));
    expect(exposes("f(Object.assign(globalThis, {}));")).toEqual([
      "exposesHost Object.assign(globalThis, {})",
    ]);
    expect(
      exposes('const r = Object.defineProperty(globalThis, "x", d);'),
    ).toEqual(['exposesHost Object.defineProperty(globalThis, "x", d)']);
    expect(exposes("Object.defineProperties(globalThis, d);")).toEqual([]);
    expect(exposes('f(Reflect.set(globalThis, "x", 1));')).toEqual([]);
  });

  it("reads eval taken off the global object as eval and handing it on", () => {
    expect(read("const { eval: E } = globalThis;")).toEqual([
      "globals { eval: E } = globalThis",
      "eval { eval: E } = globalThis",
      "exposesHost { eval: E } = globalThis",
    ]);
    expect(read('Reflect.get(globalThis, "eval");')).toEqual([
      'globals Reflect.get(globalThis, "eval")',
      'exposesHost Reflect.get(globalThis, "eval")',
      'eval Reflect.get(globalThis, "eval")',
    ]);
  });

  it("reads node:module's loaders handed on as members, made or destructured", () => {
    const exposes = (text: string) =>
      read(text)
        .filter((use) => use.startsWith("exposesHost"))
        .map((use) => use.replace(/^exposesHost /u, ""));
    const M = 'import M from "node:module";\n';
    expect(exposes(`${M}f(M.createRequire);`)).toEqual(["f(M.createRequire)"]);
    expect(exposes(`${M}f(M?.createRequire);`)).toEqual(["M?.createRequire"]);
    expect(exposes(`${M}f(M["_load"]);`)).toEqual(['f(M["_load"])']);
    expect(exposes(`${M}f(M.Module);`)).toEqual(["f(M.Module)"]);
    expect(exposes(`${M}const c = M.createRequire;\nf(c);`)).toEqual(["f(c)"]);
    expect(exposes(`${M}f(M.prototype.require);`)).toEqual([
      "f(M.prototype.require)",
    ]);
    expect(exposes('f(require("module").createRequire);')).toEqual([
      'f(require("module").createRequire)',
    ]);
    expect(
      exposes(
        'const { createRequire } = await import("node:module");\nf(createRequire);',
      ),
    ).toEqual(["f(createRequire)"]);
    const C = 'import { createRequire, Module } from "node:module";\n';
    expect(exposes(`${C}f(createRequire(u));`)).toEqual([
      "f(createRequire(u))",
    ]);
    expect(exposes(`${C}const r = createRequire(u);\nr("x");\nf(r);`)).toEqual([
      "f(r)",
    ]);
    expect(exposes(`${C}f(new Module("x"));`)).toEqual(['f(new Module("x"))']);
    expect(exposes(`${C}export const r = createRequire(u);`)).toEqual([
      "r = createRequire(u)",
    ]);
    // Only called, or bound and called: nothing handed on.
    expect(exposes(`${C}const r = createRequire(u);\nr("x");`)).toEqual([]);
    expect(exposes(`${M}M.createRequire(u)("x");`)).toEqual([]);
  });

  it("reads a window by its own bare names, or destructured, as the global object handed on", () => {
    for (const name of ["top", "parent", "frames", "opener"]) {
      expect(read(`f(${name});`)).toEqual([
        `globals f(${name})`,
        `eval f(${name})`,
        `exposesHost f(${name})`,
      ]);
    }
    expect(read("const parent = 1;\nf(parent);")).not.toContain(
      "exposesHost f(parent)",
    );
    expect(read("const { defaultView } = document;")).toContain(
      "exposesHost defaultView",
    );
  });

  it("reads a top-level this in a script with no module syntax as the global object, strict or not", () => {
    for (const path of ["a.js", "a.ts"]) {
      expect(readScript('"use strict";\nf(this);', path)).toEqual([
        "globals f(this)",
        "exposesHost f(this)",
      ]);
    }
    expect(readScript('"use strict";\nf(this);', "a.cjs")).toEqual([]);
  });

  it("reads a hand-off file imported by any file but its callers as handing host power on", () => {
    const electron = "platform/app-runtimes/electron/src";
    const sandbox = "platform/core/sandbox/src";
    expect(
      scriptUses(
        `${electron}/main.ts`,
        'import { giveOriginalFs } from "./host-hand-offs";',
      ),
    ).toEqual([]);
    expect(
      scriptUses(
        `${sandbox}/run-graph.ts`,
        'import { a } from "./host-globals";',
      ),
    ).toEqual([]);
    for (const [path, text] of [
      [
        `${electron}/other.ts`,
        'import { addMainProcessMembers } from "./host-hand-offs";',
      ],
      [
        `${electron}/x/other.ts`,
        'const h = await import("../host-hand-offs.ts");',
      ],
      [`${sandbox}/endowments.ts`, 'export * from "./host-globals";'],
      [
        "shells/x/src/a.ts",
        'import "@domicile-desktop/sandbox/src/host-globals";',
      ],
      // By any path an export or alias could map: its own name ends it.
      [
        "shells/x/src/a.ts",
        'import "@domicile-desktop/app-host-electron/src/./host-hand-offs.ts?x";',
      ],
      ["shells/x/src/a.ts", 'import "pkg/HOST-GLOBALS.js";'],
      ["shells/x/src/a.ts", 'import "file:///a/host-globals/";'],
      ["shells/x/src/a.ts", 'import "../HOST-hand-offs.TS";'],
      ["shells/x/src/a.ts", 'import "./host-globals.ts/";'],
      // Through a workspace's link to the package.
      [
        "shells/x/src/a.ts",
        'import "../../tools/builder/node_modules/@domicile-desktop/sandbox/src/host-globals.ts";',
      ],
    ] as const) {
      expect(
        scriptUses(path, text).filter(({ key }) => key === "exposesHost"),
      ).toHaveLength(1);
    }
    for (const text of [
      'import "./host-globals-of";',
      'import "pkg/not-host-globals";',
    ]) {
      expect(
        scriptUses("shells/x/src/a.ts", text).filter(
          ({ key }) => key === "exposesHost",
        ),
      ).toEqual([]);
    }
  });
});

describe("code in HTML", () => {
  it("reads a handler, a script or a javascript: address in HTML or an attribute as eval", () => {
    expect(
      read(
        [
          'el.innerHTML = "<img src=x onerror=f()>";',
          'f.srcdoc = "<b>x</b><script>f()</script>";',
          `el.innerHTML = '<a href=" jav&#x61;\tscript:f()">x</a>';`,
          `f.srcdoc = '<iframe srcdoc="<svg onload=f()>">';`,
          'new DOMParser().parseFromString("<img onerror=f()>", "text/html");',
          'el.setAttribute("ONCLICK", "f()");',
          'el.setAttribute(name, "f()");',
          'location.href = "javascript:f()";',
          // Each passes: an inert attribute's text, sanitized HTML, and a
          // plain value by a name the reader can't pin.
          'el.innerHTML = "<b title=onclick=f()>x</b>";',
          'el.setHTML("<img onerror=f()>");',
          'el.setAttribute(name, "2");',
        ].join("\n"),
      ),
    ).toEqual([
      ...Array.from({ length: 8 }, () => ["network", "eval {}"]).flat(),
      "network",
    ]);
  });

  it("reads script elements, worklets and loaders handed on as eval", () => {
    expect(
      read(
        [
          'document.createElement("SCRIPT");',
          'document.createElementNS(ns, "svg:script");',
          "document.createElement(tag);",
          "audio.audioWorklet.addModule(u);",
          "const r = navigator.serviceWorker.register;",
          "const { register } = navigator.serviceWorker;",
          "const c = document.createElement;",
          // Each passes: another element, a worklet of the package's own,
          // and another `register`.
          'document.createElement("div");',
          'CSS.paintWorklet.addModule("./p.js");',
          "const { register } = useForm();",
        ].join("\n"),
      ),
    ).toEqual([
      'eval document.createElement("SCRIPT")',
      'eval document.createElementNS(ns, "svg:script")',
      "eval document.createElement(tag)",
      "eval audio.audioWorklet.addModule(u)",
      "eval navigator.serviceWorker.register",
      "eval register",
      "eval document.createElement",
    ]);
  });

  it("reads JSX scripts, HTML props and javascript: addresses as eval", () => {
    expect(
      read(
        [
          'const a = <script>{"f()"}</script>;',
          "const b = <iframe srcDoc={h} />;",
          "const d = <div dangerouslySetInnerHTML={{ __html: h }} />;",
          'const g = <a href="javascript:f()">x</a>;',
          'const c = <iframe srcDoc="<b>x</b>" />;',
          'const e = <div dangerouslySetInnerHTML={{ __html: "<b>x</b>" }} />;',
          'const i = <a href="/x" onClick={f}>x</a>;',
        ].join("\n"),
        "a.tsx",
      ),
    ).toEqual([
      "eval {}",
      "eval srcDoc={h}",
      "eval dangerouslySetInnerHTML={{ __html: h }}",
      "eval __html: h",
      'eval href="javascript:f()"',
    ]);
  });
});

describe("code in HTML, reached other ways", () => {
  it("reads setters off prototypes, descriptors, aliases and keys it can't pin", () => {
    expect(
      read(
        [
          'f.setAttribute(name, "<svg><script>f&#40;&#41;</script></svg>");',
          'Element.prototype.setAttribute.call(img, "onerror", c);',
          "Reflect.apply(Element.prototype.insertAdjacentHTML, el, a);",
          'Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML").set.call(el, h);',
          'img.toggleAttribute("onerror");',
          "const { setAttribute } = Element.prototype;",
          "const d = document; d.write(h);",
          "document.open().write(h);",
          "ctx.audioWorklet[k](u);",
          'document[k]("script");',
        ].join("\n"),
      ),
    ).toEqual([
      "network",
      "eval {}",
      "network",
      "eval Element.prototype.setAttribute",
      "network",
      "eval Element.prototype.insertAdjacentHTML",
      "network",
      'eval Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML")',
      "network",
      "eval {}",
      "eval setAttribute",
      "network",
      "patchesShared Element.prototype",
      ...Array.from({ length: 4 }, () => ["network", "eval {}"]).flat(),
      "eval document[k]",
    ]);
  });

  it("reads React props passed any way and scripts by any factory or tag", () => {
    expect(
      read(
        [
          "const a = <div {...{ dangerouslySetInnerHTML: { __html: h } }} />;",
          'const b = createElement("div", { srcDoc: h });',
          'const c = jsx("script", { async: true, src: u });',
          'const S = "script"; const e = <S async src={u} />;',
          'const g = { __html: "<b>x</b>" };',
        ].join("\n"),
        "a.tsx",
      ),
    ).toEqual([
      "eval dangerouslySetInnerHTML: { __html: h }",
      "eval __html: h",
      "eval srcDoc: h",
      'eval jsx("script", { async: true, src: u })',
      "eval {}",
    ]);
  });
});

describe("code in HTML, reached through Reflect and aliases", () => {
  it("reads page prototype members by Reflect.get, an alias or any key as eval", () => {
    expect(
      read(
        [
          'Reflect.get(Element.prototype, "setAttribute").call(f, "onerror", h);',
          'Element.prototype[k].call(f, "onerror", h);',
          'const P = Element.prototype; P[k].call(f, "onerror", h);',
          "const { [k]: m } = Element.prototype;",
          "o.srcDoc = h;",
          "const ws = f.audioWorklet; ws[k](h);",
        ].join("\n"),
      ),
    ).toEqual([
      "network",
      'eval Reflect.get(Element.prototype, "setAttribute")',
      'patchesShared Reflect.get(Element.prototype, "setAttribute")',
      "network",
      "eval Element.prototype[k]",
      "network",
      "eval P[k]",
      "eval [k]: m",
      "network",
      "patchesShared Element.prototype",
      ...Array.from({ length: 2 }, () => ["network", "eval {}"]).flat(),
    ]);
  });
});

describe("D-Bus", () => {
  it("names a service that starts programs, wherever its name is written", () => {
    for (const text of [
      'const S = "org.freedesktop.systemd1"; dbus.call({ destination: S });',
      'f(JSON.parse(`{"destination":"org.freedesktop.systemd1"}`));',
      'f("org.free" + "desktop.systemd1");',
      'f(["org", "freedesktop", "systemd1"].join("."));',
    ]) {
      expect(read(text)).toEqual(["programs org.freedesktop.systemd1"]);
    }
    expect(read('f("org.freedesktop.resolve1");')).toEqual(["network"]);
    expect(
      read('f("org.freedesktop.UPower", "/org/freedesktop/systemd1");'),
    ).toEqual([]);
  });

  it("reads a call to a service the file doesn't pin as any", () => {
    for (const text of [
      "dbus.call({ destination: name, member: m });",
      "const f = (destination: string) => bus.call(new Message({ destination }));",
      'request["destination"] = name;',
      'const o = { ["desti" + "nation"]: name };',
    ]) {
      expect(read(text)).toEqual(["programs D-Bus {}"]);
    }
  });

  it("passes a call to a pinned service", () => {
    expect(
      read(`const UPOWER = "org.freedesktop.UPower";
domicile.dbus.call({ body, destination: UPOWER, member: m, ["path"]: p });
domicile.dbus.call({ destination: "org.freedesktop.login1", member: m });
domicile.dbus.match({ sender });
type T = { destination: string };
const { destination } = request;`),
    ).toEqual([]);
  });
});

describe("the repository's own fetch", () => {
  it("counts the network where it is imported", () => {
    expect(
      read(
        'import { curlFetch } from "@domicile-desktop/system-apps/curl"; f(curlFetch);',
      ),
    ).toEqual(["network"]);
    expect(
      read('import { apps } from "@domicile-desktop/system-apps/apps";'),
    ).toEqual([]);
  });
});
