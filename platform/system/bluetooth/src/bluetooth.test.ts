import { describe, expect, it } from "bun:test";
import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import type {
  DbusBody,
  DbusCall,
  DbusMatch,
  DbusSignal,
  Listening,
  SystemError,
} from "@domicile-desktop/sdk/system";
import { Bus, Listened, SystemErrorKind } from "@domicile-desktop/sdk/system";
import { nameOwners } from "@domicile-desktop/test-support/recorded-requests";

import type { Bluetooth, BluetoothDesktop } from "./bluetooth";
import {
  connect,
  disconnect,
  forget,
  pair,
  setPowered,
  startDiscovery,
  stopDiscovery,
  watchBluetooth,
} from "./bluetooth";

const ADAPTER = "/org/bluez/hci0";
const HEADPHONES = "/org/bluez/hci0/dev_AC_80_0A_1B_2C_3D";
const MOUSE = "/org/bluez/hci0/dev_F4_73_35_4E_5F_60";
const SPEAKER = "/org/bluez/hci0/dev_10_94_97_2A_3B_4C";
const NAMELESS = "/org/bluez/hci0/dev_5E_11_22_33_44_55";

/** `ObjectManager.GetManagedObjects` as the compositor writes it, trimmed. */
const recorded = (powered: boolean, mouse: boolean): DbusBody => ({
  body: [
    {
      "/org/bluez": {
        "org.bluez.AgentManager1": {},
        "org.freedesktop.DBus.Introspectable": {},
      },
      [ADAPTER]: {
        "org.bluez.Adapter1": {
          Address: { signature: "s", value: "00:1A:7D:DA:71:13" },
          Discovering: { signature: "b", value: false },
          Powered: { signature: "b", value: powered },
        },
        "org.freedesktop.DBus.Properties": {},
      },
      [HEADPHONES]: {
        "org.bluez.Battery1": { Percentage: { signature: "y", value: 80 } },
        "org.bluez.Device1": {
          Adapter: { signature: "o", value: ADAPTER },
          Address: { signature: "s", value: "AC:80:0A:1B:2C:3D" },
          Alias: { signature: "s", value: "WH-1000XM4" },
          Connected: { signature: "b", value: true },
          Paired: { signature: "b", value: true },
        },
      },
      [MOUSE]: {
        "org.bluez.Device1": {
          Adapter: { signature: "o", value: ADAPTER },
          Address: { signature: "s", value: "F4:73:35:4E:5F:60" },
          Alias: { signature: "s", value: "MX Master 3" },
          Connected: { signature: "b", value: mouse },
          Paired: { signature: "b", value: true },
        },
      },
      [SPEAKER]: {
        "org.bluez.Device1": {
          Adapter: { signature: "o", value: ADAPTER },
          Address: { signature: "s", value: "10:94:97:2A:3B:4C" },
          Alias: { signature: "s", value: "Kitchen" },
          Connected: { signature: "b", value: false },
          Name: { signature: "s", value: "Kitchen" },
          Paired: { signature: "b", value: false },
        },
      },
      [NAMELESS]: {
        "org.bluez.Device1": {
          Adapter: { signature: "o", value: ADAPTER },
          Address: { signature: "s", value: "5E:11:22:33:44:55" },
          Alias: { signature: "s", value: "5E-11-22-33-44-55" },
          Connected: { signature: "b", value: false },
          Paired: { signature: "b", value: false },
        },
      },
    },
  ],
  signature: "a{oa{sa{sv}}}",
});

const SERVICE_UNKNOWN: SystemError = {
  kind: SystemErrorKind.Dbus,
  message:
    "org.freedesktop.DBus.Error.ServiceUnknown: The name is not activatable",
};

const properties = (iface: string, changed: object): DbusSignal => ({
  body: [iface, changed, []],
  interface: "org.freedesktop.DBus.Properties",
  member: "PropertiesChanged",
  path: MOUSE,
  sender: ":1.4",
  signature: "sa{sv}as",
});

