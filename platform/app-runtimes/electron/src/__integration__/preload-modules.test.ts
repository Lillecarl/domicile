// What an app's page can use beyond ipcRenderer: a sandboxed preload's Node
// modules and globals, and the electron modules a page with Node has, run on
// the engine's own bootstrap.

import { describe, expect, it } from "bun:test";
import type { EventEmitter } from "node:events";
import { z } from "zod";
import { MODULES_CHANNEL } from "../electron/renderer-modules.ts";
import { allFromWire, toWire } from "../electron/wire-values.ts";
import type { Natives } from "./preload-bootstrap.ts";
import { runBootstrap } from "./preload-bootstrap.ts";

type NodeBuffer = typeof Buffer;

/** What a sandboxed preload is handed besides electron. */
const sandboxed = async () => {
  const got: {
    load: (name: string) => unknown;
    setImmediate: typeof setImmediate;
    clearImmediate: typeof clearImmediate;
    Buffer: NodeBuffer;
  }[] = [];
  await runBootstrap(
    (require, _process, _module, _exports, _global, set, clear, Bytes) => {
      got.push({
        Buffer: Bytes as NodeBuffer,
        clearImmediate: clear,
        load: require,
        setImmediate: set,
      });
    },
  );
  const [only] = got;
  if (only === undefined) {
    throw new Error("the bootstrap ran no preload");
  }
  return only;
};

describe("a sandboxed preload's timers", () => {
  it("runs a setImmediate with its arguments, and not one that was cleared", async () => {
    const { clearImmediate, load, setImmediate } = await sandboxed();
    const ran: unknown[] = [];
    clearImmediate(setImmediate(() => ran.push("cleared")));
    await new Promise<void>((resolve) => {
      setImmediate(
        (first: string, second: string) => {
          ran.push(first, second);
          resolve();
        },
        "a",
        "b",
      );
    });
    expect(ran).toEqual(["a", "b"]);
    const timers = z.record(z.string(), z.unknown()).parse(load("timers"));
    expect(timers.setImmediate).toBe(setImmediate);
    expect(typeof timers.setTimeout).toBe("function");
    expect(load("node:timers")).toBe(load("timers"));
  });
});

describe("a sandboxed preload's events", () => {
  const events = async () => {
    const { load } = await sandboxed();
    return load("events") as typeof EventEmitter & {
      EventEmitter: typeof EventEmitter;
      once: typeof import("node:events")["once"];
    };
  };

  it("is an EventEmitter that apps extend and override", async () => {
    const Events = await events();
    expect(Events.EventEmitter).toBe(Events);
    class Store extends Events {
      override emit(name: string, ...args: unknown[]) {
        return super.emit(`store-${name}`, ...args);
      }
    }
    const store = new Store();
    const heard: unknown[] = [];
    store.on("store-changed", function (this: unknown, value: unknown) {
      heard.push(this === store, value);
    });
    expect(store.emit("changed", 3)).toBe(true);
    expect(store.emit("other")).toBe(false);
    expect(heard).toEqual([true, 3]);
    // Its listeners are its own: an instance shows none of them.
    expect(Object.keys(new Events())).toEqual([]);
  });

  it("runs as a plain function, as older code calls it on its own object", async () => {
    const Events = await events();
    const old = Object.assign(new Events(), {
      start: Events as unknown as () => void,
    });
    old.start();
    const heard: unknown[] = [];
    old.once("a", (value) => heard.push(value));
    old.emit("a", 1);
    old.emit("a", 2);
    expect(heard).toEqual([1]);
    expect(old.listenerCount("a")).toBe(0);
  });

  it("throws a listener's error, and an error nothing listens for", async () => {
    const Events = await events();
    const emitter = new Events();
    emitter.on("a", () => {
      throw new Error("from the listener");
    });
    expect(() => emitter.emit("a")).toThrow("from the listener");
    expect(() => emitter.emit("error", new Error("unheard"))).toThrow(
      "unheard",
    );
  });

  it("removes a once listener by the function it was given", async () => {
    const Events = await events();
    const emitter = new Events();
    const listener = () => undefined;
    emitter.once("a", listener);
    emitter.removeListener("a", listener);
    expect(emitter.emit("a")).toBe(false);
  });

  it("waits for one event with once", async () => {
    const Events = await events();
    const emitter = new Events();
    const next = Events.once(emitter, "a");
    emitter.emit("a", 1, 2);
    expect(await next).toEqual([1, 2]);
    const failed = Events.once(emitter, "a");
    emitter.emit("error", new Error("gone"));
    await expect(failed).rejects.toThrow("gone");
  });
});

