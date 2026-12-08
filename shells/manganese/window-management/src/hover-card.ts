// How long the pointer rests on a tab before its card opens, as in Chrome: a
// narrow tab, whose title is cut shorter, opens it sooner.

import { TAB_WIDTH } from "./tree/frames";

/** The wait on the narrowest tab, in ms. */
const SOONEST_MS = 300;

/** The wait on a tab at its full width, in ms. */
const LATEST_MS = 800;

/**
 * A tab this narrow or narrower, which shows little more than its icon, opens
 * its card after `SOONEST_MS`, in px.
 */
const NARROWEST_TAB = 40;

/**
 * How long, in ms, the pointer rests on a tab `width` px wide before its card
 * opens: Chrome's log scale from `SOONEST_MS` at `NARROWEST_TAB` to
 * `LATEST_MS` at `TAB_WIDTH`. A stack's bar, wider than any tab, waits as
 * long as a full tab.
 */
export const hoverCardDelay = (width: number): number =>
  width <= NARROWEST_TAB
    ? SOONEST_MS
    : SOONEST_MS +
      (LATEST_MS - SOONEST_MS) *
        Math.min(
          1,
          Math.log(width - NARROWEST_TAB + 1) /
            Math.log(TAB_WIDTH - NARROWEST_TAB + 1),
        );