/**
 * The system bus as the library sees it: each call answers the next of
 * `replies`, and the test sends signals to the match. A match fails with
 * `refused` when it is given.
 */
const fakeBus = (
  replies: Result<DbusBody, SystemError>[],
  refused?: SystemError,
) => {
  const calls: DbusCall[] = [];
  const matches: DbusMatch[] = [];
  const owners = nameOwners(Listened.Heard<DbusSignal>);
  const signals =
    Promise.withResolvers<
      ReadableStreamDefaultController<Listened<DbusSignal>>
    >();
  const ended = Promise.withResolvers<Result<"stopped", SystemError>>();
  const items = new ReadableStream<Listened<DbusSignal>>({
    start: (controller) => {
      signals.resolve(controller);
    },
  });
  const state = { stopped: 0 };
  return {
    break: async (error: SystemError) => {
      (await signals.promise).close();
      ended.resolve(Err(error));
    },
    calls,
    domicile: {
      dbus: {
        call: (call: DbusCall) => {
          calls.push(call);
          const reply = replies.shift();
          if (reply === undefined) {
            throw new Error(`test: no reply for ${call.member}`);
          } else {
            return Promise.resolve(reply);
          }
        },
        match: (match: DbusMatch) => {
          if (owners.is(match)) {
            return Promise.resolve(
              Ok<Listening<Listened<DbusSignal>>, SystemError>(
                owners.listening,
              ),
            );
          }
          matches.push(match);
          return Promise.resolve(
            refused === undefined
              ? Ok<Listening<Listened<DbusSignal>>, SystemError>({
                  ended: ended.promise,
                  items,
                  stop: () => {
                    state.stopped += 1;
                    signals.promise
                      .then((controller) => {
                        controller.close();
                        ended.resolve(Ok("stopped"));
                      })
                      .catch(() => {
                        /* the test fails on the missing report instead */
                      });
                  },
                })
              : Err<Listening<Listened<DbusSignal>>, SystemError>(refused),
          );
        },
      },
    },
    matches,
    /** Says the compositor restarted under the match. */
    miss: async () => {
      (await signals.promise).enqueue(Listened.Missed());
    },
    owners,
    send: async (signal: DbusSignal) => {
      (await signals.promise).enqueue(Listened.Heard(signal));
    },
    get stopped() {
      return state.stopped;
    },
  };
};

/** Short enough to wait for. */
const SOON = { retryMaxMs: 5, retryMs: 5 };

/**
 * A bus that is the next of `buses` from each listen on, which first matches
 * who owns the service's name.
 */
const inTurn = (
  buses: readonly ReturnType<typeof fakeBus>[],
): BluetoothDesktop => {
  const state = { listens: 0 };
  const now = () => {
    const bus = buses[state.listens - 1];
    if (bus === undefined) {
      throw new Error("test: listened more often than expected");
    } else {
      return bus.domicile.dbus;
    }
  };
  return {
    dbus: {
      call: (call) => now().call(call),
      match: (match) => {
        if (match.member === "NameOwnerChanged") {
          state.listens += 1;
        }
        return now().match(match);
      },
    },
  };
};

/** The reports a watch makes, read one at a time. */
const reports = () => {
  const queue: Result<Bluetooth, SystemError>[] = [];
  const waiting: ((report: Result<Bluetooth, SystemError>) => void)[] = [];
  return {
    next: (): Promise<Result<Bluetooth, SystemError>> => {
      const report = queue.shift();
      return report === undefined
        ? new Promise((resolve) => {
            waiting.push(resolve);
          })
        : Promise.resolve(report);
    },
    on: (report: Result<Bluetooth, SystemError>) => {
      const resolve = waiting.shift();
      if (resolve === undefined) {
        queue.push(report);
      } else {
        resolve(report);
      }
    },
    get pending() {
      return queue.length;
    },
  };
};

