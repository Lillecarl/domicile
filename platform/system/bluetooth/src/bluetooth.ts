// BlueZ over the system bus: adapters and devices, kept current, and the
// requests that change them. See docs/SHELL-SYSTEM-ACCESS.md.

import type { Result } from "@cprussin/option-result";
import { Err } from "@cprussin/option-result";
import type { Dbus } from "@domicile-desktop/sdk/desktop/dbus";
import type { ServiceHeard } from "@domicile-desktop/sdk/desktop/dbus-properties";
import {
  matchService,
  rereadService,
  variant,
} from "@domicile-desktop/sdk/desktop/dbus-properties";
import { logger } from "@domicile-desktop/sdk/logger";
import { sleep } from "@domicile-desktop/sdk/sleep";
import type { DbusSignal, SystemError } from "@domicile-desktop/sdk/system";
import { Bus, WatchState } from "@domicile-desktop/sdk/system";
import { z } from "zod";

import type { LockableSession } from "./once-unlocked";
import { onceUnlocked } from "./once-unlocked";

const log = logger("bluetooth");

const SERVICE = "org.bluez";
const ADAPTER = "org.bluez.Adapter1";
const DEVICE = "org.bluez.Device1";
const BATTERY = "org.bluez.Battery1";
const PROPERTIES = "org.freedesktop.DBus.Properties";

/** The properties whose changes alter a {@link Bluetooth}, by interface. */
const WATCHED: Readonly<Record<string, readonly string[]>> = {
  [ADAPTER]: ["Discovering", "Powered"],
  [BATTERY]: ["Percentage"],
  [DEVICE]: ["Alias", "Connected", "Name", "Paired"],
};

/** A controller, such as `/org/bluez/hci0`. */
export type Adapter = { path: string; powered: boolean; discovering: boolean };

/**
 * A device BlueZ knows. `name` is its alias, which BlueZ fills from its name.
 * `battery` is 0 through 100, for a device that reports it.
 */
export type Device = {
  path: string;
  adapter: string;
  address: string;
  name: string;
  paired: boolean;
  connected: boolean;
  battery: number | undefined;
};

/**
 * Every adapter, and each device that is paired or, found by a scan, has a
 * name. A scan finds many nameless devices, such as beacons.
 */
export type Bluetooth = { adapters: Adapter[]; devices: Device[] };

/** The calls this library makes. */
export type BluetoothDesktop = { readonly dbus: Pick<Dbus, "call" | "match"> };

/**
 * Calls `onBluetooth` with the adapters and connected devices now and after
 * each change, and returns a function that stops watching.
 *
 * An `Err` is a D-Bus failure, such as BlueZ not running or having stopped.
 * The watch keeps listening after one, so BlueZ starting, or a later change,
 * reads again, and tries again while the system bus can't be listened to.
 */
export const watchBluetooth = (
  domicile: BluetoothDesktop,
  onBluetooth: (bluetooth: Result<Bluetooth, SystemError>) => void,
  timing: Timing = TIMING,
): (() => void) => {
  const watch = new WatchState<ServiceHeard>();
  const stopping = new AbortController();
  const report = (bluetooth: Result<Bluetooth, SystemError>) => {
    if (!watch.stopped) {
      onBluetooth(bluetooth);
    }
  };
  keepFollowing(domicile, watch, report, timing, stopping.signal).catch(
    (error: unknown) => {
      log.error("Failed to watch Bluetooth", error);
    },
  );
  return () => {
    stopping.abort();
    watch.stop();
  };
};

/** How long after a failed listen to try again: doubling, from one to the other. */
type Timing = { retryMs: number; retryMaxMs: number };

const TIMING: Timing = { retryMaxMs: 60_000, retryMs: 2000 };

/** Turn the adapter at `adapter` on or off. */
export const setPowered = async (
  domicile: { readonly dbus: Pick<Dbus, "call"> },
  adapter: string,
  powered: boolean,
): Promise<Result<"set", SystemError>> =>
  (await setProperty(domicile, adapter, ADAPTER, "Powered", powered)).map(
    () => "set",
  );

/** Start scanning for devices. BlueZ stops when every scanner has asked. */
export const startDiscovery = (
  domicile: { readonly dbus: Pick<Dbus, "call"> },
  adapter: string,
): Promise<Result<"done", SystemError>> =>
  call(domicile, adapter, ADAPTER, "StartDiscovery");

