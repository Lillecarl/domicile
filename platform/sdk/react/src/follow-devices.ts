// Reads what a shell shows of the machine's hardware again whenever the kernel
// says a device of its kind changed, rather than on a timer: an idle desk then
// reads nothing.

import type { Result } from "@cprussin/option-result";
import type { Files } from "@domicile-desktop/sdk/desktop/files";
import type {
  Listened,
  Listening,
  SystemError,
} from "@domicile-desktop/sdk/system";
import { WatchState } from "@domicile-desktop/sdk/system";

/** The calls {@link followDevices} makes. */
export type DevicesDesktop = {
  readonly files: Pick<Files, "watchDevices">;
};

/** How often {@link followDevices} reads when the desktop can't watch. */
export const FALLBACK_MS = 10_000;

/** Calls `tick` every `ms` until the returned function is called. */
export type Every = (ms: number, tick: () => void) => () => void;

const everyInterval: Every = (ms, tick) => {
  const timer = setInterval(() => {
    tick();
  }, ms);
  return () => {
    clearInterval(timer);
  };
};

/**
 * Calls `onValue` with what `read` finds now, and again after each change to
 * a device of `subsystems` (or a compositor restart) when it differs from the
 * last report. Changes heard during a read make one more read. A watch the
 * desktop refuses or ends is logged, and `read` runs every
 * {@link FALLBACK_MS} instead. Returns a function that stops.
 */
export const followDevices = <T extends NonNullable<unknown>>(
  domicile: DevicesDesktop,
  subsystems: string[],
  read: () => Promise<Result<T, SystemError>>,
  onValue: (value: Result<T, SystemError>) => void,
  every: Every = everyInterval,
): (() => void) => {
  const watch = new WatchState<Listened<string>>();
  const shown: { last: string | undefined } = { last: undefined };
  const report = (value: Result<T, SystemError>) => {
    const now = JSON.stringify(
      value.match<unknown>({
        Err: (error) => error,
        // A `Map` is `{}` to JSON.
        Ok: (found) => (found instanceof Map ? [...found] : found),
      }),
    );
    if (!watch.stopped && now !== shown.last) {
      shown.last = now;
      onValue(value);
    }
  };
  const reread = coalesced(async () => {
    report(await read());
  });
  const clock: { stop: (() => void) | undefined } = { stop: undefined };
  const fallBack = (why: unknown) => {
    // biome-ignore lint/suspicious/noConsole: surfacing a lost watch
    console.error(
      "Can't watch the hardware; reading on a timer",
      subsystems,
      why,
    );
    if (!watch.stopped) {
      clock.stop = every(FALLBACK_MS, reread);
    }
  };
  follow(domicile, subsystems, watch, reread, fallBack).catch(fallBack);
  return () => {
    watch.stop();
    clock.stop?.();
  };
};

/**
 * Runs `task` now, or once more after the run in flight when called during
 * it, however often. A failed run is logged.
 */
const coalesced = (task: () => Promise<void>): (() => Promise<void>) => {
  const state: { running: Promise<void> | undefined; again: boolean } = {
    again: false,
    running: undefined,
  };
  const run = async () => {
    do {
      state.again = false;
      try {
        await task();
      } catch (error) {
        // biome-ignore lint/suspicious/noConsole: a read that throws is a bug
        console.error("Failed to read the hardware", error);
      }
    } while (state.again);
    state.running = undefined;
  };
  return () => {
    if (state.running === undefined) {
      state.running = run();
    } else {
      state.again = true;
    }
    return state.running;
  };
};

/** Listen, read, then read again on each change heard, until the watch ends. */
const follow = async (
  domicile: DevicesDesktop,
  subsystems: string[],
  watch: WatchState<Listened<string>>,
  reread: () => Promise<void>,
  fallBack: (why: unknown) => void,
): Promise<void> => {
  // Listen before reading, so a change between the two is not missed.
  const watched = await domicile.files.watchDevices(subsystems);
  const listening = watched.match<Listening<Listened<string>> | undefined>({
    Err: (error) => {
      fallBack(error);
      return undefined;
    },
    Ok: (found) => {
      watch.listen(found);
      return found;
    },
  });
  const first = reread();
  if (listening === undefined) {
    return first;
  }
  const reader = listening.items.getReader();
  try {
    for (
      let next = await reader.read();
      !next.done;
      next = await reader.read()
    ) {
      void reread();
    }
  } catch (error) {
    listening.stop();
    throw error;
  }
  (await listening.ended).match({
    Err: fallBack,
    Ok: () => {
      /* stopped by the caller */
    },
  });
};