const headphones = {
  adapter: ADAPTER,
  address: "AC:80:0A:1B:2C:3D",
  battery: 80,
  connected: true,
  name: "WH-1000XM4",
  paired: true,
  path: HEADPHONES,
};

const mouse = (connected: boolean) => ({
  adapter: ADAPTER,
  address: "F4:73:35:4E:5F:60",
  battery: undefined,
  connected,
  name: "MX Master 3",
  paired: true,
  path: MOUSE,
});

const speaker = {
  adapter: ADAPTER,
  address: "10:94:97:2A:3B:4C",
  battery: undefined,
  connected: false,
  name: "Kitchen",
  paired: false,
  path: SPEAKER,
};

const MOUSE_AWAY: Bluetooth = {
  adapters: [{ discovering: false, path: ADAPTER, powered: true }],
  devices: [headphones, mouse(false), speaker],
};

describe("watchBluetooth", () => {
  it("reads each adapter, and the devices paired or named", async () => {
    const bus = fakeBus([Ok(recorded(true, false))]);
    const seen = reports();

    watchBluetooth(bus.domicile, seen.on);

    expect(await seen.next()).toStrictEqual(Ok(MOUSE_AWAY));
    expect(bus.calls).toStrictEqual([
      {
        bus: Bus.System,
        destination: "org.bluez",
        interface: "org.freedesktop.DBus.ObjectManager",
        member: "GetManagedObjects",
        path: "/",
      },
    ]);
  });

  it("reports the error when BlueZ is not running", async () => {
    const bus = fakeBus([Err(SERVICE_UNKNOWN)]);
    const seen = reports();

    watchBluetooth(bus.domicile, seen.on);

    expect(await seen.next()).toStrictEqual(Err(SERVICE_UNKNOWN));
  });

  describe("changes", () => {
    it("listens to BlueZ", async () => {
      const bus = fakeBus([Ok(recorded(true, false))]);
      const seen = reports();

      watchBluetooth(bus.domicile, seen.on);
      await seen.next();

      expect(bus.matches).toStrictEqual([
        { bus: Bus.System, sender: "org.bluez" },
      ]);
    });

    it("reads again when a device connects", async () => {
      const bus = fakeBus([
        Ok(recorded(true, false)),
        Ok(recorded(true, true)),
      ]);
      const seen = reports();
      watchBluetooth(bus.domicile, seen.on);
      await seen.next();

      await bus.send(
        properties("org.bluez.Device1", {
          Connected: { signature: "b", value: true },
        }),
      );

      expect(await seen.next()).toStrictEqual(
        Ok({ ...MOUSE_AWAY, devices: [headphones, mouse(true), speaker] }),
      );
    });

    // See "A compositor restart" in docs/architecture/ENGINE-FORK.md.
    it("reads again after a compositor restart", async () => {
      const bus = fakeBus([
        Ok(recorded(true, false)),
        Ok(recorded(true, true)),
      ]);
      const seen = reports();
      watchBluetooth(bus.domicile, seen.on);
      await seen.next();

      await bus.miss();

      expect(await seen.next()).toStrictEqual(
        Ok({ ...MOUSE_AWAY, devices: [headphones, mouse(true), speaker] }),
      );
    });

    it("reads again when an adapter is turned off, and not for signal strength", async () => {
      const bus = fakeBus([
        Ok(recorded(true, false)),
        Ok(recorded(false, false)),
      ]);
      const seen = reports();
      watchBluetooth(bus.domicile, seen.on);
      await seen.next();

      await bus.send(
        properties("org.bluez.Device1", {
          RSSI: { signature: "n", value: -61 },
        }),
      );
      await bus.send(
        properties("org.bluez.Adapter1", {
          Powered: { signature: "b", value: false },
        }),
      );

      expect(await seen.next()).toStrictEqual(
        Ok({
          ...MOUSE_AWAY,
          adapters: [{ discovering: false, path: ADAPTER, powered: false }],
        }),
      );
      expect(bus.calls).toHaveLength(2);
    });

    it.each([
      ["org.bluez.Adapter1", "Discovering", { signature: "b", value: true }],
      ["org.bluez.Device1", "Paired", { signature: "b", value: true }],
      ["org.bluez.Device1", "Name", { signature: "s", value: "Kitchen" }],
      ["org.bluez.Battery1", "Percentage", { signature: "y", value: 75 }],
    ])("reads again when %s's %s changes", async (iface, name, value) => {
      const bus = fakeBus([
        Ok(recorded(true, false)),
        Ok(recorded(true, false)),
      ]);
      const seen = reports();
      watchBluetooth(bus.domicile, seen.on);
      await seen.next();

      await bus.send(properties(iface, { [name]: value }));

      expect(await seen.next()).toStrictEqual(Ok(MOUSE_AWAY));
    });

    it("reads again when an object comes or goes", async () => {
      const bus = fakeBus([
        Ok(recorded(true, false)),
        Ok(recorded(true, false)),
      ]);
      const seen = reports();
      watchBluetooth(bus.domicile, seen.on);
      await seen.next();

      await bus.send({
        body: [MOUSE, ["org.bluez.Device1"]],
        interface: "org.freedesktop.DBus.ObjectManager",
        member: "InterfacesRemoved",
        path: "/",
        sender: ":1.4",
        signature: "oas",
      });

      expect(await seen.next()).toStrictEqual(Ok(MOUSE_AWAY));
    });

    it("reports the error when it cannot listen", async () => {
      const bus = fakeBus([Ok(recorded(true, false))], SERVICE_UNKNOWN);
      const seen = reports();

      const stop = watchBluetooth(bus.domicile, seen.on);

      expect(await seen.next()).toStrictEqual(Err(SERVICE_UNKNOWN));
      stop();
    });

    it("reports the error when the match breaks", async () => {
      const bus = fakeBus([Ok(recorded(true, false))]);
      const seen = reports();
      const stop = watchBluetooth(bus.domicile, seen.on);
      await seen.next();

      await bus.break(SERVICE_UNKNOWN);

      expect(await seen.next()).toStrictEqual(Err(SERVICE_UNKNOWN));
      stop();
    });

    it("listens again until the bus is there, and after a match breaks", async () => {
      const late = [
        fakeBus([], SERVICE_UNKNOWN),
        fakeBus([], SERVICE_UNKNOWN),
        fakeBus([Ok(recorded(true, false))]),
        fakeBus([Ok(recorded(true, true))]),
      ] as const;
      const [, , first] = late;
      const seen = reports();
      const stop = watchBluetooth(inTurn(late), seen.on, SOON);

      expect(await seen.next()).toStrictEqual(Err(SERVICE_UNKNOWN));
      expect(await seen.next()).toStrictEqual(Err(SERVICE_UNKNOWN));
      expect(await seen.next()).toStrictEqual(Ok(MOUSE_AWAY));
      await first.break(SERVICE_UNKNOWN);
      expect(await seen.next()).toStrictEqual(Err(SERVICE_UNKNOWN));
      expect((await seen.next()).isOk()).toBe(true);
      stop();
    });

    it("listens no more once stopped", async () => {
      const bus = fakeBus([], SERVICE_UNKNOWN);
      const seen = reports();
      const stop = watchBluetooth(bus.domicile, seen.on, SOON);
      await seen.next();

      stop();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(bus.matches).toHaveLength(1);
    });
  });

  describe("stopping", () => {
    it("stops listening, and reports nothing more", async () => {
      const bus = fakeBus([
        Ok(recorded(true, false)),
        Ok(recorded(true, true)),
      ]);
      const seen = reports();
      const stop = watchBluetooth(bus.domicile, seen.on);
      await seen.next();

      // A change arrives, and the watch stops while it reads again.
      await bus.send(
        properties("org.bluez.Device1", {
          Connected: { signature: "b", value: true },
        }),
      );
      stop();
      await Bun.sleep(0);

      expect(bus.stopped).toBe(1);
      expect(seen.pending).toBe(0);
    });

    it("stops a match that starts after the watch was stopped", async () => {
      const bus = fakeBus([Ok(recorded(true, false))]);
      const seen = reports();

      watchBluetooth(bus.domicile, seen.on)();
      await Bun.sleep(0);

      expect(bus.stopped).toBe(1);
      expect(seen.pending).toBe(0);
    });
  });
});

