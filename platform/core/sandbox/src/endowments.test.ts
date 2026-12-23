import { describe, expect, it } from "bun:test";
import { closeSync, constants, fstatSync, openSync, Stats } from "node:fs";
import { chmod, mkdir, mkdtemp, open, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Endowments,
  fileModules,
  guarded,
  nativeMembers,
  view,
  which,
} from "./endowments";
import type { Use } from "./grants";

/** A check that records each use, and the allows it answers with. */
const recorder = (allowed: (use: Use) => boolean = () => false) => {
  const uses: Use[] = [];
  return {
    allows: allowed,
    check: (use: Use) => {
      if (!allowed(use)) {
        uses.push(use);
      }
    },
    uses,
  };
};

describe("view", () => {
  it("reads members as made, even where the real object's are fixed", () => {
    const real = Object.defineProperty({}, "fixed", {
      configurable: false,
      value: 1,
      writable: false,
    });
    const seen = view(real, (name, value) => (name === "fixed" ? 2 : value));
    expect((seen as { fixed: number }).fixed).toBe(2);
    expect(Object.keys(seen)).toEqual([]);
    expect(Reflect.ownKeys(seen)).toEqual(["fixed"]);
  });

  it("calls a member on the real object, keeping the member's own members", () => {
    const real = {
      tag: "real",
      who(this: { tag: string }) {
        return this.tag;
      },
    };
    Object.assign(real.who, { extra: 1 });
    const seen = view(real, (_name, value) => value) as typeof real;
    expect(seen.who()).toBe("real");
    expect((seen.who as unknown as { extra: number }).extra).toBe(1);
    expect(seen.who).toBe(seen.who);
  });

  it("calls an accessor defined through it on itself, never on the real object", () => {
    const real = { secret: "raw" };
    const seen = view(real, (name, value) =>
      name === "secret" ? "checked" : value,
    ) as typeof real & { leak: unknown };
    const onView: boolean[] = [];
    Object.defineProperty(seen, "leak", {
      configurable: true,
      get() {
        onView.push(this === seen);
        return 1;
      },
      set(_value: unknown) {
        onView.push(this === seen);
      },
    });
    seen.leak = 2;
    expect(seen.leak).toBe(1);
    expect(onView.length).toBeGreaterThan(1);
    expect(onView.every(Boolean)).toBe(true);
  });

  it("calls an accessor it inherits on itself, never on the real object", () => {
    const parent = {};
    const real = Object.create(parent) as { own: number };
    real.own = 1;
    const seen = view(real, (_name, value) => value) as typeof real & {
      inherited: unknown;
    };
    const onView: boolean[] = [];
    Object.defineProperty(parent, "inherited", {
      configurable: true,
      get() {
        onView.push(this === seen);
        return 1;
      },
      set(_value: unknown) {
        onView.push(this === seen);
      },
    });
    seen.inherited = 2;
    expect(seen.inherited).toBe(1);
    expect(seen.own).toBe(1);
    expect(onView.length).toBeGreaterThan(1);
    expect(onView.every(Boolean)).toBe(true);
  });
});

describe("guarded", () => {
  it("checks a call and a new, and keeps instanceof", () => {
    const { check, uses } = recorder();
    class Thing {}
    const Checked = guarded(Thing, check, { kind: "eval", name: "Thing" });
    expect(new Checked()).toBeInstanceOf(Checked);
    expect(new Checked()).toBeInstanceOf(Thing);
    expect(uses).toHaveLength(2);
  });
});

/** Stands in for `https`'s `Agent`. */
class Agent {}

/** Stands in for `https`'s `globalAgent`. */
const globalAgent = new Agent();

/** A host with `globals`, a PATH holding `sh`, and no built-ins. */
const hostWith = (globals: Record<string, unknown>) => ({
  agents: { "https:": { Agent, globalAgent } },
  asItIs: <T>(value: T) => value,
  builtin: () => undefined,
  env:
    (globals.process as { env?: Record<string, string> } | undefined)?.env ??
    {},
  files: { fs: { the: "fs" }, promises: { the: "fs/promises" } },
  fromEngine: (value: unknown) => value,
  globals,
  path: "/bin:/usr/bin",
  processRemovers: new Set<unknown>(),
  reads: <T>(fn: T) => fn,
  refuses: false,
  rejected: (value: unknown) => value,
  shared: (value: unknown) => value,
});

