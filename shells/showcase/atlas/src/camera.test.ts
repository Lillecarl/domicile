import { describe, expect, it } from "bun:test";

import {
  clamped,
  drawnFor,
  filling,
  layOf,
  onMap,
  panned,
  roughAt,
  showing,
  shownIn,
  sweptTo,
  wholeOf,
  zoomedTo,
} from "./camera";
import { SHEET } from "./sheet";

const VIEW = { height: 840, width: 1440, x: 0, y: 60 };
const CAMERA = { x: 4000, y: 3000, zoom: 1 };

describe("clamped", () => {
  it("stops at the edge of the map and at the whole of it", () => {
    expect(clamped({ x: -10, y: 99_999, zoom: 0.001 }, VIEW)).toEqual({
      x: 0,
      y: SHEET.height,
      zoom: wholeOf(VIEW).zoom,
    });
  });
});

describe("wholeOf", () => {
  it("has the whole map in view", () => {
    const { height, width, x, y } = shownIn(wholeOf(VIEW), VIEW, VIEW);
    expect(x).toBeLessThan(0);
    expect(y).toBeLessThan(0);
    expect(x + width).toBeGreaterThan(SHEET.width);
    expect(y + height).toBeGreaterThan(SHEET.height);
  });
});

describe("onMap", () => {
  it("undoes how the map is laid", () => {
    const camera = { ...CAMERA, zoom: 0.5 };
    const lay = layOf(camera, VIEW, false);
    const at = onMap(camera, VIEW, { x: 200, y: 300 });
    expect(lay.x + at.x * lay.zoom).toBeCloseTo(200);
    expect(lay.y + at.y * lay.zoom).toBeCloseTo(300);
  });
});

describe("panned", () => {
  it("moves further over the map from further away", () => {
    expect(panned({ ...CAMERA, zoom: 0.5 }, VIEW, 10, -20)).toEqual({
      x: 4020,
      y: 2960,
      zoom: 0.5,
    });
  });
});

describe("zoomedTo", () => {
  it("keeps what is under the pointer there", () => {
    const pointer = { x: 1200, y: 200 };
    const nearer = zoomedTo(CAMERA, VIEW, pointer, 0.6);
    const before = onMap(CAMERA, VIEW, pointer);
    const after = onMap(nearer, VIEW, pointer);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });
});

describe("showing", () => {
  it("stays put for a window in view", () => {
    const box = { height: 400, width: 600, x: 3900, y: 2900 };
    expect(showing(CAMERA, VIEW, box)).toEqual(CAMERA);
  });

  it("goes just far enough for one that is not", () => {
    const box = { height: 400, width: 600, x: 4800, y: 2900 };
    const { x, y } = showing(CAMERA, VIEW, box);
    expect(y).toBe(CAMERA.y);
    expect(x + VIEW.width / 2).toBe(box.x + box.width + 40);
  });

  it("shows a window that does not fit from its corner", () => {
    const box = { height: 400, width: 3000, x: 3000, y: 2900 };
    expect(showing(CAMERA, VIEW, box).x - VIEW.width / 2).toBe(box.x - 40);
  });

  it("comes back near from a look at the whole map", () => {
    const box = { height: 400, width: 600, x: 100, y: 100 };
    expect(showing(wholeOf(VIEW), VIEW, box).zoom).toBe(1);
  });
});

describe("filling", () => {
  it("lays a window over a whole screen", () => {
    const screen = { height: 900, width: 1440, x: 1440, y: 0 };
    const box = { ...screen, x: 5000, y: 2000 };
    const lay = layOf(filling(VIEW, screen, box), VIEW, false);
    expect([lay.x + box.x, lay.y + box.y]).toEqual([screen.x, screen.y]);
  });
});

describe("layOf", () => {
  it("is in whole pixels, except on the way between zooms", () => {
    const camera = { x: 4000.3, y: 3000.3, zoom: 0.77 };
    const still = layOf(camera, VIEW, false);
    expect(Number.isInteger(still.x) && Number.isInteger(still.y)).toBe(true);
    expect(layOf(camera, VIEW, true).x).toBeCloseTo(720 - 4000.3 * 0.77);
  });
});

describe("sweptTo", () => {
  it("keeps the furthest and the nearest", () => {
    const at = (zoom: number) => ({ ...CAMERA, zoom });
    expect(sweptTo([at(1)], at(0.5))).toEqual([at(0.5), at(1)]);
    expect(sweptTo([at(0.5), at(1)], at(0.7))).toEqual([at(0.5), at(1)]);
    expect(sweptTo([at(0.5), at(1)], at(2))).toEqual([at(0.5), at(2)]);
  });
});

describe("drawnFor", () => {
  it("draws the land again at rest, and on the way only when far off", () => {
    expect(drawnFor(1, 0.7, true)).toBe(1);
    expect(drawnFor(1, 0.7, false)).toBe(0.7);
    expect(drawnFor(1, 0.45, true)).toBe(0.45);
    expect(drawnFor(0.5, 1.1, true)).toBe(1.1);
  });
});

describe("roughAt", () => {
  it("fades the rough land in from readable to far", () => {
    expect(roughAt(1)).toBe(0);
    expect(roughAt(0.5)).toBe(0);
    expect(roughAt(0.45)).toBeCloseTo(0.5);
    expect(roughAt(0.4)).toBe(1);
    expect(roughAt(0.1)).toBe(1);
  });
});
