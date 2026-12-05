// The battery, from UPower's DisplayDevice over the system bus: the combined
// charge of every battery and whether a charger is connected.

import type { Option, Result } from "@cprussin/option-result";
import { None, Some } from "@cprussin/option-result";
import type { Dbus } from "@domicile-desktop/sdk/desktop/dbus";
import type {
  Properties,
  PropertiesOf,
} from "@domicile-desktop/sdk/desktop/dbus-properties";
import {
  allProperties,
  watchProperties,
} from "@domicile-desktop/sdk/desktop/dbus-properties";
import type { Listening, SystemError } from "@domicile-desktop/sdk/system";
import { Bus } from "@domicile-desktop/sdk/system";
import { z } from "zod";

/** UPower's combined device. */
const DISPLAY_DEVICE: PropertiesOf = {
  bus: Bus.System,
  destination: "org.freedesktop.UPower",
  interface: "org.freedesktop.UPower.Device",
  path: "/org/freedesktop/UPower/devices/DisplayDevice",
};

/** UPower's `State`s in which the battery drains: discharging, empty, pending discharge. */
const DRAINING: readonly number[] = [2, 3, 6];

/** The D-Bus calls a reading makes. */
type BusDesktop<K extends keyof Dbus> = { readonly dbus: Pick<Dbus, K> };

export type Battery = {
  /** 0 through 1. */
  charge: number;
  /** Whether a charger is connected: true while charging, full or held. */
  charging: boolean;
  /** How long the charge lasts, while draining and once UPower estimates it. */
  secondsLeft?: number;
};

const deviceSchema = z.looseObject({
  IsPresent: z.object({ value: z.boolean() }),
  Percentage: z.object({ value: z.number() }),
  State: z.object({ value: z.number().int() }),
  // Not on every UPower; 0 until it has an estimate.
  TimeToEmpty: z.object({ value: z.number() }).optional(),
});

/**
 * The battery now, or `None` on a machine without one. Works while the
 * desktop is locked.
 */
export const readBattery = async (
  domicile: BusDesktop<"call">,
): Promise<Result<Option<Battery>, SystemError>> =>
  (await allProperties(domicile.dbus, DISPLAY_DEVICE, deviceSchema)).map(
    batteryOf,
  );

/**
 * The battery now as the first item, then after each change.
 *
 * Listens before it reads, so no change is missed, and reads again after a
 * compositor restart. Works while the desktop is locked.
 */
export const watchBattery = async (
  domicile: BusDesktop<"call" | "match">,
): Promise<Result<Listening<Option<Battery>>, SystemError>> =>
  (await watchProperties(domicile.dbus, DISPLAY_DEVICE)).map((watch) => ({
    ...watch,
    items: watch.items.pipeThrough(
      new TransformStream<Properties, Option<Battery>>({
        transform: (properties, controller) => {
          controller.enqueue(batteryOf(deviceSchema.parse(properties)));
        },
      }),
    ),
  }));

const batteryOf = ({
  IsPresent,
  Percentage,
  State,
  TimeToEmpty,
}: z.infer<typeof deviceSchema>): Option<Battery> => {
  const draining = DRAINING.includes(State.value);
  const secondsLeft = draining ? (TimeToEmpty?.value ?? 0) : 0;
  return IsPresent.value
    ? Some({
        charge: Percentage.value / 100,
        charging: !draining,
        ...(secondsLeft > 0 && { secondsLeft }),
      })
    : None();
};
