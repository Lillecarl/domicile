import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import { logger } from "@domicile-desktop/sdk/logger";
import { brightnessSetter } from "./set-brightness";
import type { BrightnessWatch } from "./watch-brightness";
import { watchBrightness } from "./watch-brightness";

const log = logger("brightness");

/** The backlight as the bar's brightness item uses it. */
export type Backlight = {
  /**
   * Calls `onLevel` with the level (0 to 1) now and after each change, and
   * returns a function that stops watching. Never called on a machine without
   * a backlight.
   */
  watch: (onLevel: (level: number) => void) => () => void;
  /**
   * Ask for a level from 0 to 1. The watch reports it once it is set, and
   * `onRefused` is called if it can't be.
   */
  set: (level: number, onRefused?: () => void) => void;
};

/** The backlight through `domicile`'s system calls. Failures are logged. */
export const hostBacklight = (domicile: Domicile): Backlight => {
  const set = brightnessSetter(domicile);
  return {
    set: (level, onRefused) => {
      set(level)
        .then((result) => {
          result.match({
            Err: (error) => {
              logFailure("set")(error);
              onRefused?.();
            },
            Ok: () => undefined,
          });
        })
        .catch(logFailure("set"));
    },
    watch: (onLevel) => {
      const started = watchBrightness(domicile, onLevel).then((result) =>
        result.match<BrightnessWatch | undefined>({
          Err: (error) => {
            logFailure("watch")(error);
            return undefined;
          },
          Ok: (watch) => {
            watch.ended
              .then((ended) => {
                ended.match({ Err: logFailure("watch"), Ok: () => undefined });
              })
              .catch(logFailure("watch"));
            return watch;
          },
        }),
      );
      return () => {
        started
          .then((watch) => {
            watch?.stop();
          })
          .catch(logFailure("watch"));
      };
    },
  };
};

const logFailure =
  (doing: "set" | "watch") =>
  (error: unknown): void => {
    log.error(`could not ${doing} the brightness`, error);
  };
