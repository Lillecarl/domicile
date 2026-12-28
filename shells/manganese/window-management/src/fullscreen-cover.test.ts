import { describe, expect, it } from "bun:test";

import { fullscreenBoxesOf, underFullscreen } from "./fullscreen-cover";
import type { Placement, Screenful } from "./placement";
import { FULLSCREEN } from "./placement";
import type { Rect } from "./rect";

const LEFT = { height: 1080, width: 1920, x: 0, y: 0 };
const RIGHT = { ...LEFT, x: 1920 };

const placed = (id: string, depth: number, box: Rect): Placement => ({
  bar: { ...box, height: 30 },
  bare: false,
  behind: undefined,
  depth,
  frame: box,
  id,
  selected: true,
  soleTab: true,
  strip: undefined,
  surface: box,
  tabbed: undefined,
});

const showing = (...placements: Placement[]): { screenful: Screenful } => ({
  screenful: { focusBox: undefined, placements, tabs: [] },
});

const TILE = placed("web:1", 0, { ...LEFT, width: 960 });
const VIDEO = placed("web:2", FULLSCREEN, LEFT);

describe("underFullscreen", () => {
  it("holds for a window under the one that fills its screen", () => {
    const boxes = fullscreenBoxesOf([showing(TILE, VIDEO)]);

    expect(underFullscreen(TILE, boxes)).toBe(true);
  });

  it("holds on the next screen for one that fills every screen", () => {
    const across = placed("web:2", FULLSCREEN, { ...LEFT, width: 3840 });
    const beside = placed("web:3", 0, RIGHT);

    expect(
      underFullscreen(
        beside,
        fullscreenBoxesOf([showing(across), showing(beside)]),
      ),
    ).toBe(true);
  });

  it.each([
    ["the fullscreen window", VIDEO],
    ["a dialog over it", placed("web:4", FULLSCREEN + 1, LEFT)],
    ["a window on the next screen", placed("web:5", 0, RIGHT)],
  ])("does not hold for %s", (_, placement) => {
    expect(
      underFullscreen(placement, fullscreenBoxesOf([showing(VIDEO)])),
    ).toBe(false);
  });

  it("does not hold for a window no screen shows", () => {
    expect(
      underFullscreen(undefined, fullscreenBoxesOf([showing(VIDEO)])),
    ).toBe(false);
  });
});