describe("setPowered", () => {
  it("sets the adapter's Powered property", async () => {
    const bus = fakeBus([Ok({ body: [], signature: "" })]);

    expect(await setPowered(bus.domicile, ADAPTER, false)).toStrictEqual(
      Ok("set"),
    );
    expect(bus.calls).toStrictEqual([
      {
        body: [
          "org.bluez.Adapter1",
          "Powered",
          { signature: "b", value: false },
        ],
        bus: Bus.System,
        destination: "org.bluez",
        interface: "org.freedesktop.DBus.Properties",
        member: "Set",
        path: ADAPTER,
        signature: "ssv",
      },
    ]);
  });

  it("reports BlueZ's refusal", async () => {
    const blocked: SystemError = {
      kind: SystemErrorKind.Dbus,
      message: "org.bluez.Error.Blocked: Blocked through rfkill",
    };
    const bus = fakeBus([Err(blocked)]);

    expect(await setPowered(bus.domicile, ADAPTER, true)).toStrictEqual(
      Err(blocked),
    );
  });
});

/** A desktop on `bus` that stays unlocked. */
const unlockedDesk = ({ domicile }: ReturnType<typeof fakeBus>) => ({
  ...domicile,
  session: {
    locked: false,
    on: () => {
      throw new Error("test: nothing was refused by the lock");
    },
  },
});

