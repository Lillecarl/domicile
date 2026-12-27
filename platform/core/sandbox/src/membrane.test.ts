import { describe, expect, it } from "bun:test";
import { EventEmitter } from "node:events";

import { addFrozen, Membrane } from "./membrane";

const membraneWith = () => {
  const writes: string[] = [];
  const asItIs = new WeakSet<object>();
  addFrozen(asItIs, [Object.freeze(Object.create(null))]);
  // As lockdown's frozen intrinsics would be.
  for (const method of [
    Array.prototype.push,
    Map.prototype.get,
    Map.prototype.set,
    Reflect.set,
  ]) {
    asItIs.add(method);
  }
  return {
    membrane: new Membrane(asItIs, (name) => {
      writes.push(name);
    }),
    writes,
  };
};

describe("Membrane", () => {
  it("keeps each side's objects the same object across both ways", () => {
    const { membrane } = membraneWith();
    const host = { a: 1 };
    const own = class Own {};
    const wrapped = membrane.wrap(host);
    expect(wrapped).not.toBe(host);
    expect(membrane.wrap(host)).toBe(wrapped);
    expect(membrane.unwrap(wrapped)).toBe(host);
    expect(membrane.wrap(membrane.unwrap(own))).toBe(own);
  });

  it("checks writes to shared host objects, and what is read from them, but not to fresh ones", () => {
    const { membrane, writes } = membraneWith();
    const module = membrane.shared({ nested: { x: 1 } }, "mod") as {
      nested: { x: number };
      added?: number;
    };
    module.added = 1;
    module.nested.x = 2;
    const make = membrane.wrap(() => ({ fresh: 1 })) as () => {
      fresh: number;
    };
    make().fresh = 2;
    expect(writes).toEqual(["mod.added", "mod.nested.x"]);
  });

  it("checks the language's methods that change a shared object's data", () => {
    const { membrane, writes } = membraneWith();
    const shared = membrane.shared(
      { list: [1], map: new Map([["a", 1]]) },
      "mod",
    ) as { list: number[]; map: Map<string, number> };
    shared.list.push(2);
    shared.map.set("b", 2);
    expect(shared.map.get("a")).toBe(1);
    expect(writes).toEqual(["mod.list.1", "mod.list.length", "mod.map.set"]);
  });

  it("keeps instanceof across both sides, for a class of the compartment's on the host's", () => {
    const { membrane } = membraneWith();
    const Emitter = membrane.shared(
      EventEmitter,
      "events",
    ) as typeof EventEmitter;
    class Counter extends Emitter {
      count = 0;
    }
    const counter = new Counter();
    let heard: unknown;
    const state = { n: 1 };
    counter.on("x", (value: unknown) => {
      heard = value;
    });
    counter.emit("x", state);
    expect(counter instanceof Emitter).toBe(true);
    expect(counter instanceof Counter).toBe(true);
    class Other extends Emitter {}
    expect(new Other() instanceof Counter).toBe(false);
    expect(heard).toBe(state);
  });

  it("lets a class of the compartment's set up what a host class on it makes", () => {
    const { membrane, writes } = membraneWith();
    const Emitter = membrane.wrap(EventEmitter) as typeof EventEmitter;
    class Page extends Emitter {
      id = 7;
    }
    const HostPage = membrane.unwrap(Page) as typeof Page;
    class Main extends HostPage {
      state = "open";
    }

    const main = new Main();

    expect([main.id, main.state]).toEqual([7, "open"]);
    expect(main instanceof HostPage && main instanceof Main).toBe(true);
    expect(writes).toEqual([]);
  });

  it("gives promises as each side's own, of results wrapped", async () => {
    const { membrane } = membraneWith();
    const host = { a: 1 };
    const given = membrane.wrap(Promise.resolve(host)) as Promise<unknown>;
    expect(Reflect.getPrototypeOf(given)).toBe(Promise.prototype);
    expect(await given).toBe(membrane.wrap(host));
  });

  it("copies arrays for the host, and plain objects for native code", () => {
    const { membrane } = membraneWith();
    let seen: unknown;
    const javaScript = membrane.wrap((value: unknown) => {
      seen = value;
    }) as (value: unknown) => void;
    const plain = { a: 1 };
    javaScript(plain);
    expect(Array.isArray(seen)).toBe(false);
    expect(membrane.wrap(seen)).toBe(plain);
    javaScript([1, 2]);
    expect(Array.isArray(seen) && seen).toEqual([1, 2]);
    const native = membrane.wrap(Reflect.ownKeys) as (value: object) => unknown;
    expect(native({ b: 1 })).toEqual(["b"]);
  });

  it("gives the host a language function as a stand-in, so what it's called with reaches its checks", () => {
    const { membrane, writes } = membraneWith();
    const shared = membrane.shared({ list: [1] }, "mod");
    const call = (fn: unknown, ...args: unknown[]) =>
      Reflect.apply(fn as (...args: unknown[]) => unknown, undefined, args);
    const host = membrane.wrap(call) as typeof call;
    host(Reflect.set, shared, "added", 1);
    expect(writes).toEqual(["mod.added"]);
  });

  it("checks a write a shared object receives, and what a prototype holds", () => {
    const { membrane, writes } = membraneWith();
    class Kind {
      method() {
        return 1;
      }
    }
    const fresh = membrane.wrap(() => new Kind()) as () => Kind & {
      constructor: { prototype: Record<string, unknown> };
      __proto__: Record<string, unknown>;
    };
    const target = membrane.shared({}, "mod");
    Reflect.set(fresh(), "viaReceiver", 1, target);
    fresh().constructor.prototype.viaConstructor = 1;
    fresh().__proto__.viaProto = 1;
    expect(writes).toEqual([
      "mod.viaReceiver",
      "Kind.prototype.viaConstructor",
      "Kind.prototype.viaProto",
    ]);
  });

  it("checks a shared object's setter, however it's called", () => {
    const { membrane, writes } = membraneWith();
    let held = 0;
    const shared = membrane.shared(
      {
        set limit(value: number) {
          held = value;
        },
      },
      "mod",
    );
    const setter = Object.getOwnPropertyDescriptor(shared, "limit")?.set;
    setter?.call(shared, 5);
    setter?.call({}, 6);
    // A module's own setter changes what it holds, whatever it's called on.
    expect({ held, writes }).toEqual({
      held: 6,
      writes: ["mod.limit", "mod.limit"],
    });
  });

  it("checks what a host helper that writes its argument writes", () => {
    const { membrane, writes } = membraneWith();
    const extend = (target: Record<string, unknown>, from: object) =>
      Object.assign(target, from);
    membrane.writes(extend, 0, "[extend]");
    const shared = membrane.shared({}, "mod");
    (membrane.wrap(extend) as typeof extend)(
      shared as Record<string, unknown>,
      { a: 1 },
    );
    (membrane.wrap(extend) as typeof extend).call(
      undefined,
      shared as Record<string, unknown>,
      {},
    );
    expect(writes).toEqual(["mod.[extend]", "mod.[extend]"]);
  });

  it("checks what a host helper writes when it's called with new", () => {
    const { membrane, writes } = membraneWith();
    function extend(target: Record<string, unknown>, from: object) {
      Object.assign(target, from);
    }
    membrane.writes(extend, 0, "[extend]");
    const shared = membrane.shared({}, "mod");
    const wrapped = membrane.wrap(extend) as unknown as new (
      target: unknown,
      from: object,
    ) => object;
    new wrapped(shared, { a: 1 });
    Reflect.construct(wrapped, [shared, { b: 1 }], function Made() {
      // A constructor of the caller's own.
    });
    function language(this: unknown, target: Record<string, unknown>) {
      target.viaNew = 1;
    }
    membrane.asLanguage(language);
    new (membrane.wrap(language) as unknown as new (target: unknown) => object)(
      shared,
    );
    expect(writes).toEqual(["mod.[extend]", "mod.[extend]", "mod.viaNew"]);
  });

  it("makes what a language function makes with new on the prototype the compartment sees", () => {
    const { membrane } = membraneWith();
    function language() {
      return 1;
    }
    membrane.asLanguage(language);
    const wrapped = membrane.wrap(language) as new () => object;
    const made = new wrapped();
    expect({
      onRaw: made instanceof language,
      onSeen: made instanceof wrapped,
    }).toEqual({
      onRaw: false,
      onSeen: true,
    });
  });

  it("gives a promise of its own whatever its constructor makes", async () => {
    const { membrane } = membraneWith();
    const made = {};
    const promise = Promise.resolve(1) as Promise<number> & {
      constructor: unknown;
    };
    const species = function (executor: (...args: unknown[]) => void) {
      executor(
        () => undefined,
        () => undefined,
      );
      return made;
    } as unknown as { [Symbol.species]: unknown };
    species[Symbol.species] = species;
    promise.constructor = species;
    let given: unknown;
    (
      membrane.wrap((value: unknown) => {
        given = value;
      }) as (value: unknown) => void
    )(promise);
    expect(Reflect.getPrototypeOf(given as object)).toBe(Promise.prototype);
    expect(given).not.toBe(made);
    expect(await (given as Promise<unknown>)).toBe(1);
    expect(membrane.wrap(given)).toBe(promise);
  });

  it("gives the host copies of patterns, which come back as themselves", () => {
    const { membrane } = membraneWith();
    let seen: unknown[] = [];
    const keep = membrane.wrap((...values: unknown[]) => {
      seen = values;
    }) as (...values: unknown[]) => void;
    const pattern = /x/g;
    const date = new Date(5);
    keep(pattern, date);
    const [copy, dateCopy] = seen as [RegExp, Date];
    expect(copy).not.toBe(pattern);
    expect(copy.source).toBe("x");
    expect(dateCopy.getTime()).toBe(5);
    expect(membrane.wrap(copy)).toBe(pattern);
    expect(membrane.wrap(dateCopy)).toBe(date);
  });

  it("keeps a host function's members, its prototype's and its kind as the host's", () => {
    const { membrane } = membraneWith();
    const read = membrane.wrap(function read() {
      return 1;
    }) as object;
    const bare = membrane.wrap(() => 1) as object;
    const Kind = membrane.wrap(class Kind {}) as object;
    expect("prototype" in bare).toBe(false);
    expect(Object.hasOwn(bare, "prototype")).toBe(false);
    expect("prototype" in read).toBe(true);
    expect(Object.getOwnPropertyDescriptor(Kind, "prototype")?.writable).toBe(
      false,
    );
    expect(
      Object.prototype.toString.call(membrane.wrap(new Error("boom"))),
    ).toBe("[object Error]");
    expect(Object.prototype.toString.call(membrane.wrap(new Date(0)))).toBe(
      "[object Date]",
    );
  });

  it("gives a function that only reads what it's given the compartment's objects as they are", () => {
    const { membrane } = membraneWith();
    let seen: unknown;
    const show = (value: unknown) => {
      seen = value;
    };
    membrane.reads(show);
    const own = new Map([["a", 1]]);
    (membrane.wrap(show) as typeof show)(own);
    expect(seen).toBe(own);
  });
});
