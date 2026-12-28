// Connections to D-Bus, each straight to the bus's socket.

import type { Socket } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

import type { MessageBus } from "dbus-next";
import { sessionBus } from "dbus-next";

import { throwApart } from "./apart.ts";
import { Priority, say } from "./journal.ts";

/** The system bus, where `DBUS_SYSTEM_BUS_ADDRESS` doesn't say, as D-Bus has it. */
const SYSTEM_BUS = "unix:path=/var/run/dbus/system_bus_socket";

/** A connection to the bus at `address`. */
export const connectBus = (address: string): MessageBus =>
  sessionBus({ busAddress: plainSockets(address) });

/** A connection to the system bus, at `address` when the environment says. */
export const connectSystemBus = (address: string | undefined): MessageBus =>
  connectBus(address ?? SYSTEM_BUS);

/**
 * `address` with each `unix:path=` as `unix:socket=`, which dbus-next opens
 * with plain Node sockets. For `path` it first loads usocket, a native addon
 * for passing file descriptors, which nothing here does: the sandbox gives a
 * dependency no native code (docs/architecture/RUNTIME-SANDBOX.md).
 */
export const plainSockets = (address: string): string =>
  address
    .split(";")
    .map((one) =>
      one.startsWith("unix:")
        ? `unix:${one
            .slice("unix:".length)
            .split(",")
            .map((param) =>
              param.startsWith("path=")
                ? `socket=${param.slice("path=".length)}`
                : param,
            )
            .join(",")}`
        : one,
    )
    .join(";");

/** What a kept connection does as it joins and leaves the bus. */
export type BusMember = {
  /** Sets up a connection. One that fails is left, and tried on another. */
  readonly join: (bus: MessageBus) => Promise<void>;
  /** A connection `join` was given ended, or `join` failed on it. */
  readonly left: (bus: MessageBus) => void;
};

/** How long to wait after a try that fails: doubling, from one to the other. */
const RETRY_MS = 250;
const RETRY_MAX_MS = 30_000;

/**
 * Keeps `member` on the bus `connect` reaches: once a connection ends, as when
 * the session bus restarts, makes another, until `stop`. `joined` settles as
 * the first try does.
 */
export const keepOnBus = (
  connect: () => MessageBus,
  member: BusMember,
): { readonly joined: Promise<void>; readonly stop: () => void } => {
  const kept = { bus: connect(), stopped: false };
  const follow = (retryMs: number): Promise<void> => {
    const { bus } = kept;
    const ended = endOf(bus);
    const joined = joinOver(bus, ended, member);
    joined
      .then(
        () =>
          ended.then(() => {
            member.left(bus);
            return again(RETRY_MS);
          }),
        async (error: unknown) => {
          say(
            Priority.Debug,
            `electron-host: could not join the bus: ${String(error)}`,
          );
          bus.disconnect();
          await sleep(retryMs);
          return again(Math.min(retryMs * 2, RETRY_MAX_MS));
        },
      )
      .catch(throwApart);
    return joined;
  };
  const again = async (retryMs: number) => {
    if (!kept.stopped) {
      kept.bus = connect();
      // A failure is said and tried again above.
      await follow(retryMs).catch(() => undefined);
    }
  };
  return {
    joined: follow(RETRY_MS).catch((error: unknown) => {
      if (!kept.stopped) {
        throw error;
      }
    }),
    stop: () => {
      kept.stopped = true;
      kept.bus.disconnect();
    },
  };
};

/** Has `member` join over `bus`, unless `ended` comes first. */
const joinOver = async (
  bus: MessageBus,
  ended: Promise<void>,
  member: BusMember,
) => {
  const cutOff = ended.then(() => {
    throw new Error("the bus ended the connection");
  });
  await Promise.race([connected(bus), cutOff]);
  try {
    await Promise.race([member.join(bus), cutOff]);
  } catch (error) {
    member.left(bus);
    throw error;
  }
};

/**
 * Resolves once `bus` is ready, or rejects with why it couldn't be. Says each
 * error after that, which would otherwise be thrown in the app.
 */
const connected = (bus: MessageBus): Promise<void> =>
  new Promise((resolve, reject) => {
    bus.on("error", reject);
    bus.once("connect", () => {
      bus.on("error", (error) => {
        say(Priority.Warning, `electron-host: on the bus: ${String(error)}`);
      });
      resolve();
    });
  });

/** Resolves once `bus`'s socket closes, which dbus-next has no event for. */
const endOf = (bus: MessageBus): Promise<void> =>
  new Promise((resolve) => {
    const { _connection } = bus as MessageBus & {
      readonly _connection: { readonly stream: Socket };
    };
    _connection.stream.once("close", () => {
      resolve();
    });
  });