describe("a sandboxed preload's url", () => {
  it("parses and formats links as Node's does", async () => {
    const { load } = await sandboxed();
    const url = load("url") as typeof import("node:url");
    expect(new url.URL("b?c=1", "https://a.test/").href).toBe(
      "https://a.test/b?c=1",
    );
    expect(new url.URLSearchParams({ c: "1" }).toString()).toBe("c=1");
    expect(
      url.parse("https://a:b@example.com:81/path?x=1&x=2#top", true),
    ).toMatchObject({
      auth: "a:b",
      hash: "#top",
      host: "example.com:81",
      hostname: "example.com",
      href: "https://a:b@example.com:81/path?x=1&x=2#top",
      path: "/path?x=1&x=2",
      pathname: "/path",
      port: "81",
      protocol: "https:",
      query: { x: ["1", "2"] },
      search: "?x=1&x=2",
      slashes: true,
    });
    expect(url.parse("/only/a/path?q=1")).toMatchObject({
      host: null,
      path: "/only/a/path?q=1",
      pathname: "/only/a/path",
      protocol: null,
      query: "q=1",
    });
    expect(
      url.format({
        hostname: "example.com",
        pathname: "/a",
        protocol: "https",
        query: { b: "c d" },
        slashes: true,
      }),
    ).toBe("https://example.com/a?b=c%20d");
    expect(url.format(new URL("https://example.com/a"))).toBe(
      "https://example.com/a",
    );
    expect(url.resolve("https://example.com/a/b", "../c")).toBe(
      "https://example.com/c",
    );
    expect(url.resolve("/a/b", "c")).toBe("/a/c");
  });
});