/** A desktop on `bus` that is locked until `unlock`, once something is `waiting`. */
const lockedDesk = ({ domicile }: ReturnType<typeof fakeBus>) => {
  const waiting = Promise.withResolvers<() => void>();
  const session = {
    locked: true,
    on: (_event: string, changed: () => void) => {
      waiting.resolve(changed);
      return () => undefined;
    },
  };
  return {
    domicile: { ...domicile, session },
    unlock: () => {
      session.locked = false;
      waiting.promise.then((changed) => {
        changed();
      }, undefined);
    },
    waiting: waiting.promise,
  };
};

/** A request's call, as the compositor is asked to make it. */
const request = (
  path: string,
  iface: string,
  member: string,
  body?: unknown[],
): DbusCall => ({
  ...(body === undefined ? {} : { body, signature: "o" }),
  bus: Bus.System,
  destination: "org.bluez",
  interface: iface,
  member,
  path,
});

const FAILED: SystemError = {
  kind: SystemErrorKind.Dbus,
  message: "org.bluez.Error.Failed: Page Timeout",
};

describe("BlueZ stopping", () => {
  it("reports it gone without calling it, then reads it once it is back", async () => {
    const bus = fakeBus([Ok(recorded(true, true)), Ok(recorded(true, false))]);
    const seen = reports();
    const stop = watchBluetooth(bus.domicile, seen.on);
    expect((await seen.next()).isOk()).toBe(true);

    await bus.owners.change("org.bluez", "");
    expect((await seen.next()).isErr()).toBe(true);
    expect(bus.calls).toHaveLength(1);

    await bus.owners.change("org.bluez", ":1.9");
    expect((await seen.next()).isOk()).toBe(true);
    stop();
  });
});

