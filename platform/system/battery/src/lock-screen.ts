// The calls this library's lock screen readouts make, for a shell to pass to
// `domicile.session.setLockReadouts`. A locked desktop runs nothing else. See
// docs/architecture/LOCK-READOUTS-FROM-THE-SHELL.md.

import type { LockReadout } from "@domicile-desktop/sdk/system";
import { Bus } from "@domicile-desktop/sdk/system";

const UPOWER = "org.freedesktop.UPower";
const DISPLAY_DEVICE = "/org/freedesktop/UPower/devices/DisplayDevice";
const PROPERTIES = "org.freedesktop.DBus.Properties";

/** The battery's charge, and changes to it. Reads UPower's combined device. */
export const lockScreenReadouts: readonly LockReadout[] = [
  {
    call: {
      body: [{ is: "org.freedesktop.UPower.Device" }],
      bus: Bus.System,
      destination: { is: UPOWER },
      interface: PROPERTIES,
      member: "GetAll",
      path: DISPLAY_DEVICE,
      signature: "s",
    },
  },
  {
    match: {
      bus: Bus.System,
      interface: PROPERTIES,
      member: "PropertiesChanged",
      path: DISPLAY_DEVICE,
      sender: UPOWER,
    },
  },
];