describe("a sandboxed preload's Buffer", () => {
  const TEXT = "héllo ✓ 𝄞";

  it("reads and writes text in Node's encodings", async () => {
    const { Buffer: Bytes } = await sandboxed();
    for (const encoding of [
      "utf8",
      "hex",
      "base64",
      "base64url",
      "latin1",
      "ascii",
      "utf16le",
    ] as const) {
      const real = Buffer.from(TEXT);
      const text = real.toString(encoding);
      expect(Bytes.from(TEXT).toString(encoding)).toBe(text);
      expect([...Bytes.from(text, encoding)]).toEqual([
        ...Buffer.from(text, encoding),
      ]);
    }
    expect(Bytes.byteLength(TEXT)).toBe(Buffer.byteLength(TEXT));
    expect(() => Bytes.from("a", "rot13" as "utf8")).toThrow(
      "Unknown encoding: rot13",
    );
  });

  it("makes, joins, slices and compares as Node's does", async () => {
    const { Buffer: Bytes } = await sandboxed();
    const joined = Bytes.concat([Bytes.from([1, 2]), new Uint8Array([3])]);
    expect(joined instanceof Uint8Array).toBe(true);
    expect(Bytes.isBuffer(joined)).toBe(true);
    expect(Bytes.isBuffer(new Uint8Array(1))).toBe(false);
    // A slice shares the bytes, unlike a Uint8Array's.
    const slice = joined.slice(1);
    slice[0] = 9;
    expect([...joined]).toEqual([1, 9, 3]);
    expect(Bytes.isBuffer(slice)).toBe(true);
    expect([...Bytes.concat([joined, joined], 4)]).toEqual([1, 9, 3, 1]);
    expect([...Bytes.alloc(3, "ab")]).toEqual([97, 98, 97]);
    expect([...Bytes.alloc(2)]).toEqual([0, 0]);
    expect(joined.equals(new Uint8Array([1, 9, 3]))).toBe(true);
    expect(Bytes.compare(Bytes.from("a"), Bytes.from("b"))).toBe(-1);
    expect(JSON.stringify(slice)).toBe('{"type":"Buffer","data":[9,3]}');
    expect(joined.indexOf(Bytes.from([9, 3]))).toBe(1);
    expect(Bytes.from("hello").includes("ell")).toBe(true);
    const target = Bytes.alloc(4);
    expect(joined.copy(target, 1)).toBe(3);
    expect([...target]).toEqual([0, 1, 9, 3]);
    expect(target.write("hi", 2)).toBe(2);
    expect(target.toString("utf8", 2)).toBe("hi");
    const { buffer } = new Uint8Array([1, 2, 3, 4]);
    expect([...Bytes.from(buffer, 1, 2)]).toEqual([2, 3]);
  });

  it("reads and writes numbers as Node's does", async () => {
    const { Buffer: Bytes } = await sandboxed();
    const bytes = Bytes.alloc(8);
    const real = Buffer.alloc(8);
    for (const each of [bytes, real]) {
      expect(each.writeUInt32BE(0xde_ad_be_ef, 0)).toBe(4);
      expect(each.writeInt16LE(-2, 4)).toBe(6);
      expect(each.writeUInt8(7, 6)).toBe(7);
    }
    expect([...bytes]).toEqual([...real]);
    expect(bytes.readUInt32LE(0)).toBe(real.readUInt32LE(0));
    expect(bytes.readUint32BE(0)).toBe(0xde_ad_be_ef);
    expect(bytes.readInt16LE(4)).toBe(-2);
    expect(bytes.readDoubleBE(0)).toBe(real.readDoubleBE(0));
    expect(bytes.readBigUInt64LE(0)).toBe(real.readBigUInt64LE(0));
    expect(() => bytes.readUInt32LE(6)).toThrow(/bounds|range/i);
  });

  it("comes with none of Node's other modules, as in Electron", async () => {
    const { load } = await sandboxed();
    expect(() => load("fs")).toThrow("Cannot find module 'fs'");
  });
});

describe("a page's own scripts and files", () => {
  const module = async (natives: Natives, name: string) => {
    const got: unknown[] = [];
    const calls = await runBootstrap((require) => {
      got.push(z.record(z.string(), z.unknown()).parse(require("electron")));
    }, natives);
    const [electron] = got as Record<string, unknown>[];
    return { calls, module: electron?.[name] };
  };

  it("gives a file's path", async () => {
    const file = new File(["a"], "a.txt");
    const { module: webUtils } = await module(
      { getPathForFile: (given: unknown) => (given === file ? "/a.txt" : "") },
      "webUtils",
    );
    const { getPathForFile } = webUtils as {
      getPathForFile: (file: unknown) => string;
    };
    expect(getPathForFile(file)).toBe("/a.txt");
    expect(() => getPathForFile("a.txt")).toThrow("File");
  });

  it("answers a script while the preload still runs", async () => {
    let settle: ((id: number, ok: boolean, answer: string) => void) | undefined;
    const told: string[] = [];
    await runBootstrap(
      (require) => {
        const { webFrame } = z
          .object({
            webFrame: z.object({
              executeJavaScript: z.custom<(code: string) => Promise<unknown>>(
                (value) => typeof value === "function",
              ),
            }),
          })
          .parse(require("electron"));
        void webFrame
          .executeJavaScript("1 + 1")
          .then((answer) => told.push(`answered ${String(answer)}`));
      },
      {
        // As the engine does: it runs the script and answers at once.
        executeJavaScript: (id: number) => {
          settle?.(id, true, "2");
        },
        ready: (calls: { settle: typeof settle }) => {
          settle = calls.settle;
        },
      },
    );
    expect(told).toEqual(["answered 2"]);
  });

  it("runs script in the page's world, and in the app's own", async () => {
    const ran: unknown[][] = [];
    const { calls, module: webFrame } = await module(
      { executeJavaScript: (...args: unknown[]) => ran.push(args) },
      "webFrame",
    );
    const frame = webFrame as {
      executeJavaScript: (...args: unknown[]) => Promise<unknown>;
      executeJavaScriptInIsolatedWorld: (
        ...args: unknown[]
      ) => Promise<unknown>;
    };
    const heard: unknown[] = [];
    const page = frame.executeJavaScript("1 + 1", true, (...args: unknown[]) =>
      heard.push(args),
    );
    const own = frame.executeJavaScriptInIsolatedWorld(5, [
      { code: "a", url: "https://example.com/a.js" },
      { code: "b" },
    ]);
    const [[first], [second]] = ran as [[number], [number]];
    expect(ran).toEqual([
      [first, 0, ["1 + 1"], [""], true],
      [second, 5, ["a", "b"], ["https://example.com/a.js", ""], false],
    ]);
    calls.settle(first, true, "2");
    expect(await page).toBe(2);
    expect(heard).toEqual([[2, undefined]]);
    calls.settle(second, false, "The script threw");
    await expect(own).rejects.toThrow("The script threw");
  });
});

