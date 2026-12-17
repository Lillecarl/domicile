// The calls this library's lock screen readouts make, for a shell to pass to
// `domicile.session.setLockReadouts`. A locked desktop runs nothing else. See
// docs/architecture/LOCK-READOUTS-FROM-THE-SHELL.md.

import type { LockReadout } from "@domicile-desktop/sdk/system";
import { Bus } from "@domicile-desktop/sdk/system";

const SENSOR_PROXY = "net.hadess.SensorProxy";
const SENSORS = "/net/hadess/SensorProxy";
const PROPERTIES = "org.freedesktop.DBus.Properties";

/**
 * Backlight changes, setting a backlight as the brightness keys may, and the
 * ambient light sensor for automatic brightness.
 *
 * The device name is free text from the lock screen: logind sets only a
 * backlight of the session's own seat that exists, so it bounds the name.
 */
export const lockScreenReadouts: readonly LockReadout[] = [
  {
    spawn: {
      argv: [
        { is: "udevadm" },
        { is: "monitor" },
        { is: "--kernel" },
        { is: "--subsystem-match=backlight" },
      ],
      env: {},
    },
  },
  {
    call: {
      body: [{ is: "backlight" }, "name", { whole: 4_294_967_295 }],
      bus: Bus.System,
      destination: { is: "org.freedesktop.login1" },
      interface: "org.freedesktop.login1.Session",
      member: "SetBrightness",
      path: "/org/freedesktop/login1/session/auto",
      signature: "ssu",
    },
  },
  {
    call: {
      body: [{ is: SENSOR_PROXY }],
      bus: Bus.System,
      destination: { is: SENSOR_PROXY },
      interface: PROPERTIES,
      member: "GetAll",
      path: SENSORS,
      signature: "s",
    },
  },
  {
    call: {
      bus: Bus.System,
      destination: { is: SENSOR_PROXY },
      interface: SENSOR_PROXY,
      member: "ClaimLight",
      path: SENSORS,
    },
  },
  {
    match: {
      bus: Bus.System,
      interface: PROPERTIES,
      member: "PropertiesChanged",
      path: SENSORS,
      sender: SENSOR_PROXY,
    },
  },
];
