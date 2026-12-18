import { describe, expect, it } from "bun:test";
import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import type {
  Listened,
  Listening,
  SystemError,
} from "@domicile-desktop/sdk/system";
import {
  Listened as Heard,
  SystemErrorKind,
} from "@domicile-desktop/sdk/system";

import type { Devices } from "./fake-system";
import { fakeSysfs, THINKPAD } from "./fake-system";
import type { BrightnessWatch } from "./watch-brightness";
import { watchBrightness } from "./watch-brightness";

const LOCKED: SystemError = {
  kind: SystemErrorKind.Locked,
  message: "the desktop is locked",
};

const GONE: SystemError = {
  kind: SystemErrorKind.CompositorGone,
  message: "the compositor exited",
};

/** A panel out of 10000, fine enough to move by less than a percent. */
const fine = (brightness: number): Devices => ({
  panel: {
    brightness: `${brightness}\n`,
    max_brightness: "10000\n",
    type: "raw\n",
  },
});

/** A machine with a device watch the test speaks for and a clock it turns. */
const machine = (devices: Devices | undefined) => {
  const sysfs = fakeSysfs(devices);
  /** Each listing of `/sys/class/backlight`: one per read. */
  const listings: (() => void)[] = [];
  let listed = 0;
  let items: ReadableStreamDefaultController<Listened<string>> | undefined;
  const ended = Promise.withResolvers<Result<"stopped", SystemError>>();
  const watched: string[][] = [];
  const stopped = { count: 0 };
  const listening: Listening<Listened<string>> = {
    ended: ended.promise,
    items: new ReadableStream({
      start: (controller) => {
        items = controller;
      },
    }),
    stop: () => {
      stopped.count += 1;
    },
  };
  const timers: { ms: number; tick: () => void; cleared: boolean }[] = [];
  const levels: number[] = [];
  const heard: (() => void)[] = [];
  return {
    /** Ends the watch with `result`, as the desktop would. */
    end: (result: Result<"stopped", SystemError>) => {
      items?.close();
      ended.resolve(result);
    },
    every: (ms: number, tick: () => void) => {
      const timer = { cleared: false, ms, tick };
      timers.push(timer);
      return () => {
        timer.cleared = true;
      };
    },
    /** The kernel announces a backlight change. */
    hear: (item: Listened<string> = Heard.Heard("backlight")) => {
      items?.enqueue(item);
    },
    host: {
      files: {
        ...sysfs.host.files,
        readDir: async (path: string) => {
          const listing = await sysfs.host.files.readDir(path);
          listed += 1;
          for (const waiting of listings.splice(0)) {
            waiting();
          }
          return listing;
        },
        watchDevices: (subsystems: string[]) => {
          watched.push(subsystems);
          return Promise.resolve(
            Ok<Listening<Listened<string>>, SystemError>(listening),
          );
        },
      },
    },
    levels,
    /** How many times the backlight was read. */
    listed: () => listed,
    onLevel: (level: number) => {
      levels.push(level);
      heard.shift()?.();
    },
    /** Resolves once the backlight has been read `count` times. */
    read: async (count: number) => {
      while (listed < count) {
        await new Promise<void>((resolve) => {
          listings.push(resolve);
        });
      }
    },
    set: sysfs.set,
    stopped,
    timers,
    /** Resolves once `count` levels have been reported. */
    until: (count: number) =>
      levels.length >= count
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            heard.push(() => {
              if (levels.length >= count) {
                resolve();
              }
            });
          }),
    watched,
  };
};

const watching = async (
  desk: ReturnType<typeof machine>,
  host: ReturnType<typeof machine>["host"] = desk.host,
): Promise<BrightnessWatch> =>
  (await watchBrightness(host, desk.onLevel, desk.every)).match({
    Err: (error) => {
      throw new Error(`the watch did not start: ${error.message}`);
    },
    Ok: (watch) => watch,
  });

