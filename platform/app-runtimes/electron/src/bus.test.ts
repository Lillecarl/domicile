import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import type { MessageBus } from "dbus-next";

import { connectBus, keepOnBus, plainSockets } from "./bus.ts";
import { startFakeDesktopBus } from "./desktop-bus.fixture.ts";

describe("plainSockets", () => {
  it("opens each unix path as a plain socket, keeping every other address and parameter", () => {
    expect(
      plainSockets(
        "unix:path=/run/user/1/bus,guid=abc;unix:guid=d,path=/tmp/b;unix:abstract=/tmp/x;tcp:host=localhost,port=1",
      ),
    ).toBe(
      "unix:socket=/run/user/1/bus,guid=abc;unix:guid=d,socket=/tmp/b;unix:abstract=/tmp/x;tcp:host=localhost,port=1",
    );
  });
});

describe(keepOnBus, () => {
  let bus: Awaited<ReturnType<typeof startFakeDesktopBus>>;
  beforeAll(async () => {
    bus = await startFakeDesktopBus({ colorScheme: 0, contrast: 0 });
  });
  afterAll(() => bus.close());

  /**
   * A member whose joins `outcomes` settles in turn, with what it did and the
   * connection it joined last.
   */
  const member = (outcomes: readonly (() => Promise<void>)[]) => {
    const did: string[] = [];
    const joins: MessageBus[] = [];
    const all = Promise.withResolvers<void>();
    return {
      all: all.promise,
      did,
      join: (connection: MessageBus) => {
        const outcome = outcomes[joins.length];
        did.push("join");
        joins.push(connection);
        if (joins.length === outcomes.length) {
          all.resolve();
        }
        return outcome?.() ?? Promise.reject(new Error("test: joined again"));
      },
      joins,
      left: () => {
        did.push("left");
      },
    };
  };
  const joins = () => Promise.resolve();
  const fails = () => Promise.reject(new Error("no tray yet"));

  it("leaves each connection that ended or couldn't be used, and joins on another", async () => {
    const one = member([joins, fails, joins]);
    const { joined, stop } = keepOnBus(() => connectBus(bus.address), one);
    await joined;

    one.joins[0]?.disconnect();
    await one.all;

    expect(one.did).toEqual(["join", "left", "join", "left", "join"]);
    stop();
  });

  it("says why it couldn't join at first, and goes on trying", async () => {
    const one = member([fails, joins]);
    const { joined, stop } = keepOnBus(() => connectBus(bus.address), one);

    await expect(joined).rejects.toThrow("no tray yet");
    await one.all;

    expect(one.did).toEqual(["join", "left", "join"]);
    stop();
  });
});
