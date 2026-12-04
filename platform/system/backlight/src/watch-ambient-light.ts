// The ambient light sensor, from iio-sensor-proxy over the system bus, for
// automatic brightness. See https://gitlab.freedesktop.org/hadess/iio-sensor-proxy.

import type { Option, Result } from "@cprussin/option-result";
import { Err, None, Ok, Some } from "@cprussin/option-result";
import type { Dbus } from "@domicile-desktop/sdk/desktop/dbus";
import type { Properties } from "@domicile-desktop/sdk/desktop/dbus-properties";
import {
  allProperties,
  propertiesSchema,
  variant,
  watchProperties,
} from "@domicile-desktop/sdk/desktop/dbus-properties";
import type { Listening, SystemError } from "@domicile-desktop/sdk/system";
import { Bus, SystemErrorKind } from "@domicile-desktop/sdk/system";
import { z } from "zod";

const PROXY = "net.hadess.SensorProxy";
const PATH = "/net/hadess/SensorProxy";
const SENSORS = {
  bus: Bus.System,
  destination: PROXY,
  interface: PROXY,
  path: PATH,
};
const NO_SERVICE = "org.freedesktop.DBus.Error.ServiceUnknown";

/** The calls {@link watchAmbientLight} makes. */
export type SensorBus = { readonly dbus: Pick<Dbus, "call" | "match"> };

/**
 * The light level as the first item, then after each change, or `None` on a
 * machine without a sensor or without iio-sensor-proxy.
 *
 * The level is in lux, or in the sensor's own units on a sensor that reports
 * no lux. Claims the sensor, which keeps it reading, until `stop`. Claims it
 * again after a compositor restart, whose bus connection held the claim.
 */
export const watchAmbientLight = async (
  bus: SensorBus,
): Promise<Result<Option<Listening<number>>, SystemError>> =>
  (await allProperties(bus.dbus, SENSORS, sensorsSchema)).match({
    Err: (error) =>
      Promise.resolve(
        error.kind === SystemErrorKind.Dbus &&
          error.message.startsWith(NO_SERVICE)
          ? Ok(None())
          : Err(error),
      ),
    Ok: async (read) =>
      read.HasAmbientLight
        ? (await watchProperties(bus.dbus, SENSORS, () => claimed(bus))).map(
            (watch) =>
              Some({
                ended: watch.ended,
                items: watch.items.pipeThrough(levels()),
                stop: () => {
                  watch.stop();
                  release(bus);
                },
              }),
          )
        : Ok(None()),
  });

const sensorsSchema = z.looseObject({
  HasAmbientLight: variant(z.boolean()),
  LightLevel: variant(z.number()),
});

const call = (bus: SensorBus, member: string) =>
  bus.dbus.call({
    bus: Bus.System,
    destination: PROXY,
    interface: PROXY,
    member,
    path: PATH,
  });

/**
 * Claims the sensor, then reads its properties: the level it measured since
 * the claim. A new compositor claims it again, its bus connection being new.
 */
const claimed = async (
  bus: SensorBus,
): Promise<Result<Properties, SystemError>> =>
  (await call(bus, "ClaimLight")).andThenAsync(() =>
    allProperties(bus.dbus, SENSORS, propertiesSchema),
  );

const release = (bus: SensorBus): void => {
  call(bus, "ReleaseLight")
    .then((result) => {
      result.match({
        Err: logRelease,
        Ok: () => undefined,
      });
    })
    .catch(logRelease);
};

const logRelease = (error: unknown): void => {
  // biome-ignore lint/suspicious/noConsole: a background release has no caller to tell
  console.error("could not release the ambient light sensor", error);
};

/** Each level the sensor's properties hold, when it changes. */
const levels = () => {
  const reported: { last?: number } = {};
  return new TransformStream<Properties, number>({
    transform: (properties, controller) => {
      const level = sensorsSchema.parse(properties).LightLevel;
      if (level !== reported.last) {
        reported.last = level;
        controller.enqueue(level);
      }
    },
  });
};