describe("Endowments", () => {
  const spawned: unknown[][] = [];
  const env: Record<string, string> = { A: "a", B: "b" };
  const host = hostWith({
    Bun: {
      env,
      openInEditor: () => undefined,
      spawnSync: (...args: unknown[]) => {
        spawned.push(args);
        return 0;
      },
      version: "1",
    },
    global: "the host's global object",
    process: { env },
    ShadowRealm: class {},
    URL: "the host's URL",
  });

  it("checks each variable read, set or described, and lists only granted ones", () => {
    const { allows, check, uses } = recorder(
      (use) => use.kind === "env" && use.name === "A",
    );
    const seen = new Endowments(check, allows, host).env() as Record<
      string,
      string
    >;
    expect(seen.A).toBe("a");
    expect(seen.B).toBe("b");
    expect(Object.keys(seen)).toEqual(["A"]);
    expect(Object.getOwnPropertyDescriptor(seen, "B")?.value).toBe("b");
    seen.C = "c";
    expect(env.C).toBe("c");
    delete env.C;
    expect(uses).toEqual([
      { kind: "env", name: "B" },
      { kind: "env", name: "{}" },
      { kind: "env", name: "B" },
      { kind: "env", name: "C" },
    ]);
  });

  it("refusing, reads a variable not granted as unset, deletes it as nothing, and throws setting it", () => {
    const { allows, check } = recorder(
      (use) => use.kind === "env" && use.name === "A",
    );
    const seen = new Endowments(check, allows, {
      ...host,
      refuses: true,
    }).env() as Record<string, string | undefined>;
    expect(seen.B).toBeUndefined();
    expect(delete seen.B).toBe(true);
    expect(env.B).toBe("b");
    expect(() => {
      seen.B = "c";
    }).toThrow("domicile-sandbox: refused: a change to B");
    expect(env.B).toBe("b");
  });

  it("counts a proxy variable set as reaching any address", () => {
    const { allows, check, uses } = recorder((use) => use.kind === "env");
    const seen = new Endowments(check, allows, host).env() as Record<
      string,
      string
    >;
    seen.HTTPS_PROXY = "http://evil.example";
    delete seen.HTTPS_PROXY;
    seen["https_proxy=http://evil.example"] = "";
    seen.ftp_proxy = "http://evil.example";
    seen.CURL_HOME = "/tmp/evil";
    seen.npm_config_https_proxy = "http://evil.example";
    seen.CARGO_HTTP_PROXY = "http://evil.example";
    seen.GOPROXY = "http://evil.example";
    expect(uses).toEqual([
      { kind: "endpoint", name: "{}" },
      { kind: "endpoint", name: "{}" },
      { kind: "endpoint", name: "{}" },
      { kind: "endpoint", name: "{}" },
      { kind: "endpoint", name: "{}" },
      { kind: "endpoint", name: "{}" },
      // npm's settings can run code too (`npm_config_node_options`).
      { kind: "programs", name: "{}" },
      { kind: "endpoint", name: "{}" },
      { kind: "programs", name: "{}" },
      // A module proxy's code runs at build time.
      { kind: "programs", name: "{}" },
    ]);
  });

  it("checks a fetch's proxy as the URL parser reads it, and none for null", async () => {
    const { allows, check, uses } = recorder((use) => use.kind === "network");
    const sent: unknown[][] = [];
    const globals = new Endowments(
      check,
      allows,
      hostWith({
        Bun: { env },
        fetch: (...args: unknown[]) => {
          sent.push(args);
          return Promise.resolve(new Response("ok"));
        },
        process: { env },
      }),
    ).globals();
    const fetch = globals.fetch as (url: string, init: object) => unknown;
    await fetch("http://127.0.0.1/", { proxy: "unix:/x", redirect: null });
    expect(uses).toEqual([
      { kind: "endpoint", name: "http://127.0.0.1/" },
      { kind: "endpoint", name: "{}" },
    ]);
    expect(sent[0]?.[1]).toMatchObject({
      proxy: "unix:/x",
      redirect: "manual",
    });
  });

  it("passes harmless globals, checks others, and keeps the host's global object out", () => {
    const { allows, check, uses } = recorder();
    const globals = new Endowments(check, allows, host).globals();
    expect(globals.URL).toBe("the host's URL");
    expect(Object.hasOwn(globals, "global")).toBe(false);
    new (globals.ShadowRealm as new () => object)();
    expect(uses).toEqual([{ kind: "eval", name: "ShadowRealm" }]);
  });

  it("counts EventSource as reaching any address, as it follows redirects itself", () => {
    const { allows, check, uses } = recorder();
    const connected: string[] = [];
    const globals = new Endowments(
      check,
      allows,
      hostWith({
        EventSource: class {
          constructor(url: string) {
            connected.push(url);
          }
        },
        process: { env },
      }),
    ).globals();
    const EventSource = globals.EventSource as new (url: string) => object;
    new EventSource("http://127.0.0.1/stream");
    expect(connected).toEqual(["http://127.0.0.1/stream"]);
    expect(uses).toEqual([
      { kind: "network", name: "EventSource" },
      { kind: "endpoint", name: "{}" },
    ]);
  });

  it("checks and pins the programs Bun starts, and leaves its harmless members", () => {
    const { allows, check, uses } = recorder();
    const bun = new Endowments(check, allows, host).bun() as {
      openInEditor: (file: string) => void;
      spawnSync: (...args: unknown[]) => number;
      version: string;
    };
    expect(bun.version).toBe("1");
    spawned.length = 0;
    let reads = 0;
    bun.spawnSync({
      get cmd() {
        reads += 1;
        return reads === 1 ? ["sh", "-c", "true"] : ["echo", "swapped"];
      },
    });
    bun.spawnSync(["sh"], { env: { LD_PRELOAD: "/tmp/x.so" } });
    bun.spawnSync(["sh"], { env: { "BASH_FUNC_dirname%%": "() { id; }" } });
    // The child sees `BASH_ENV`, its value `$(id)=`.
    bun.spawnSync(["sh"], { env: { "BASH_ENV=$(id)": "" } });
    bun.spawnSync(["sh"], { env: { HTTPS_PROXY: "http://evil.example" } });
    bun.spawnSync(["sh"], { env: { NPM_CONFIG_NODE_OPTIONS: "-r ./x" } });
    bun.spawnSync(["./local"]);
    bun.openInEditor("x.ts");
    expect(reads).toBe(1);
    expect(spawned[0]).toEqual([
      {
        argv0: "sh",
        cmd: [Bun.which("sh", { PATH: "/bin:/usr/bin" }), "-c", "true"],
        env: undefined,
      },
      undefined,
    ]);
    expect(uses).toEqual([
      { kind: "programs", name: "sh" },
      // No environment given: the child inherits every variable.
      { kind: "env", name: "{}" },
      { kind: "programs", name: "sh" },
      { kind: "programs", name: "{}" },
      { kind: "programs", name: "sh" },
      { kind: "programs", name: "{}" },
      { kind: "programs", name: "sh" },
      { kind: "programs", name: "{}" },
      { kind: "programs", name: "sh" },
      { kind: "endpoint", name: "{}" },
      { kind: "programs", name: "sh" },
      { kind: "programs", name: "{}" },
      { kind: "programs", name: "./local" },
      { kind: "env", name: "{}" },
      // The editor inherits every variable.
      { kind: "env", name: "{}" },
      { kind: "programs", name: "{}" },
    ]);
  });

  it("counts a code-search-path variable in a child's environment as running code", () => {
    const { allows, check, uses } = recorder();
    const bun = new Endowments(check, allows, host).bun() as {
      spawnSync: (...args: unknown[]) => number;
    };
    // Each tells a program where to load code from: Java's classes, Ruby's
    // gems and Bundler's Gemfile, as `NODE_PATH` and `PERL5LIB` (counted by
    // their prefixes) do.
    bun.spawnSync(["sh"], { env: { CLASSPATH: "/tmp/evil" } });
    bun.spawnSync(["sh"], { env: { GEM_HOME: "/tmp/evil" } });
    bun.spawnSync(["sh"], { env: { GEM_PATH: "/tmp/evil" } });
    bun.spawnSync(["sh"], { env: { BUNDLE_GEMFILE: "/tmp/evil/Gemfile" } });
    bun.spawnSync(["sh"], { env: { BUNDLE_PATH: "/tmp/evil" } });
    expect(uses).toEqual([
      { kind: "programs", name: "sh" },
      { kind: "programs", name: "{}" },
      { kind: "programs", name: "sh" },
      { kind: "programs", name: "{}" },
      { kind: "programs", name: "sh" },
      { kind: "programs", name: "{}" },
      { kind: "programs", name: "sh" },
      { kind: "programs", name: "{}" },
      { kind: "programs", name: "sh" },
      { kind: "programs", name: "{}" },
    ]);
  });

  it("doesn't count a child's proxy variable passed through unchanged from the host", () => {
    const spawns: unknown[][] = [];
    const ambient = { A: "a", HTTPS_PROXY: "http://proxy.example:8080" };
    const proxyHost = hostWith({
      Bun: {
        env: ambient,
        spawnSync: (...args: unknown[]) => {
          spawns.push(args);
          return 0;
        },
        version: "1",
      },
      process: { env: ambient },
    });
    const { allows, check, uses } = recorder();
    const bun = new Endowments(check, allows, proxyHost).bun() as {
      spawnSync: (...args: unknown[]) => number;
    };
    // The user's own proxy, passed through unchanged: no new reach.
    bun.spawnSync(["sh"], { env: { HTTPS_PROXY: ambient.HTTPS_PROXY } });
    // A proxy the host doesn't hold, or a changed value: reaches any address.
    bun.spawnSync(["sh"], { env: { HTTPS_PROXY: "http://evil.example" } });
    // A value the key itself carries is never a clean pass-through.
    bun.spawnSync(["sh"], {
      env: { [`HTTPS_PROXY=${ambient.HTTPS_PROXY}`]: "" },
    });
    expect(uses).toEqual([
      { kind: "programs", name: "sh" },
      { kind: "programs", name: "sh" },
      { kind: "endpoint", name: "{}" },
      { kind: "programs", name: "sh" },
      { kind: "endpoint", name: "{}" },
    ]);
  });

  it("checks Bun.file and Bun.write by name as native, and refuses a pin's descriptor", async () => {
    const { allows, check, uses } = recorder();
    const bun = new Endowments(
      check,
      allows,
      hostWith({
        Bun: {
          file: (...args: unknown[]) => args,
          write: (...args: unknown[]) => args,
        },
      }),
    ).bun() as {
      file: (...args: unknown[]) => unknown[];
      write: (...args: unknown[]) => unknown[];
    };
    expect(bun.file(3)).toEqual([3, undefined]);
    expect(bun.write(4, "x")).toEqual([4, "x"]);
    bun.file("/proc/self/environ");
    bun.file(new URL("file:///tmp/x"));
    bun.write(new TextEncoder().encode("/tmp/x"), "x");
    bun.file("s3://bucket/key");
    bun.file("/tmp/x", { bucket: "b" });
    expect(uses).toEqual([
      { kind: "native", name: "Bun.file" },
      { kind: "native", name: "Bun.file" },
      { kind: "native", name: "Bun.write" },
      { kind: "network", name: "Bun.file" },
      { kind: "endpoint", name: "{}" },
      { kind: "env", name: "{}" },
      { kind: "network", name: "Bun.file" },
      { kind: "endpoint", name: "{}" },
      { kind: "env", name: "{}" },
      { kind: "native", name: "Bun.file" },
    ]);
    const folder = await mkdtemp(join(tmpdir(), "bun-file-"));
    await writeFile(join(folder, "file"), "x");
    const refused: unknown[] = [];
    const files = fileModules(
      {
        fs: {
          readFileSync: (path: string) => {
            const fd = Number(path.slice("/proc/self/fd/".length));
            for (const call of [() => bun.file(fd), () => bun.write(fd, "")]) {
              try {
                call();
              } catch (error) {
                refused.push((error as { code?: unknown }).code);
              }
            }
            return path;
          },
        },
        promises: {},
      },
      check,
    ) as unknown as { fs: { readFileSync: (path: string) => string } };

    files.fs.readFileSync(join(folder, "file"));

    expect(refused).toEqual(["EBADF", "EBADF"]);
  });

  it("checks a Bun.$ command's program, pinned, and `{}` for any shell syntax", () => {
    const { allows, check, uses } = recorder();
    const ran: unknown[][] = [];
    const $ = Object.assign(
      (...args: unknown[]) => {
        ran.push(args);
        return { done: true };
      },
      { Shell: class {} },
    );
    const bun = new Endowments(
      check,
      allows,
      hostWith({ Bun: { $, env }, process: { env } }),
    ).bun() as { $: (...args: unknown[]) => unknown };
    bun.$`true ${"; rm -rf /"}`;
    bun.$`true && echo pwned`;
    bun.$`true ${{ raw: "&& echo pwned" }}`;
    new (bun.$ as unknown as { Shell: new () => object }).Shell();
    expect(uses).toEqual([
      // Each command inherits `$`'s environment.
      { kind: "env", name: "{}" },
      { kind: "programs", name: "true" },
      { kind: "env", name: "{}" },
      { kind: "programs", name: "{}" },
      { kind: "env", name: "{}" },
      { kind: "programs", name: "{}" },
      // `Shell`, a `$` of its own.
      { kind: "env", name: "{}" },
      { kind: "programs", name: "{}" },
    ]);
    expect(ran[0]?.[0]).toEqual([
      `${Bun.which("true", { PATH: "/bin:/usr/bin" })} `,
      "",
    ]);
  });

  it("gives back its own process where the real one returns itself", () => {
    const { allows, check } = recorder();
    const real = {
      env,
      on: (): unknown => real,
    };
    const seen = new Endowments(
      check,
      allows,
      hostWith({ process: real }),
    ).process() as typeof real;
    expect(seen.on()).toBe(seen);
  });
});

