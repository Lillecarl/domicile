// The calls this library's lock screen readouts make, for a shell to pass to
// `domicile.session.setLockReadouts`. A locked desktop runs nothing else. See
// docs/architecture/LOCK-READOUTS-FROM-THE-SHELL.md.

import { Bus, LockReadout, ReadoutWord } from "@domicile-desktop/sdk/system";

const BLUEZ = "org.bluez";

/**
 * Bluetooth adapters, connected devices and their batteries, and changes to
 * them. Reads only: pairing, connecting, power and scanning stay refused.
 * Device names are set by whoever is nearby; show them as text only.
 */
export const lockScreenReadouts: readonly LockReadout[] = [
  LockReadout.Call({
    bus: Bus.System,
    destination: ReadoutWord.Is(BLUEZ),
    interface: "org.freedesktop.DBus.ObjectManager",
    member: "GetManagedObjects",
    path: "/",
  }),
  LockReadout.Match({ bus: Bus.System, sender: BLUEZ }),
];
