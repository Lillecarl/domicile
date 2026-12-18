// Watches the screen's backlight.
//
// inotify sees no change to a file under `/sys`, so the watch hears the
// kernel's backlight uevents (`files.watchDevices`) and reads again on each.

import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import type { Files } from "@domicile-desktop/sdk/desktop/files";
import type {
  Listened,
  Listening,
  SystemError,
} from "@domicile-desktop/sdk/system";
import { SystemErrorKind } from "@domicile-desktop/sdk/system";

import type { SysfsHost } from "./read-backlight";
import { levelOf, readBacklight } from "./read-backlight";

/** How often to read again without a uevent: firmware keys may send none. */
const BACKSTOP_MS = 120_000;

/** The calls {@link watchBrightness} makes. */
export type WatchHost = SysfsHost & {
  readonly files: Pick<Files, "watchDevices">;
};

export type BrightnessWatch = {
  stop: () => void;
  /** `Ok` after {@link BrightnessWatch.stop}, `Err` if the watch broke. */
  ended: Promise<Result<"stopped", SystemError>>;
};

/**
 * Calls `onLevel` with the backlight's level from 0 to 1, now and after each
 * change.
 *
 * - Reports only a move of a whole percent, since the slider shows no finer.
 * - Never called on a machine without a backlight. A backlight that goes away
 *   and comes back is reported again.
 * - Works while the desktop is locked.
 * - Reads again under the next compositor when the compositor exits. See "A
 *   compositor restart" in docs/architecture/ENGINE-FORK.md.
 */
export const watchBrightness = async (
  host: WatchHost,
  onLevel: (level: number) => void,
  every: typeof everyInterval = everyInterval,
): Promise<Result<BrightnessWatch, SystemError>> =>
  (await host.files.watchDevices(["backlight"])).map((listening) => {
    const watch = new Watching(listening);
    const reread = () => {
      watch.queue(() => readOnce(host, watch, onLevel));
    };
    reread();
    const stopClock = every(BACKSTOP_MS, reread);
    return {
      ended: ended(watch, reread, stopClock),
      stop: () => {
        watch.stop();
      },
    };
  });

/** Calls `tick` every `ms`, until the returned function is called. */
const everyInterval = (ms: number, tick: () => void): (() => void) => {
  const id = setInterval(() => {
    tick();
  }, ms);
  return () => {
    clearInterval(id);
  };
};

/** A watch's state, shared by its reads, its loop and its stop. */
class Watching {
  /** The level last reported, in whole percent; `undefined` with no backlight. */
  #shown: number | undefined;
  /** The reads in order, so a slow one cannot report after a newer one. */
  #reading = Promise.resolve();
  #stopped = false;
  #failure: SystemError | undefined;
  readonly listening: Listening<Listened<string>>;

  constructor(listening: Listening<Listened<string>>) {
    this.listening = listening;
  }

  get stopped(): boolean {
    return this.#stopped;
  }

  get failure(): SystemError | undefined {
    return this.#failure;
  }

  /** The read in flight, or the last one. */
  get reading(): Promise<void> {
    return this.#reading;
  }

  /** Runs `read` after every read queued before it. */
  queue(read: () => Promise<void>): void {
    this.#reading = this.#reading.then(read);
  }

  /** Whether `shown` differs from the level last reported, keeping it if so. */
  changedTo(shown: number | undefined): boolean {
    if (shown === this.#shown) {
      return false;
    }
    this.#shown = shown;
    return true;
  }

  /** Ends the watch on `error`. */
  fail(error: SystemError): void {
    this.#failure = error;
    this.listening.stop();
  }

  stop(): void {
    this.#stopped = true;
    this.listening.stop();
  }
}

const readOnce = async (
  host: SysfsHost,
  watch: Watching,
  onLevel: (level: number) => void,
): Promise<void> => {
  const read = await readBacklight(host);
  if (!watch.stopped && watch.failure === undefined) {
    read.match({
      // The watch hears the next one start, and reads again then.
      Err: (error) => {
        if (error.kind !== SystemErrorKind.CompositorGone) {
          watch.fail(error);
        }
      },
      Ok: (backlight) => {
        const level = backlight.map(levelOf);
        const shown = level.match({
          None: () => undefined,
          Some: (now) => Math.round(now * 100),
        });
        if (watch.changedTo(shown)) {
          level.match({ None: () => undefined, Some: onLevel });
        }
      },
    });
  }
};

/** Reads again on each change heard, until the watch ends, then says why. */
const ended = async (
  watch: Watching,
  reread: () => void,
  stopClock: () => void,
): Promise<Result<"stopped", SystemError>> => {
  const reader = watch.listening.items.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    reread();
  }
  const end = await watch.listening.ended;
  stopClock();
  await watch.reading;
  if (watch.failure !== undefined) {
    return Err(watch.failure);
  } else if (watch.stopped) {
    return Ok("stopped");
  } else {
    return end;
  }
};