describe.each([
  [
    "startDiscovery",
    startDiscovery,
    ADAPTER,
    "org.bluez.Adapter1",
    "StartDiscovery",
  ],
  [
    "stopDiscovery",
    stopDiscovery,
    ADAPTER,
    "org.bluez.Adapter1",
    "StopDiscovery",
  ],
  ["connect", connect, HEADPHONES, "org.bluez.Device1", "Connect"],
  ["disconnect", disconnect, HEADPHONES, "org.bluez.Device1", "Disconnect"],
] as const)("%s", (_name, ask, path, iface, member) => {
  it(`calls ${member}`, async () => {
    const bus = fakeBus([Ok({ body: [], signature: "" })]);

    expect(await ask(bus.domicile, path)).toStrictEqual(Ok("done"));
    expect(bus.calls).toStrictEqual([request(path, iface, member)]);
  });

  it("reports BlueZ's refusal", async () => {
    const bus = fakeBus([Err(FAILED)]);

    expect(await ask(bus.domicile, path)).toStrictEqual(Err(FAILED));
  });
});

describe("pair", () => {
  const DONE = Ok<DbusBody, SystemError>({ body: [], signature: "" });
  const pairable = (value: boolean) =>
    Ok<DbusBody, SystemError>({
      body: [{ signature: "b", value }],
      signature: "v",
    });
  const property = (member: "Get" | "Set", ...body: unknown[]) => ({
    ...request(ADAPTER, "org.freedesktop.DBus.Properties", member, body),
    signature: member === "Get" ? "ss" : "ssv",
  });
  const getPairable = property("Get", "org.bluez.Adapter1", "Pairable");
  const setPairable = (value: boolean) =>
    property("Set", "org.bluez.Adapter1", "Pairable", {
      signature: "b",
      value,
    });
  const pairing = request(SPEAKER, "org.bluez.Device1", "Pair");
  const trusting = {
    ...property("Set", "org.bluez.Device1", "Trusted", {
      signature: "b",
      value: true,
    }),
    path: SPEAKER,
  };

  it("has BlueZ keep the pairing, then trusts the device so it can reconnect", async () => {
    const bus = fakeBus([pairable(false), DONE, DONE, DONE, DONE]);

    expect(await pair(unlockedDesk(bus), SPEAKER)).toStrictEqual(Ok("done"));
    expect(bus.calls).toStrictEqual([
      getPairable,
      setPairable(true),
      pairing,
      setPairable(false),
      trusting,
    ]);
  });

  it("leaves an adapter pairable that was", async () => {
    const bus = fakeBus([pairable(true), DONE, DONE]);

    expect(await pair(unlockedDesk(bus), SPEAKER)).toStrictEqual(Ok("done"));
    expect(bus.calls).toStrictEqual([getPairable, pairing, trusting]);
  });

  it("does not trust a device that failed to pair, nor stay pairable", async () => {
    const bus = fakeBus([pairable(false), DONE, Err(FAILED), DONE]);

    expect(await pair(unlockedDesk(bus), SPEAKER)).toStrictEqual(Err(FAILED));
    expect(bus.calls).toStrictEqual([
      getPairable,
      setPairable(true),
      pairing,
      setPairable(false),
    ]);
  });

  it("stops being pairable at the unlock when the desktop locked meanwhile", async () => {
    const bus = fakeBus([
      pairable(false),
      DONE,
      DONE,
      Err({ kind: SystemErrorKind.Locked, message: "locked" }),
      DONE,
      DONE,
    ]);
    const desk = lockedDesk(bus);

    const paired = pair(desk.domicile, SPEAKER);
    await desk.waiting;
    desk.unlock();

    expect(await paired).toStrictEqual(Ok("done"));
    expect(bus.calls.slice(3)).toStrictEqual([
      setPairable(false),
      setPairable(false),
      trusting,
    ]);
  });
});

describe("forget", () => {
  it("removes the device from its adapter", async () => {
    const bus = fakeBus([Ok({ body: [], signature: "" })]);

    expect(await forget(bus.domicile, mouse(false))).toStrictEqual(Ok("done"));
    expect(bus.calls).toStrictEqual([
      request(ADAPTER, "org.bluez.Adapter1", "RemoveDevice", [MOUSE]),
    ]);
  });
});
