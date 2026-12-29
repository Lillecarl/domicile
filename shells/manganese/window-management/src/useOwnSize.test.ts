import { afterEach, beforeEach, describe, expect, it, jest } from "bun:test";
import { FakeDesktop, fakeWindow } from "@domicile-desktop/sdk/fake-desktop";
import { act, renderHook } from "@testing-library/react";

import { useOwnSize } from "./useOwnSize";

/** What the client draws, `[width, height]`. */
type Drawn = readonly [width: number, height: number];

/** A client window drawn at `drawn` in a box of `box`. */
const setUp = (drawn: Drawn, box: Drawn | undefined) => {
  const host = new FakeDesktop();
  const asked: Drawn[] = [];
  const draws = ([width, height]: Drawn) => {
    act(() => {
      host.set({
        windows: { list: [fakeWindow("mpv", { height, width })] },
      });
    });
  };
  draws(drawn);
  const { rerender } = renderHook(
    ({ held }: { held: Drawn | undefined }) => {
      useOwnSize({
        appId: "mpv",
        box:
          held === undefined ? undefined : { height: held[1], width: held[0] },
        onOwnSize: (by) => {
          asked.push([by.width, by.height]);
        },
        windows: host.domicile.windows,
      });
    },
    { initialProps: { held: box } },
  );
  return {
    asked,
    draws,
    moves: (held: Drawn | undefined) => {
      rerender({ held });
    },
  };
};

const wait = (ms: number) => {
  act(() => {
    jest.advanceTimersByTime(ms);
  });
};

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("useOwnSize", () => {
  it("asks for the size a client gave its own window", () => {
    const { asked, draws } = setUp([300, 200], [300, 200]);
    draws([700, 500]);
    wait(100);

    expect(asked).toStrictEqual([[400, 300]]);
  });

  it("asks once for a client that grows frame by frame", () => {
    const { asked, draws } = setUp([300, 200], [300, 200]);
    for (const height of [220, 240, 260, 280]) {
      draws([300, height]);
      wait(16);
    }
    wait(100);

    expect(asked).toStrictEqual([[0, 80]]);
  });

  it("asks for the shape a client kept, once it had time to answer", () => {
    // mpv given a box of another shape than its film.
    const { asked, draws, moves } = setUp([640, 360], [640, 360]);
    moves([640, 500]);
    wait(100);
    draws([640, 361]);

    expect(asked).toStrictEqual([]);
    wait(1000);
    expect(asked).toStrictEqual([[0, -139]]);
  });

  it("lets a client catch up with a box", () => {
    const { asked, draws, moves } = setUp([300, 200], [300, 200]);
    moves([500, 400]);
    draws([400, 300]);
    draws([500, 400]);
    wait(1000);

    expect(asked).toStrictEqual([]);
  });

  it("waits longer for a client that has drawn nothing new", () => {
    // A busy one, whose old frame says nothing about the new box.
    const { asked, draws, moves } = setUp([1500, 900], [1500, 900]);
    moves([1200, 700]);
    wait(1500);
    draws([1200, 675]);
    wait(500);

    expect(asked).toStrictEqual([[0, -25]]);
  });

  it("asks for a size a client never leaves", () => {
    const { asked, moves } = setUp([640, 360], [640, 360]);
    moves([640, 500]);
    wait(2000);

    expect(asked).toStrictEqual([[0, -140]]);
  });

  it("asks nothing for a rounded pixel", () => {
    const { asked, draws } = setUp([300, 200], [300, 200]);
    draws([299, 201]);
    wait(1000);

    expect(asked).toStrictEqual([]);
  });

  it("asks nothing while it has no box, as in a tile", () => {
    const { asked, draws } = setUp([300, 200], undefined);
    draws([700, 500]);
    wait(1000);

    expect(asked).toStrictEqual([]);
  });

  it("stops at a client that never draws the size it asked for", () => {
    const { asked, draws, moves } = setUp([300, 200], [300, 200]);
    for (const step of [1, 2, 3, 4, 5, 6]) {
      const size = 300 - 10 * step;
      draws([size, 200]);
      wait(100);
      // The shell gives it what it asked for, and it answers with less.
      if (asked.length === step) {
        moves([size, 200]);
      }
    }
    wait(1000);

    expect(asked).toStrictEqual([
      [-10, 0],
      [-10, 0],
      [-10, 0],
    ]);
  });

  it("follows a client that resizes again later", () => {
    const { asked, draws, moves } = setUp([300, 200], [300, 200]);
    draws([700, 500]);
    wait(100);
    moves([700, 500]);
    wait(1000);
    draws([300, 200]);
    wait(100);

    expect(asked).toStrictEqual([
      [400, 300],
      [-400, -300],
    ]);
  });

  it("follows a client however often it resizes", () => {
    const { asked, draws, moves } = setUp([300, 200], [300, 200]);
    const sizes = [700, 300, 700, 300, 700, 300];
    for (const size of sizes) {
      draws([size, 200]);
      wait(100);
      moves([size, 200]);
      wait(1000);
    }

    expect(asked).toHaveLength(sizes.length);
  });
});