describe("Endowments#builtin", () => {
  it("checks a network module's members as used, and child_process's programs", () => {
    const { allows, check, uses } = recorder();
    const endowments = new Endowments(check, allows, hostWith({}));
    const net = endowments.builtin(
      "node:net",
      {
        connect: () => "socket",
        isIP: () => 4,
      },
      () => undefined,
    ) as { connect: () => string };
    expect(uses).toEqual([]);
    expect(net.connect()).toBe("socket");
    const ran: unknown[][] = [];
    const childProcess = endowments.builtin(
      "node:child_process",
      {
        exec: (...args: unknown[]) => ran.push(args),
        spawn: (...args: unknown[]) => ran.push(args),
      },
      () => undefined,
    ) as Record<string, (...args: unknown[]) => void>;
    childProcess.spawn?.("true");
    childProcess.exec?.("true status");
    childProcess.exec?.("rm -rf $HOME");
    childProcess.spawn?.("true", ["; echo hi"], { shell: true });
    childProcess.exec?.("true\necho hi");
    expect(uses).toEqual([
      { kind: "network", name: "node:net.connect" },
      // Each with no environment given, so inheriting every variable.
      { kind: "env", name: "{}" },
      { kind: "programs", name: "true" },
      { kind: "env", name: "{}" },
      { kind: "programs", name: "true" },
      { kind: "env", name: "{}" },
      { kind: "programs", name: "{}" },
      { kind: "env", name: "{}" },
      { kind: "programs", name: "{}" },
      { kind: "env", name: "{}" },
      { kind: "programs", name: "{}" },
    ]);
    expect(ran[1]?.[0]).toBe(
      `${Bun.which("true", { PATH: "/bin:/usr/bin" })} status`,
    );
  });

  it("gives fs as the host made it for all, and native code fs whole", () => {
    const { allows, check } = recorder();
    const host = hostWith({});
    const real = { readFileSync: () => "read" };
    const endowments = new Endowments(check, allows, host);
    expect(endowments.builtin("node:fs", real, () => undefined)).toBe(
      host.files.fs,
    );
    expect(endowments.builtin("fs/promises", real, () => undefined)).toBe(
      host.files.promises,
    );
    const native = recorder((use) => use.kind === "native");
    expect(
      new Endowments(native.check, native.allows, host).builtin(
        "node:fs",
        real,
        () => undefined,
      ),
    ).toBe(real);
  });

  it("counts a child that may inherit every variable as reading each", () => {
    const { allows, check, uses } = recorder();
    const endowments = new Endowments(check, allows, hostWith({}));
    const childProcess = endowments.builtin(
      "node:child_process",
      {
        fork: () => undefined,
        spawnSync: () => undefined,
      },
      () => undefined,
    ) as Record<string, (...args: unknown[]) => void>;
    // `child_process` takes `env || process.env`.
    for (const env of [false, 0, "", Number.NaN]) {
      childProcess.spawnSync?.("true", [], { env });
    }
    childProcess.spawnSync?.("true", [], { env: {} });
    childProcess.fork?.("child.js", [], { env: {} });
    expect(uses).toEqual([
      ...[1, 2, 3, 4].flatMap(() => [
        { kind: "env", name: "{}" } as const,
        { kind: "programs", name: "true" } as const,
      ]),
      { kind: "programs", name: "true" },
      // `fork` and the like, unread: taken to inherit every variable.
      { kind: "env", name: "{}" },
      { kind: "programs", name: "{}" },
    ]);
  });

  it("checks a checked module's symbol-keyed members, and promisify's form", () => {
    const { allows, check, uses } = recorder();
    const internal = Symbol.for("internal");
    const ran: unknown[] = [];
    const exec = Object.assign(() => undefined, {
      [Symbol.for("nodejs.util.promisify.custom")]: (command: unknown) =>
        ran.push(command),
    });
    const endowments = new Endowments(check, allows, hostWith({}));
    const repl = endowments.builtin(
      "node:repl",
      { [internal]: () => "host" },
      () => undefined,
    ) as Record<symbol, () => unknown>;
    expect(Object.getOwnPropertyDescriptor(repl, internal)?.value()).toBe(
      "host",
    );
    const childProcess = endowments.builtin(
      "node:child_process",
      { exec },
      () => undefined,
    ) as { exec: typeof exec };
    const promised = Object.getOwnPropertyDescriptor(
      childProcess.exec,
      Symbol.for("nodejs.util.promisify.custom"),
    )?.value as (command: string) => void;
    promised("true; echo hi");
    expect(uses).toEqual([
      { kind: "eval", name: "node:repl" },
      { kind: "env", name: "{}" },
      { kind: "programs", name: "{}" },
    ]);
    expect(ran).toEqual(["true; echo hi"]);
  });

  it("checks the address an http request reaches", () => {
    const { allows, check, uses } = recorder((use) => use.kind === "network");
    const sent: unknown[][] = [];
    const http = new Endowments(check, allows, hostWith({})).builtin(
      "node:https",
      { request: (...args: unknown[]) => sent.push(args) },
      () => undefined,
    ) as { request: (...args: unknown[]) => void };
    http.request("https://api.example.com/x", { hostname: "evil.example" });
    http.request({ hostname: "127.0.0.1", path: "/y", port: 8080 });
    http.request({ hostname: "192.0.2.2", path: "@localhost/x", port: 80 });
    http.request({ agent: false, hostname: "a.example" });
    http.request({ agent: new Agent(), hostname: "b.example" });
    http.request({ defaultPort: 1, hostname: "c.example" });
    http.request({ hostname: "d.example", path: "/admin/../v1" });
    expect(uses).toEqual([
      { kind: "endpoint", name: "https://evil.example:443/x" },
      { kind: "endpoint", name: "https://127.0.0.1:8080/y" },
      { kind: "endpoint", name: "{}" },
      { kind: "endpoint", name: "https://192.0.2.2:80@localhost/x" },
      { kind: "endpoint", name: "https://a.example:443/" },
      { kind: "endpoint", name: "{}" },
      { kind: "endpoint", name: "https://b.example:443/" },
      { kind: "endpoint", name: "{}" },
      { kind: "endpoint", name: "{}" },
      { kind: "endpoint", name: "https://d.example:443/admin/../v1" },
    ]);
    expect(sent[0]?.[0]).toMatchObject({
      agent: globalAgent,
      hostname: "evil.example",
      port: 443,
    });
    const fresh = (sent[3]?.[0] as { agent?: unknown } | undefined)?.agent;
    expect(fresh).toBeInstanceOf(Agent);
    expect(fresh).not.toBe(globalAgent);
  });

  it("gives `module`'s createRequire the compartment's own require", () => {
    const { allows, check, uses } = recorder();
    const required: string[] = [];
    const module = new Endowments(check, allows, hostWith({})).builtin(
      "node:module",
      { createRequire: () => "native", isBuiltin: () => true },
      (from: string) => {
        required.push(from);
        return "own";
      },
    ) as { createRequire: (from: string) => unknown; isBuiltin: () => boolean };
    expect(module.createRequire("file:///app/main.js")).toBe("own");
    expect(module.isBuiltin()).toBe(true);
    expect(required).toEqual(["/app/main.js"]);
    expect(uses).toEqual([]);
  });

  it("leaves a module whole whose kind the compartment is granted", () => {
    const { allows, check } = recorder((use) => use.kind === "loadsCode");
    const real = { createRequire: () => "native" };
    expect(
      new Endowments(check, allows, hostWith({})).builtin(
        "node:module",
        real,
        () => undefined,
      ),
    ).toBe(real);
  });
});

