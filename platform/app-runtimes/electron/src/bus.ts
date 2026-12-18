// Connections to D-Bus, each straight to the bus's socket.

import type { MessageBus } from "dbus-next";
import { sessionBus } from "dbus-next";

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
