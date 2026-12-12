// The calls this library's lock screen readouts make, for a shell to pass to
// `domicile.session.setLockReadouts`. A locked desktop runs nothing else. See
// docs/architecture/LOCK-READOUTS-FROM-THE-SHELL.md.

import type { LockReadout } from "@domicile-desktop/sdk/system";
import { Bus } from "@domicile-desktop/sdk/system";

const BLUEZ = "org.bluez";

/**
 * Bluetooth adapters, connected devices and their batteries, and changes to
 * them. Reads only: pairing, connecting, power and scanning stay refused.
 * Device names are set by whoever is nearby; show them as text only.
 */
export const lockScreenReadouts: readonly LockReadout[] = [
  {
    call: {
      bus: Bus.System,
      destination: { is: BLUEZ },
      interface: "org.freedesktop.DBus.ObjectManager",
      member: "GetManagedObjects",
      path: "/",
    },
  },
  { match: { bus: Bus.System, sender: BLUEZ } },
];