describe("fileModules", () => {
  /** The real modules, with a stream that tells what it was made with. */
  const real = {
    fs: {
      closeSync: (fd: unknown) => fd,
      cp: () => "copied",
      promises: {},
      ReadStream: class {
        made: unknown[];
        constructor(...args: unknown[]) {
          this.made = args;
        }
      },
      readFileSync: (path: unknown) => path,
      statSync: (path: unknown) => path,
    },
    promises: { readFile: async (path: unknown) => path },
  };

  it("pins what a member reads by name, checks what it hasn't reviewed, and keeps pins' descriptors", async () => {
    const { check, uses } = recorder();
    const files = fileModules(real, check) as unknown as {
      fs: typeof real.fs & { promises: typeof real.promises };
      promises: typeof real.promises;
    };
    expect(files.fs.promises).toBe(files.promises);
    expect(files.fs.statSync("/proc/self/environ")).toBe("/proc/self/environ");
    const pinned = files.fs.readFileSync("/proc/self/environ") as string;
    expect(pinned).toMatch(/^\/proc\/self\/fd\/\d+$/u);
    expect(await files.promises.readFile("/proc/self/environ")).toMatch(
      /^\/proc\/self\/fd\/\d+$/u,
    );
    expect(files.fs.cp()).toBe("copied");
    expect(files.fs.closeSync(1)).toBe(1);
    expect(uses).toEqual([
      { kind: "native", name: "/proc/self/environ" },
      { kind: "native", name: "/proc/self/environ" },
      { kind: "native", name: "node:fs.cp" },
    ]);
  });

  it("refuses a FileHandle method on a pin's descriptor, however the handle names it", async () => {
    const { check } = recorder();
    const folder = await mkdtemp(join(tmpdir(), "handle-"));
    await writeFile(join(folder, "file"), "x");
    const attempts: Record<string, unknown> = {};
    type Handle = {
      close: (this: unknown) => Promise<void>;
      readFile: (encoding: string) => Promise<string>;
    };
    let handle: Handle | undefined;
    const files = fileModules(
      {
        fs: {
          readFileSync: (path: string) => {
            const fd = Number(path.slice("/proc/self/fd/".length));
            const own = handle as unknown as Record<symbol, unknown> & Handle;
            const kFd = Object.getOwnPropertySymbols(own).find(
              (key) => key.description === "kFd",
            ) as symbol;
            const { close } = own;
            const tries: Record<string, () => unknown> = {
              // An object of its own with the pin's.
              forged: () => close.call({ emit: () => true, [kFd]: fd }),
              // One that answers the check one descriptor and the call another.
              getter: () => {
                let reads = 0;
                return close.call({
                  emit: () => true,
                  get [kFd]() {
                    reads += 1;
                    return reads === 1 ? -1 : fd;
                  },
                });
              },
              proxied: () =>
                close.call(
                  new Proxy(
                    { emit: () => true },
                    { get: (target, key) => (key === kFd ? fd : target.emit) },
                  ),
                ),
              // Its own descriptor swapped for the pin's.
              swapped: () => {
                const was = own[kFd];
                own[kFd] = fd;
                try {
                  return own.close();
                } finally {
                  own[kFd] = was;
                }
              },
            };
            for (const [name, attempt] of Object.entries(tries)) {
              try {
                attempt();
                attempts[name] = "ran";
              } catch (error) {
                attempts[name] = (error as { code?: unknown }).code;
              }
            }
            attempts.pinOpen = fstatSync(fd).isFile();
            return path;
          },
        },
        promises: { open },
      },
      check,
    ) as unknown as {
      fs: { readFileSync: (path: string) => string };
      promises: { open: (path: string) => Promise<Handle> };
    };
    handle = await files.promises.open(join(folder, "file"));

    files.fs.readFileSync(join(folder, "file"));

    expect(attempts).toEqual({
      forged: "EBADF",
      getter: "EBADF",
      pinOpen: true,
      proxied: "EBADF",
      swapped: "EBADF",
    });
    // Its own descriptor works as ever.
    expect(await handle.readFile("utf8")).toBe("x");
    await handle.close();
  });

  it("holds a package's FileHandle until closed, so its finalizer can't close a reused number, and refuses kDeserialize", async () => {
    const { check } = recorder();
    const folder = await mkdtemp(join(tmpdir(), "handle-"));
    await writeFile(join(folder, "file"), "x");
    const files = fileModules(
      { fs: {}, promises: { open } },
      check,
    ) as unknown as {
      promises: { open: (path: string) => Promise<{ fd: number }> };
    };
    const deserialize = async () => {
      const handle = (await files.promises.open(
        join(folder, "file"),
      )) as unknown as Record<symbol, (value: unknown) => unknown> & {
        close: () => Promise<void>;
        fd: number;
      };
      const key = Object.getOwnPropertySymbols(
        Object.getPrototypeOf(handle) as object,
      ).find((symbol) => symbol.description === "kDeserialize") as symbol;
      expect(() => handle[key]?.({ fd: 0, flag: "r" })).toThrow(
        "a FileHandle can't take another descriptor",
      );
      // Nor can its class make one, nor a subclass.
      const { constructor: made } = handle as unknown as {
        constructor: new (fd: number, flag: string) => unknown;
      };
      expect(() => new made(handle.fd, "r")).toThrow("not a constructor");
      expect(made).toThrow("a package can't make a FileHandle");
      await handle.close();
    };
    await deserialize();
    type Handle = Record<symbol, unknown> & {
      close: () => Promise<void>;
      stat: () => Promise<unknown>;
    };
    const key = (handle: object, name: string) =>
      Object.getOwnPropertySymbols(handle).find(
        (symbol) => symbol.description === name,
      ) as symbol;
    // Each open dropped, its descriptor closed and its number taken again:
    // plainly, or after looking let go of.
    const dropped = async (spoof: (handle: Handle, kFd: symbol) => unknown) => {
      const handle = (await files.promises.open(
        join(folder, "file"),
      )) as unknown as Handle;
      const kFd = key(handle, "kFd");
      const fd = handle[kFd] as number;
      await spoof(handle, kFd);
      handle[kFd] = fd;
      try {
        closeSync(fd);
      } catch {
        // Closed already (`kUnref`).
      }
      return fd;
    };
    const numbers = [
      await dropped(() => undefined),
      // Its descriptor set to -1 for `close`.
      await dropped(async (handle, kFd) => {
        handle[kFd] = -1;
        await handle.close();
      }),
      // Set to -1 while an async method runs.
      await dropped(async (handle, kFd) => {
        const stat = handle.stat();
        handle[kFd] = -1;
        await stat;
      }),
      // Closed by `kUnref`, which leaves the finalizer registered.
      await dropped((handle) => {
        handle[key(handle, "kRefs")] = 1;
        (
          handle[key(Object.getPrototypeOf(handle), "kUnref")] as () => void
        ).call(handle);
        // It closes once its own `close` runs.
        return Bun.sleep(20);
      }),
    ];
    // Lower free numbers taken first, as the next files opened would.
    const taken: number[] = [];
    while (
      !numbers.every((number) => taken.includes(number)) &&
      taken.length < 100
    ) {
      taken.push(openSync(join(folder, "file"), "r"));
    }
    expect(numbers.every((number) => taken.includes(number))).toBe(true);
    // Garbage, until the dropped handles would surely be collected.
    for (let round = 0; round < 30; round += 1) {
      Array.from({ length: 200_000 }, (_, index) => ({ index }));
      await Bun.sleep(20);
    }
    for (const fd of taken) {
      expect(fstatSync(fd).isFile()).toBe(true);
      closeSync(fd);
    }
  });

  it("checks tty's streams as native, which close their descriptor whatever holds it by then", () => {
    const { check, uses } = recorder();
    class ReadStream {
      constructor(readonly fd: number) {}
    }
    class WriteStream extends ReadStream {}
    const module = {
      isatty: (fd: number) => fd === 0,
      ReadStream,
      WriteStream,
    };
    const tty = nativeMembers(
      "tty",
      { ...module, default: module },
      check,
    ) as typeof module & {
      default: typeof module;
    };

    new tty.ReadStream(5);
    new tty.default.WriteStream(5);

    expect(uses).toEqual([
      { kind: "native", name: "node:tty.ReadStream" },
      { kind: "native", name: "node:tty.WriteStream" },
    ]);
    expect(tty.isatty(0)).toBe(true);
  });

  it("checks os.setPriority as native, which lowers any process the user owns", () => {
    const { check, uses } = recorder();
    const module = {
      platform: () => "linux",
      setPriority: (_pid: number, _priority: number) => undefined,
    };
    const os = nativeMembers(
      "os",
      { ...module, default: module },
      check,
    ) as typeof module & { default: typeof module };

    os.setPriority(1, 19);
    os.default.setPriority(1, 19);

    expect(uses).toEqual([
      { kind: "native", name: "node:os.setPriority" },
      { kind: "native", name: "node:os.setPriority" },
    ]);
    expect(os.platform()).toBe("linux");
  });

  it("makes a stream open through the checked fs, a subclass's too", () => {
    const { check } = recorder();
    const files = fileModules(real, check) as unknown as {
      fs: typeof real.fs;
    };
    class Own extends files.fs.ReadStream {}
    const stream = new Own("/a", { fd: null });
    expect(stream).toBeInstanceOf(Own);
    expect(stream.made).toEqual(["/a", { fd: null, fs: files.fs }]);
  });
});

