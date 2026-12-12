// The calls this library's lock screen readouts make, for a shell to pass to
// `domicile.session.setLockReadouts`. A locked desktop runs nothing else. See
// docs/architecture/LOCK-READOUTS-FROM-THE-SHELL.md.

import { Bus, LockReadout, ReadoutWord } from "@domicile-desktop/sdk/system";

const SENSOR_PROXY = "net.hadess.SensorProxy";
const SENSORS = "/net/hadess/SensorProxy";
const PROPERTIES = "org.freedesktop.DBus.Properties";

/**
 * Setting a backlight as the brightness keys may, and the ambient light sensor
 * for automatic brightness. Backlight changes come from a watch of the
 * kernel's devices, which the lock lets through as no readout.
 *
 * The device name is free text from the lock screen: logind sets only a
 * backlight of the session's own seat that exists, so it bounds the name.
 */
export const lockScreenReadouts: readonly LockReadout[] = [
  LockReadout.Call({
    body: [
      ReadoutWord.Is("backlight"),
      ReadoutWord.Name(),
      ReadoutWord.Whole(4_294_967_295),
    ],
    bus: Bus.System,
    destination: ReadoutWord.Is("org.freedesktop.login1"),
    interface: "org.freedesktop.login1.Session",
    member: "SetBrightness",
    path: "/org/freedesktop/login1/session/auto",
    signature: "ssu",
  }),
  LockReadout.Call({
    body: [ReadoutWord.Is(SENSOR_PROXY)],
    bus: Bus.System,
    destination: ReadoutWord.Is(SENSOR_PROXY),
    interface: PROPERTIES,
    member: "GetAll",
    path: SENSORS,
    signature: "s",
  }),
  LockReadout.Call({
    bus: Bus.System,
    destination: ReadoutWord.Is(SENSOR_PROXY),
    interface: SENSOR_PROXY,
    member: "ClaimLight",
    path: SENSORS,
  }),
  LockReadout.Match({
    bus: Bus.System,
    interface: PROPERTIES,
    member: "PropertiesChanged",
    path: SENSORS,
    sender: SENSOR_PROXY,
  }),
];
