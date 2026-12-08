import { describe, expect, it } from "bun:test";
import { constants, Stats } from "node:fs";
import { chmod, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Endowments, guarded, view, which } from "./endowments";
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
  fromEngine: (value: unknown) => value,
  globals,
  ownFile: () => false,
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

  it("counts a proxy variable set as reaching any address", () => {
    const { allows, check, uses } = recorder((use) => use.kind === "env");
    const seen = new Endowments(check, allows, host).env() as Record<
      string,
      string
    >;
    seen.HTTPS_PROXY = "http://evil.example";
    delete seen.HTTPS_PROXY;
    expect(uses).toEqual([
      { kind: "endpoint", name: "{}" },
      { kind: "endpoint", name: "{}" },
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

  it("checks and pins the programs Bun starts, and leaves its harmless members", () => {
    const { allows, check, uses } = recorder();
    const bun = new Endowments(check, allows, host).bun() as {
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
    bun.spawnSync(["./local"]);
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
      { kind: "programs", name: "sh" },
      { kind: "programs", name: "{}" },
      { kind: "programs", name: "sh" },
      { kind: "programs", name: "{}" },
      { kind: "programs", name: "./local" },
    ]);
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
      { kind: "programs", name: "true" },
      { kind: "programs", name: "{}" },
      { kind: "programs", name: "{}" },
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
      { kind: "programs", name: "true" },
      { kind: "programs", name: "true" },
      { kind: "programs", name: "{}" },
      { kind: "programs", name: "{}" },
      { kind: "programs", name: "{}" },
    ]);
    expect(ran[1]?.[0]).toBe(
      `${Bun.which("true", { PATH: "/bin:/usr/bin" })} status`,
    );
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