describe("what a preload sends and gets", () => {
  it("keeps the kinds of bytes and regular expressions a structured clone does", async () => {
    // The app's process, answering with what it got.
    const { electron } = await runBootstrap(null, {
      sendSync: (_channel: unknown, args: string) => {
        const [first] = allFromWire(JSON.parse(args) as unknown[]);
        return JSON.stringify(toWire(first));
      },
    });
    const { sendSync } = electron.ipcRenderer as {
      sendSync: (channel: string, value: unknown) => unknown;
    };
    const values = [
      new Uint8Array([1, 255]),
      new Float32Array([1.5, -2]),
      new Uint16Array([1, 256]).buffer,
      new DataView(new ArrayBuffer(3), 1),
      /no+pe/gi,
    ];

    expect(sendSync("echo", values)).toEqual(values);
  });
});

describe("electron in a page with Node", () => {
  const Shell = z.custom<Record<string, (...args: unknown[]) => unknown>>(
    (value) => typeof value === "object",
  );

  it("has shell and clipboard, which a sandboxed preload doesn't", async () => {
    const { electron } = await runBootstrap(null);
    expect(electron.shell).toBeObject();
    expect(electron.clipboard).toBeObject();
    await runBootstrap((require) => {
      expect(require("electron")).not.toHaveProperty("shell");
      expect(require("electron")).not.toHaveProperty("clipboard");
    });
  });

  it("asks the app's process for each call, and answers with its answer", async () => {
    const asked: unknown[][] = [];
    const calls = await runBootstrap(null, {
      invoke: (...args: unknown[]) => asked.push(args),
      sendSync: (...args: unknown[]) => {
        asked.push(args);
        return '"copied"';
      },
    });
    const shell = Shell.parse(calls.electron.shell);
    const clipboard = Shell.parse(calls.electron.clipboard);
    const opened = shell.openExternal?.("https://example.com", {
      activate: true,
    });
    const [[id]] = asked as [[number]];
    calls.settle(id, true, "null");
    await opened;
    expect(shell.beep?.()).toBeUndefined();
    expect(clipboard.readText?.()).toBe("copied");
    expect(asked).toEqual([
      [
        id,
        "$domicile:electron",
        '["shell","openExternal","https://example.com",{"activate":true}]',
      ],
      [expect.any(Number), "$domicile:electron", '["shell","beep"]'],
      ["$domicile:electron", '["clipboard","readText"]'],
    ]);
  });
});

