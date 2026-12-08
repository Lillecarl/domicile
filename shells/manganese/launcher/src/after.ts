/**
 * Calls `then` once a wait is over, and returns what cancels it.
 *
 * Hooks that wait take one, defaulting to {@link afterMs}, so a test decides
 * when the wait is over instead of racing the clock.
 */
export type After = (then: () => void) => () => void;

/** An {@link After} that waits `ms` milliseconds. */
export const afterMs =
  (ms: number): After =>
  (then) => {
    const timer = setTimeout(() => {
      then();
    }, ms);
    return () => {
      clearTimeout(timer);
    };
  };
