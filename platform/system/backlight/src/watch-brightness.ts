// Watches the screen's backlight.
//
// inotify sees no change to a file under `/sys`, so the watch runs
// `udevadm monitor` and reads the backlight again on each kernel uevent.

import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import type { Processes } from "@domicile-desktop/sdk/desktop/processes";
import type {
  Exit,
  Subprocess,
  SystemError,
} from "@domicile-desktop/sdk/system";
import { SystemErrorKind } from "@domicile-desktop/sdk/system";

import type { SysfsHost } from "./read-backlight";
import { levelOf, readBacklight } from "./read-backlight";

/** Starts a udevadm that prints a line for each backlight uevent. */
const monitor = (host: WatchHost) =>
  host.processes.spawn([
    "udevadm",
    "monitor",
    "--kernel",
    "--subsystem-match=backlight",
  ]);

/** How often to read again without a uevent: firmware keys may send none. */
const BACKSTOP_MS = 120_000;

/** The calls {@link watchBrightness} makes. */
export type WatchHost = SysfsHost & {
  readonly processes: Pick<Processes, "spawn">;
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
 * - Runs `udevadm` from the compositor's `PATH`. Works while the desktop is
 *   locked.
 * - Runs `udevadm` again under the next compositor when the compositor exits,
 *   and reads then. See "A compositor restart" in
 *   docs/architecture/ENGINE-FORK.md.
 */
export const watchBrightness = async (
  host: WatchHost,
  onLevel: (level: number) => void,
  every: typeof everyInterval = everyInterval,
): Promise<Result<BrightnessWatch, SystemError>> =>
  (await monitor(host)).map((udevadm) => {
    const watch: Watching = {
      failure: undefined,
      reading: Promise.resolve(),
      shown: undefined,
      stopped: false,
      udevadm,
    };
    const reread = () => {
      watch.reading = watch.reading.then(() => readOnce(host, watch, onLevel));
    };
    reread();
    const stopClock = every(BACKSTOP_MS, reread);
    return {
      ended: ended(host, watch, reread, stopClock),
      stop: () => {
        watch.stopped = true;
        watch.udevadm.kill();
      },
    };
  });

/** Calls `tick` every `ms`, until the returned function is called. */
const everyInterval = (ms: number, tick: () => void): (() => void) => {
  const id = setInterval(tick, ms);
  return () => {
    clearInterval(id);
  };
};

type Watching = {
  /** The level last reported, in whole percent; `undefined` with no backlight. */
  shown: number | undefined;
  /** The reads in order, so a slow one cannot report after a newer one. */
  reading: Promise<void>;
  stopped: boolean;
  failure: SystemError | undefined;
  /** The one running: a new one under each new compositor. */
  udevadm: Subprocess;
};

const readOnce = async (
  host: SysfsHost,
  watch: Watching,
  onLevel: (level: number) => void,
): Promise<void> => {
  const read = await readBacklight(host);
  if (!watch.stopped && watch.failure === undefined) {
    read.match({
      // udevadm ends with it, and the read after the next one starts stands in.
      Err: (error) => {
        if (error.kind !== SystemErrorKind.CompositorGone) {
          watch.failure = error;
          watch.udevadm.kill();
        }
      },
      Ok: (backlight) => {
        const level = backlight.map(levelOf);
        const shown = level.match({
          None: () => undefined,
          Some: (now) => Math.round(now * 100),
        });
        if (shown !== watch.shown) {
          watch.shown = shown;
          level.match({ None: () => undefined, Some: onLevel });
        }
      },
    });
  }
};

/**
 * Reads `udevadm`'s lines until it exits, then says why it did. One the
 * compositor took with it is started again.
 */
const ended = async (
  host: WatchHost,
  watch: Watching,
  reread: () => void,
  stopClock: () => void,
): Promise<Result<"stopped", SystemError>> => {
  let exit: Result<Exit, SystemError>;
  for (;;) {
    await eachLine(watch.udevadm.stdout, (line) => {
      if (line.startsWith("KERNEL[")) {
        reread();
      }
    });
    exit = await watch.udevadm.exited;
    if (watch.stopped || watch.failure !== undefined || !isGone(exit)) {
      break;
    }
    const next = await respawn(host);
    const running = next.match({
      Err: (error) => {
        exit = Err(error);
        return false;
      },
      Ok: (udevadm) => {
        watch.udevadm = udevadm;
        if (watch.stopped) {
          udevadm.kill();
        }
        reread();
        return true;
      },
    });
    if (!running) {
      break;
    }
  }
  stopClock();
  await watch.reading;
  if (watch.failure !== undefined) {
    return Err(watch.failure);
  } else if (watch.stopped) {
    return Ok("stopped");
  } else {
    return exit.andThen((exited) => Err(unexpectedExit(exited)));
  }
};

const eachLine = async (
  stream: ReadableStream<Uint8Array>,
  onLine: (line: string) => void,
): Promise<void> => {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let unfinished = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    const lines = (unfinished + decoder.decode(value, { stream: true })).split(
      "\n",
    );
    unfinished = lines.pop() ?? "";
    for (const line of lines) {
      onLine(line);
    }
  }
};

/** udevadm under the next compositor, past any that exits before it starts. */
const respawn = async (
  host: WatchHost,
): Promise<Result<Subprocess, SystemError>> => {
  for (;;) {
    const next = await monitor(host);
    if (!isGone(next)) {
      return next;
    }
  }
};

const isGone = <T extends NonNullable<unknown>>(
  answer: Result<T, SystemError>,
): boolean =>
  answer.match({
    Err: (error) => error.kind === SystemErrorKind.CompositorGone,
    Ok: () => false,
  });

const unexpectedExit = ({ code, signal }: Exit): SystemError => ({
  kind: SystemErrorKind.Other,
  message:
    code === undefined
      ? `udevadm monitor was killed by signal ${signal}`
      : `udevadm monitor exited with code ${code}`,
});
