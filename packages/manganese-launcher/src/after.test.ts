import { afterEach, describe, expect, it, jest } from "bun:test";

import { afterMs } from "./after";

describe("afterMs", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("calls back once the time is up", () => {
    jest.useFakeTimers();
    const called: true[] = [];
    afterMs(50)(() => {
      called.push(true);
    });

    jest.advanceTimersByTime(49);
    expect(called).toStrictEqual([]);
    jest.advanceTimersByTime(1);
    expect(called).toStrictEqual([true]);
  });

  it("calls nothing once canceled", () => {
    jest.useFakeTimers();
    const called: true[] = [];
    const cancel = afterMs(50)(() => {
      called.push(true);
    });

    cancel();
    jest.advanceTimersByTime(50);

    expect(called).toStrictEqual([]);
  });
});
