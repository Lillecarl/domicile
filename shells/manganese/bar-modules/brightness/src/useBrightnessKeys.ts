import type { SharedBacklight } from "@domicile-desktop/system-backlight/shared-backlight";
import { useEffect, useMemo, useRef } from "react";

/** How far one press moves the brightness. Matches the wheel over the bar's icon. */
const STEP = 0.05;

/**
 * What the brightness keys do. Each returns the level it asked for, or
 * `undefined` when it did nothing.
 */
export type BrightnessKeys = {
  up: () => number | undefined;
  down: () => number | undefined;
};

/**
 * The brightness keys.
 *
 * Holds the backlight's watch while mounted, so a press reads the latest level
 * even when no bar shows the brightness. A press does nothing without a
 * backlight.
 *
 * A press goes on from the level the last one asked for, not from the
 * backlight's own. A panel with ten steps or fewer rounds one press back to
 * where it was and reports nothing, and while a key is held the reports run
 * late.
 */
export const useBrightnessKeys = ({
  level,
  set,
}: SharedBacklight): BrightnessKeys => {
  const run = useRef<Run | undefined>(undefined);
  useEffect(
    () =>
      level.subscribe(() => {
        const reading = level.current();
        if (
          run.current !== undefined &&
          reading !== undefined &&
          isOnTheWay(run.current, reading)
        ) {
          run.current = { asked: run.current.asked, reading };
        } else {
          run.current = undefined;
        }
      }),
    [level],
  );

  return useMemo(() => {
    const step = (by: number) => {
      const reading = level.current();
      if (reading === undefined) {
        return undefined;
      } else {
        const asked = run.current?.asked ?? reading;
        const now =
          by < 0 ? Math.min(asked, reading) : Math.max(asked, reading);
        const next = Math.min(
          1,
          Math.max(0, Math.round((now + by) * 100) / 100),
        );
        run.current = { asked: next, reading };
        set(next, () => {
          run.current = undefined;
        });
        return next;
      }
    };
    return {
      down: () => step(-STEP),
      up: () => step(STEP),
    };
  }, [level, set]);
};

/** A press the backlight has yet to catch up with. */
type Run = {
  /** The level asked for. */
  readonly asked: number;
  /** The backlight's level, last read. */
  readonly reading: number;
};

/**
 * Whether `level`, just reported, is on the way to the one `run` asked for, as
 * an earlier press's is. Any other was set by something else, and ends the run.
 */
const isOnTheWay = ({ asked, reading }: Run, level: number): boolean =>
  level >= Math.min(asked, reading) && level <= Math.max(asked, reading);
