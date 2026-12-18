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

import { FALLBACK_MS, followDevices } from "./follow-devices";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A device watch the test feeds, and the subsystems it was asked for. */
const fakeDevices = () => {
  const asked: string[][] = [];
  let push: (item: Listened<string>) => void = () => {
    throw new Error("the watch has not started");
  };
  const stopped = { now: false };
  let end: (ended: Result<"stopped", SystemError>) => void = () => {
    throw new Error("the watch has not started");
  };
  const ended = new Promise<Result<"stopped", SystemError>>((resolve) => {
    end = resolve;
  });
  const listening: Listening<Listened<string>> = {
    ended,
    items: new ReadableStream({
      start: (controller) => {
        push = (item) => {
          controller.enqueue(item);
        };
        // A watch's items end as it does.
        void ended.then(() => {
          controller.close();
        });
      },
    }),
    stop: () => {
      stopped.now = true;
    },
  };
  return {
    asked,
    domicile: {
      files: {
        watchDevices: (subsystems: string[]) => {
          asked.push(subsystems);
          return Promise.resolve(
            Ok<Listening<Listened<string>>, SystemError>(listening),
          );
        },
      },
    },
    fail: async (error: SystemError) => {
      end(Err(error));
      await settle();
    },
    push: async (item: Listened<string>) => {
      push(item);
      await settle();
    },
    stopped,
  };
};

/** A clock the test ticks, and the periods asked of it. */
const heldClock = () => {
  const ticks: (() => void)[] = [];
  const periods: number[] = [];
  const stopped = { now: false };
  return {
    every: (ms: number, tick: () => void) => {
      periods.push(ms);
      ticks.push(tick);
      return () => {
        stopped.now = true;
      };
    },
    periods,
    stopped,
    tick: async () => {
      for (const tick of ticks) {
        tick();
      }
      await settle();
    },
  };
};

const refused = { kind: SystemErrorKind.Other, message: "no netlink" };

describe(followDevices, () => {
  it("reports now, then again after a change that differs, until stopped", async () => {
    const devices = fakeDevices();
    const present = { now: true };
    const heard: Result<boolean, SystemError>[] = [];
    const stop = followDevices(
      devices.domicile,
      ["sound"],
      () => Promise.resolve(Ok<boolean, SystemError>(present.now)),
      (found) => {
        heard.push(found);
      },
    );

    await settle();
    await devices.push(Heard.Heard("sound"));
    present.now = false;
    await devices.push(Heard.Heard("sound"));
    expect(devices.asked).toEqual([["sound"]]);
    expect(heard).toEqual([Ok(true), Ok(false)]);

    stop();
    expect(devices.stopped.now).toBe(true);
    present.now = true;
    await devices.push(Heard.Heard("sound"));
    expect(heard).toHaveLength(2);
  });

  it("reads again after a compositor restart", async () => {
    const devices = fakeDevices();
    const present = { now: true };
    const heard: Result<boolean, SystemError>[] = [];
    followDevices(
      devices.domicile,
      ["power_supply"],
      () => Promise.resolve(Ok<boolean, SystemError>(present.now)),
      (found) => {
        heard.push(found);
      },
    );

    await settle();
    present.now = false;
    await devices.push(Heard.Missed());
    expect(heard).toEqual([Ok(true), Ok(false)]);
  });

  it("reads on a timer when the desktop refuses the watch", async () => {
    const clock = heldClock();
    const present = { now: true };
    const heard: Result<boolean, SystemError>[] = [];
    const stop = followDevices(
      {
        files: {
          watchDevices: () =>
            Promise.resolve(
              Err<Listening<Listened<string>>, SystemError>(refused),
            ),
        },
      },
      ["net"],
      () => Promise.resolve(Ok<boolean, SystemError>(present.now)),
      (found) => {
        heard.push(found);
      },
      clock.every,
    );

    await settle();
    present.now = false;
    await clock.tick();
    expect(clock.periods).toEqual([FALLBACK_MS]);
    expect(heard).toEqual([Ok(true), Ok(false)]);
    stop();
    expect(clock.stopped.now).toBe(true);
  });

  it("keeps what it read and reads on a timer once the watch fails", async () => {
    const devices = fakeDevices();
    const clock = heldClock();
    const present = { now: true };
    const heard: Result<boolean, SystemError>[] = [];
    followDevices(
      devices.domicile,
      ["sound"],
      () => Promise.resolve(Ok<boolean, SystemError>(present.now)),
      (found) => {
        heard.push(found);
      },
      clock.every,
    );

    await settle();
    await devices.fail(refused);
    expect(heard).toEqual([Ok(true)]);
    present.now = false;
    await clock.tick();
    expect(heard).toEqual([Ok(true), Ok(false)]);
  });

  it("reads once more for any number of changes heard during a read", async () => {
    const devices = fakeDevices();
    const reads = { count: 0 };
    const pending: (() => void)[] = [];
    followDevices(
      devices.domicile,
      ["net"],
      () => {
        reads.count += 1;
        return new Promise<Result<number, SystemError>>((resolve) => {
          pending.push(() => {
            resolve(Ok(reads.count));
          });
        });
      },
      () => {
        /* only the reads count */
      },
    );

    await settle();
    await devices.push(Heard.Heard("net"));
    await devices.push(Heard.Heard("net"));
    await devices.push(Heard.Heard("net"));
    expect(reads.count).toBe(1);
    pending.shift()?.();
    await settle();
    expect(reads.count).toBe(2);
    pending.shift()?.();
    await settle();
    expect(reads.count).toBe(2);
  });

  it("stops the watch when stopped before the desktop answers", async () => {
    const devices = fakeDevices();
    const stop = followDevices(
      devices.domicile,
      ["sound"],
      () => Promise.resolve(Ok<boolean, SystemError>(true)),
      () => {
        /* not under test */
      },
    );

    stop();
    await settle();
    expect(devices.stopped.now).toBe(true);
  });

  it("keeps listening after a read that throws", async () => {
    const devices = fakeDevices();
    const reads = { count: 0 };
    const heard: Result<number, SystemError>[] = [];
    followDevices(
      devices.domicile,
      ["sound"],
      () => {
        reads.count += 1;
        return reads.count === 1
          ? Promise.reject(new Error("a bug"))
          : Promise.resolve(Ok<number, SystemError>(reads.count));
      },
      (found) => {
        heard.push(found);
      },
    );

    await settle();
    await devices.push(Heard.Heard("sound"));
    expect(devices.stopped.now).toBe(false);
    expect(heard).toEqual([Ok(2)]);
  });
});