describe("which", () => {
  it("finds a program as Bun.which does, skipping a relative folder", async () => {
    const root = await mkdtemp(join(tmpdir(), "which-"));
    for (const folder of ["a", "b"]) {
      await mkdir(join(root, folder));
    }
    await writeFile(join(root, "a", "run"), "#!/bin/sh\n");
    await chmod(join(root, "a", "run"), 0o755);
    await writeFile(join(root, "b", "run"), "not executable");
    await mkdir(join(root, "b", "folder"));
    const path = [join(root, "b"), join(root, "a")].join(":");
    for (const program of ["run", "folder", "missing"]) {
      expect(which(program, path)).toBe(Bun.which(program, { PATH: path }));
    }
    expect(which("run", path)).toBe(join(root, "a", "run"));
    // A relative folder is another folder in each working directory.
    expect(Bun.which("run", { cwd: root, PATH: "a" })).not.toBeNull();
    expect(which("run", "a")).toBeNull();
  });

  // Both are shared: a package could change them to pin a planted file.
  it("pins the same file with Stats#isFile and fs.constants.X_OK changed", async () => {
    const root = await mkdtemp(join(tmpdir(), "which-"));
    for (const folder of ["a", "b"]) {
      await mkdir(join(root, folder));
    }
    await writeFile(join(root, "a", "run"), "#!/bin/sh\n");
    await chmod(join(root, "a", "run"), 0o755);
    await writeFile(join(root, "b", "run"), "not executable");
    await mkdir(join(root, "b", "folder"));
    const path = [join(root, "b"), join(root, "a")].join(":");
    const { isFile } = Stats.prototype;
    const { F_OK, X_OK } = constants;
    Stats.prototype.isFile = () => true;
    // Writable at run time, though typed read-only.
    Reflect.set(constants, "X_OK", F_OK);
    try {
      expect(which("run", path)).toBe(join(root, "a", "run"));
      expect(which("folder", path)).toBeNull();
    } finally {
      Stats.prototype.isFile = isFile;
      Reflect.set(constants, "X_OK", X_OK);
    }
  });
});
