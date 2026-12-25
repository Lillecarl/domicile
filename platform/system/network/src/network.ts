// The network from whichever network service runs: NetworkManager, iwd or
// wpa_supplicant. The package's entry point: it also forwards the network
// types, which live in `network-state` so the backends can import them
// without a cycle. See docs/SHELL-SYSTEM-ACCESS.md.

import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import { logger } from "@domicile-desktop/sdk/logger";
import type { SystemError } from "@domicile-desktop/sdk/system";
import { hasOwner } from "./has-owner";
import { watchIwd } from "./iwd";
import { NAME_OWNERS, startedOneOf } from "./name-owners";
import type { Network, NetworkDesktop } from "./network-state";
import { watchNetworkManager } from "./networkmanager";
import { watchWpaSupplicant } from "./wpa-supplicant";

const log = logger("network");

export type { Network, NetworkDesktop } from "./network-state";
export { Connectivity, Link, LinkKind } from "./network-state";

/** A backend's watch; each has {@link watchNetwork}'s contract. */
type WatchBackend = typeof watchNetworkManager;

/** Each backend's bus name, in the order they are tried. */
const BACKENDS: readonly (readonly [string, WatchBackend])[] = [
  ["org.freedesktop.NetworkManager", watchNetworkManager],
  ["net.connman.iwd", watchIwd],
  ["fi.w1.wpa_supplicant1", watchWpaSupplicant],
];

const NAMES = BACKENDS.map(([name]) => name);

/**
 * Calls `onNetwork` with the network now and after each change, and returns a
 * function that stops watching.
 *
 * Watches the first of NetworkManager, iwd and wpa_supplicant that is on the
 * system bus, or NetworkManager when none is; see each backend's watch. Looks
 * again when one of them starts, as at login. An `Err` is a D-Bus failure,
 * such as none of them running. When the bus cannot say which runs, the watch
 * reports that `Err` and ends.
 */
export const watchNetwork = (
  domicile: NetworkDesktop,
  onNetwork: (network: Result<Network, SystemError>) => void,
): (() => void) => {
  const watch: Watch = {
    backend: undefined,
    stop: undefined,
    stopHearing: undefined,
    stopped: false,
  };
  /** Watches the service found, unless it is watched already. */
  const choose = async (): Promise<Result<"chosen", SystemError>> =>
    (await detect(domicile, BACKENDS)).map((backend) => {
      if (!watch.stopped && backend !== watch.backend) {
        watch.stop?.();
        watch.backend = backend;
        watch.stop = backend(domicile, onNetwork);
      }
      return "chosen";
    });
  const begin = async (): Promise<void> => {
    // Listen before looking, so a service starting in between is not missed.
    const owners = await domicile.dbus.match(NAME_OWNERS);
    const begun = await owners.andThenAsync(async (listening) => {
      watch.stopHearing = listening.stop;
      if (watch.stopped) {
        listening.stop();
      }
      return (await choose()).map(() => listening.items);
    });
    await begun.match({
      Err: (error) => {
        watch.stopHearing?.();
        if (!watch.stopped) {
          onNetwork(Err(error));
        }
        return Promise.resolve();
      },
      Ok: async (items) => {
        for await (const heard of items) {
          if (startedOneOf(NAMES, heard)) {
            (await choose()).match({
              Err: (error) => {
                log.error("Failed to find a network service", error);
              },
              Ok: () => undefined,
            });
          }
        }
      },
    });
  };
  begin().catch((error: unknown) => {
    log.error("Failed to find a network service", error);
  });
  return () => {
    watch.stopped = true;
    watch.stopHearing?.();
    watch.stop?.();
  };
};

/** A watch's state, shared by its detection and its stop function. */
type Watch = {
  /** The backend being watched, once one is chosen. */
  backend: WatchBackend | undefined;
  stop: (() => void) | undefined;
  /** Stops hearing services start. */
  stopHearing: (() => void) | undefined;
  stopped: boolean;
};

/** The first backend whose service has an owner on the bus. */
const detect = async (
  domicile: NetworkDesktop,
  backends: readonly (readonly [string, WatchBackend])[],
): Promise<Result<WatchBackend, SystemError>> => {
  const [first, ...rest] = backends;
  if (first === undefined) {
    return Ok(watchNetworkManager);
  } else {
    const [name, backend] = first;
    const owned = await hasOwner(domicile, name);
    return owned.match({
      Err: (error) => Promise.resolve(Err(error)),
      Ok: (has) =>
        has ? Promise.resolve(Ok(backend)) : detect(domicile, rest),
    });
  }
};