describe("watchBrightness", () => {
  it("reports the level it starts at", async () => {
    const desk = machine(THINKPAD);

    await watching(desk);
    await desk.until(1);

    expect(desk.watched).toStrictEqual([["backlight"]]);
    expect(desk.levels).toStrictEqual([0.6]);
  });

  // Any write through `/sys`, logind's and a brightness key's included, sends
  // a uevent.
  it("reads again when the kernel announces a change", async () => {
    const desk = machine(fine(4200));
    await watching(desk);
    await desk.until(1);

    desk.set(fine(7000));
    desk.hear();
    await desk.until(2);

    expect(desk.levels).toStrictEqual([0.42, 0.7]);
    expect(desk.listed()).toBe(2);
  });

  // The slider shows no finer.
  it("reports only a move of a whole percent", async () => {
    const desk = machine(fine(4200));
    await watching(desk);
    await desk.until(1);

    desk.set(fine(4204));
    desk.hear();
    await desk.read(2);
    desk.set(fine(4300));
    desk.hear();
    await desk.until(2);

    expect(desk.levels).toStrictEqual([0.42, 0.43]);
  });

  it("reports a backlight that comes back", async () => {
    const desk = machine(fine(5000));
    await watching(desk);
    await desk.until(1);

    desk.set(undefined);
    desk.hear();
    await desk.read(2);
    desk.set(fine(5000));
    desk.hear();
    await desk.until(2);

    expect(desk.levels).toStrictEqual([0.5, 0.5]);
  });

  // Firmware brightness keys may send no uevent.
  it("reads again every two minutes", async () => {
    const desk = machine(fine(4200));
    await watching(desk);
    await desk.until(1);

    desk.set(fine(6000));
    for (const timer of desk.timers) {
      timer.tick();
    }
    await desk.until(2);

    expect(desk.timers.map(({ ms }) => ms)).toStrictEqual([120_000]);
    expect(desk.levels).toStrictEqual([0.42, 0.6]);
  });

  it("fails when the desktop refuses the watch", async () => {
    const desk = machine(THINKPAD);

    expect(
      await watchBrightness(
        {
          files: {
            ...desk.host.files,
            watchDevices: () =>
              Promise.resolve(
                Err<Listening<Listened<string>>, SystemError>(LOCKED),
              ),
          },
        },
        desk.onLevel,
        desk.every,
      ),
    ).toStrictEqual(Err(LOCKED));
    expect(desk.timers).toStrictEqual([]);
  });

  it("stops the watch and the clock when stopped", async () => {
    const desk = machine(THINKPAD);
    const watch = await watching(desk);

    watch.stop();
    desk.end(Ok("stopped"));

    expect(await watch.ended).toStrictEqual(Ok("stopped"));
    expect(desk.stopped.count).toBe(1);
    expect(desk.timers.map(({ cleared }) => cleared)).toStrictEqual([true]);
  });

  it("ends with the watch's error when it breaks", async () => {
    const desk = machine(THINKPAD);
    const watch = await watching(desk);

    desk.end(Err(LOCKED));

    expect(await watch.ended).toStrictEqual(Err(LOCKED));
    expect(desk.timers.map(({ cleared }) => cleared)).toStrictEqual([true]);
  });

  // See "A compositor restart" in docs/architecture/ENGINE-FORK.md.
  it("reads again under the next compositor", async () => {
    const desk = machine(fine(4200));
    await watching(desk);
    await desk.until(1);

    desk.set(fine(7000));
    desk.hear(Heard.Missed());
    await desk.until(2);

    expect(desk.levels).toStrictEqual([0.42, 0.7]);
  });

  it("takes a read the compositor exited during for no failure", async () => {
    const desk = machine(fine(4200));
    let reads = 0;
    const watch = await watching(desk, {
      ...desk.host,
      files: {
        ...desk.host.files,
        readDir: async (path) => {
          reads += 1;
          return reads === 2 ? Err(GONE) : await desk.host.files.readDir(path);
        },
      },
    });
    await desk.until(1);

    desk.hear();
    while (reads < 2) {
      await new Promise((settled) => setTimeout(settled, 0));
    }
    desk.set(fine(7000));
    desk.hear(Heard.Missed());
    await desk.until(2);

    expect(desk.levels).toStrictEqual([0.42, 0.7]);
    expect(desk.stopped.count).toBe(0);
    watch.stop();
  });

  it("stops with the error when /sys cannot be read", async () => {
    const desk = machine(THINKPAD);
    const watch = await watching(desk, {
      ...desk.host,
      files: { ...desk.host.files, readDir: async () => Err(LOCKED) },
    });

    while (desk.stopped.count === 0) {
      await new Promise((settled) => setTimeout(settled, 0));
    }
    desk.end(Ok("stopped"));

    expect(await watch.ended).toStrictEqual(Err(LOCKED));
  });
});