describe("a sandboxed preload's process numbers", () => {
  it("gives the CPU it used since the last call, its heap and the kernel", async () => {
    const seconds = [1, 1.5, 3];
    const got: Record<string, () => unknown>[] = [];
    await runBootstrap(
      (_require, process) => {
        got.push(process as Record<string, () => unknown>);
      },
      {
        cpuSeconds: () => seconds.shift(),
        heapStatistics: () => [1, 2, 3, 4, 5, 6, 7, 8, false],
        systemVersion: () => "6.18.3",
      },
    );
    const [process] = got;
    expect(process?.getCPUUsage?.()).toEqual({
      cumulativeCPUUsage: 1,
      idleWakeupsPerSecond: 0,
      percentCPUUsage: 0,
    });
    await Bun.sleep(20);
    const used = z
      .object({
        cumulativeCPUUsage: z.literal(1.5),
        percentCPUUsage: z.number().positive(),
      })
      .parse(process?.getCPUUsage?.());
    // Half a second of CPU over at least the 20 ms slept.
    expect(used.percentCPUUsage).toBeLessThanOrEqual(2500);
    expect(process?.getHeapStatistics?.()).toEqual({
      doesZapGarbage: false,
      heapSizeLimit: 6,
      mallocedMemory: 7,
      peakMallocedMemory: 8,
      totalAvailableSize: 4,
      totalHeapSize: 1,
      totalHeapSizeExecutable: 2,
      totalPhysicalSize: 3,
      usedHeapSize: 5,
    });
    expect(process?.getSystemVersion?.()).toBe("6.18.3");
  });
});

describe("a preload's IPC values", () => {
  it("carries what a structured clone does, both ways", async () => {
    const values = {
      bigint: 12n,
      dates: [new Date(0), new Date(5)],
      error: new RangeError("too far"),
      map: new Map([["a", new Set([Number.NaN, undefined])]]),
      nothing: [undefined, null],
    };
    const got: unknown[] = [];
    // The app's own reading and writing of the wire, as the pages' other end.
    await runBootstrap(
      (require) => {
        const { ipcRenderer } = require("electron") as {
          ipcRenderer: { sendSync: (...args: unknown[]) => unknown };
        };
        got.push(
          ipcRenderer.sendSync("echo", values),
          ipcRenderer.sendSync("nothing"),
        );
      },
      {
        sendSync: (channel: string, args: string) => {
          const [first] = allFromWire(JSON.parse(args));
          expect(first).toEqual(channel === "echo" ? values : undefined);
          return JSON.stringify(toWire(first));
        },
      },
    );
    expect(got).toEqual([values, undefined]);
  });

  it("gives an object that looks like a tag as it is", async () => {
    const values = [
      { $domicileValue: ["x"] },
      { $domicileValue: ["map", 5] },
      { $domicileValue: ["error"] },
      { $domicileValue: ["bigint", "q"] },
      { $domicileValue: ["toString", {}] },
    ];
    const got: unknown[] = [];
    await runBootstrap(
      (require) => {
        const { ipcRenderer } = require("electron") as {
          ipcRenderer: { sendSync: (...args: unknown[]) => unknown };
        };
        got.push(ipcRenderer.sendSync("echo"));
      },
      { sendSync: () => JSON.stringify(values) },
    );
    expect(got).toEqual([values]);
  });

  it("can't name the channel shell and clipboard use", async () => {
    const sent: string[] = [];
    await runBootstrap(
      (require) => {
        const { ipcRenderer } = require("electron") as {
          ipcRenderer: Record<
            "invoke" | "sendSync",
            (...args: unknown[]) => unknown
          >;
        };
        for (const call of [ipcRenderer.invoke, ipcRenderer.sendSync]) {
          for (const channel of [MODULES_CHANNEL, [MODULES_CHANNEL]]) {
            expect(() => call(channel, "shell", "openPath", "/")).toThrow(
              "is not an app's channel",
            );
          }
        }
      },
      {
        invoke: (_id: number, channel: string) => sent.push(channel),
        sendSync: (channel: string) => {
          sent.push(channel);
          return "null";
        },
      },
    );
    expect(sent).toEqual([]);
  });
});