export const stopDiscovery = (
  domicile: { readonly dbus: Pick<Dbus, "call"> },
  adapter: string,
): Promise<Result<"done", SystemError>> =>
  call(domicile, adapter, ADAPTER, "StopDiscovery");

/** Connect a paired device's profiles. */
export const connect = (
  domicile: { readonly dbus: Pick<Dbus, "call"> },
  device: string,
): Promise<Result<"done", SystemError>> =>
  call(domicile, device, DEVICE, "Connect");

export const disconnect = (
  domicile: { readonly dbus: Pick<Dbus, "call"> },
  device: string,
): Promise<Result<"done", SystemError>> =>
  call(domicile, device, DEVICE, "Disconnect");

/** What {@link pair} calls, and what tells it the desktop unlocked. */
export type PairingDesktop = {
  readonly dbus: Pick<Dbus, "call">;
  readonly session: LockableSession;
};

/**
 * Pair with a device, then trust it so it can reconnect on its own. With no
 * agent registered, BlueZ pairs only devices that need no code.
 */
export const pair = async (
  domicile: PairingDesktop,
  device: string,
): Promise<Result<"done", SystemError>> =>
  (
    await whilePairable(domicile, adapterOf(device), () =>
      call(domicile, device, DEVICE, "Pair"),
    )
  ).andThenAsync(() => setProperty(domicile, device, DEVICE, "Trusted", true));

/** Remove a device and its pairing. */
export const forget = async (
  domicile: { readonly dbus: Pick<Dbus, "call"> },
  device: Pick<Device, "adapter" | "path">,
): Promise<Result<"done", SystemError>> =>
  (
    await domicile.dbus.call({
      body: [device.path],
      bus: Bus.System,
      destination: SERVICE,
      interface: ADAPTER,
      member: "RemoveDevice",
      path: device.adapter,
      signature: "o",
    })
  ).map(() => "done");

/**
 * What `ask` answers, asked while `adapter` is pairable, which it is only for
 * that long unless it already was. With no agent registered BlueZ leaves it
 * off, and then drops a new pairing's key as the device disconnects.
 */
const whilePairable = async (
  domicile: PairingDesktop,
  adapter: string,
  ask: () => Promise<Result<"done", SystemError>>,
): Promise<Result<"done", SystemError>> =>
  (await readPairable(domicile, adapter)).andThenAsync((pairable) =>
    pairable ? ask() : madePairable(domicile, adapter, ask),
  );

/** As {@link whilePairable}, for an adapter that isn't pairable. */
const madePairable = async (
  domicile: PairingDesktop,
  adapter: string,
  ask: () => Promise<Result<"done", SystemError>>,
): Promise<Result<"done", SystemError>> =>
  (
    await setProperty(domicile, adapter, ADAPTER, "Pairable", true)
  ).andThenAsync(async () => {
    const answer = await ask();
    const restored = await onceUnlocked(domicile.session, () =>
      setProperty(domicile, adapter, ADAPTER, "Pairable", false),
    );
    return answer.andThen(() => restored);
  });

const readPairable = async (
  domicile: { readonly dbus: Pick<Dbus, "call"> },
  adapter: string,
): Promise<Result<boolean, SystemError>> =>
  (
    await domicile.dbus.call({
      body: [ADAPTER, "Pairable"],
      bus: Bus.System,
      destination: SERVICE,
      interface: PROPERTIES,
      member: "Get",
      path: adapter,
      signature: "ss",
    })
  ).map(({ body }) => pairableSchema.parse(body)[0]);

const pairableSchema = z.tuple([variant(z.boolean())]);

/** The adapter BlueZ has `device` under: the parent of its path. */
const adapterOf = (device: string): string =>
  device.slice(0, device.lastIndexOf("/"));

/** Set one of BlueZ's boolean properties. */
const setProperty = async (
  domicile: { readonly dbus: Pick<Dbus, "call"> },
  path: string,
  iface: string,
  name: string,
  value: boolean,
): Promise<Result<"done", SystemError>> =>
  (
    await domicile.dbus.call({
      body: [iface, name, { signature: "b", value }],
      bus: Bus.System,
      destination: SERVICE,
      interface: PROPERTIES,
      member: "Set",
      path,
      signature: "ssv",
    })
  ).map(() => "done");

/** A BlueZ method that takes no arguments. */
const call = async (
  domicile: { readonly dbus: Pick<Dbus, "call"> },
  path: string,
  iface: string,
  member: string,
): Promise<Result<"done", SystemError>> =>
  (
    await domicile.dbus.call({
      bus: Bus.System,
      destination: SERVICE,
      interface: iface,
      member,
      path,
    })
  ).map(() => "done");

/** Follows until stopped, waiting longer after each listen that fails. */
const keepFollowing = async (
  domicile: BluetoothDesktop,
  watch: WatchState<ServiceHeard>,
  report: (bluetooth: Result<Bluetooth, SystemError>) => void,
  timing: Timing,
  signal: AbortSignal,
): Promise<void> => {
  let retryMs = timing.retryMs;
  while (!signal.aborted) {
    const heard = await follow(domicile, watch, report);
    const waitMs = heard ? timing.retryMs : retryMs;
    retryMs = Math.min(waitMs * 2, timing.retryMaxMs);
    await sleep(waitMs, signal);
  }
};

/**
 * Listen, read, then read again on each change until the match ends. Resolves
 * whether it could listen at all.
 */
const follow = async (
  domicile: BluetoothDesktop,
  watch: WatchState<ServiceHeard>,
  report: (bluetooth: Result<Bluetooth, SystemError>) => void,
): Promise<boolean> => {
  const matched = await matchService(domicile.dbus, {
    bus: Bus.System,
    sender: SERVICE,
  });
  return matched.match({
    Err: (error) => {
      report(Err(error));
      return Promise.resolve(false);
    },
    Ok: async (listening) => {
      watch.listen(listening);
      await rereadService(
        listening,
        async () => ({ matters, value: await read(domicile) }),
        report,
        (error) => {
          log.error("Failed to read Bluetooth", error);
        },
      );
      const ended = await listening.ended;
      ended.match({
        Err: (error) => {
          report(Err(error));
        },
        Ok: () => {
          /* stopped by the caller */
        },
      });
      return true;
    },
  });
};

/**
 * Whether `signal` can change a {@link Bluetooth}: an object coming or going,
 * or a watched property. Signal strength and the like change often during a
 * scan and are skipped.
 */
const matters = (signal: DbusSignal): boolean => {
  switch (signal.member) {
    case "InterfacesAdded":
    case "InterfacesRemoved": {
      return true;
    }
    case "PropertiesChanged": {
      const [iface, changed] = propertiesChangedSchema.parse(signal.body);
      return (WATCHED[iface] ?? []).some((name) => name in changed);
    }
    default: {
      return false;
    }
  }
};

const read = async (
  domicile: BluetoothDesktop,
): Promise<Result<Bluetooth, SystemError>> =>
  (
    await domicile.dbus.call({
      bus: Bus.System,
      destination: SERVICE,
      interface: "org.freedesktop.DBus.ObjectManager",
      member: "GetManagedObjects",
      path: "/",
    })
  ).map(({ body }) => bluetoothOf(managedObjectsSchema.parse(body)[0]));

const bluetoothOf = (objects: ManagedObjects): Bluetooth => {
  const entries = Object.entries(objects);
  return {
    adapters: entries.flatMap(([path, held]) =>
      held[ADAPTER] === undefined
        ? []
        : [
            {
              discovering: held[ADAPTER].Discovering,
              path,
              powered: held[ADAPTER].Powered,
            },
          ],
    ),
    devices: entries.flatMap(([path, held]) => {
      const device = held[DEVICE];
      return device === undefined ||
        (!device.Paired && device.Name === undefined)
        ? []
        : [
            {
              adapter: device.Adapter,
              address: device.Address,
              battery: held[BATTERY]?.Percentage,
              connected: device.Connected,
              name: device.Alias,
              paired: device.Paired,
              path,
            },
          ];
    }),
  };
};

const managedObjectsSchema = z.tuple([
  z.record(
    z.string(),
    z.object({
      [ADAPTER]: z
        .object({
          Discovering: variant(z.boolean()),
          Powered: variant(z.boolean()),
        })
        .optional(),
      [BATTERY]: z.object({ Percentage: variant(z.number()) }).optional(),
      [DEVICE]: z
        .object({
          Adapter: variant(z.string()),
          Address: variant(z.string()),
          Alias: variant(z.string()),
          Connected: variant(z.boolean()),
          Name: variant(z.string()).optional(),
          Paired: variant(z.boolean()),
        })
        .optional(),
    }),
  ),
]);

type ManagedObjects = z.infer<typeof managedObjectsSchema>[0];

const propertiesChangedSchema = z.tuple([
  z.string(),
  z.record(z.string(), z.unknown()),
  z.array(z.string()),
]);
