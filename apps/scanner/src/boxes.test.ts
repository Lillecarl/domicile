import { describe, expect, it } from "bun:test";

import {
  areaWithin,
  boundsOf,
  boxesOf,
  boxForPaper,
  cornersOf,
  drawnBox,
  facingPages,
  movedBox,
  regionFor,
  resizedBox,
  spotIn,
  typedBox,
} from "./boxes";

const GLASS = { height: 300, width: 200 };
const BOX = { angle: 0, height: 100, id: 1, width: 50, x: 20, y: 30 };

describe(boxesOf, () => {
  const found = { angle: 90, height: 0.1, width: 0.5, x: 0.25, y: 0.45 };

  it("measures what was found on the glass", () => {
    const region = { height: 100, width: 100, x: 10, y: 20 };
    expect(boxesOf([{ ...found, angle: 3 }], region, true)).toEqual([
      { angle: 3, height: 10, id: 1, width: 50, x: 35, y: 65 },
    ]);
  });

  it("stands a box upright round a crooked page that stays crooked", () => {
    const [box] = boxesOf([found], { ...GLASS, width: 300, x: 0, y: 0 }, false);
    expect(box?.angle).toBe(0);
    expect(box?.width).toBeCloseTo(30);
    expect(box?.height).toBeCloseTo(150);
  });
});

describe(boxForPaper, () => {
  it("puts a paper in the glass's corner, no larger than the glass", () => {
    expect(boxForPaper("a5", GLASS)).toEqual({
      angle: 0,
      height: 210,
      id: 1,
      width: 148,
      x: 0,
      y: 0,
    });
    expect(boxForPaper("legal", GLASS)).toMatchObject(GLASS);
  });

  it("covers the whole glass", () => {
    expect(boxForPaper("whole", GLASS)).toMatchObject(GLASS);
  });

  it("leaves pages to find or draw alone", () => {
    expect(boxForPaper("find", GLASS)).toBeUndefined();
    expect(boxForPaper("custom", GLASS)).toBeUndefined();
  });
});

describe(regionFor, () => {
  it("holds every box, and no more than the glass", () => {
    expect(
      regionFor([BOX, { ...BOX, height: 400, id: 2, x: 100, y: 10 }], GLASS),
    ).toEqual({ height: 290, width: 130, x: 20, y: 10 });
  });

  it("holds the corners of a turned box", () => {
    const region = regionFor([{ ...BOX, angle: 90, x: 80 }], GLASS);
    expect(region.width).toBeCloseTo(100);
    expect(region.height).toBeCloseTo(50);
  });
});

describe(areaWithin, () => {
  it("gives a box in shares of the scan", () => {
    expect(areaWithin(BOX, { height: 200, width: 100, x: 10, y: 10 })).toEqual({
      angle: 0,
      height: 0.5,
      width: 0.5,
      x: 0.1,
      y: 0.1,
    });
  });
});

describe(facingPages, () => {
  it("cuts a book down its middle", () => {
    expect(facingPages(BOX, "none")).toEqual([
      { ...BOX, width: 25 },
      { ...BOX, width: 25, x: 45 },
    ]);
  });

  it("cuts a crooked book along its own middle", () => {
    const [left, right] = facingPages({ ...BOX, angle: 90 }, "none");
    // A quarter turn clockwise puts the left page above the right.
    expect(left.y + left.height / 2).toBeCloseTo(67.5);
    expect(right.y + right.height / 2).toBeCloseTo(92.5);
    expect(left.x + left.width / 2).toBeCloseTo(45);
  });

  it("cuts a book lying sideways between its pages, left page first", () => {
    const [top, bottom] = [
      { ...BOX, height: 50 },
      { ...BOX, height: 50, y: BOX.y + 50 },
    ];
    expect(facingPages(BOX, "right")).toEqual([bottom, top]);
    expect(facingPages(BOX, "left")).toEqual([top, bottom]);
  });

  it("puts the left page first in a book lying upside down", () => {
    const [left, right] = facingPages(BOX, "none");
    expect(facingPages(BOX, "half")).toEqual([right, left]);
  });
});

describe(drawnBox, () => {
  it("draws from either corner, inside the glass", () => {
    expect(drawnBox(4, { x: 60, y: 90 }, { x: -10, y: 20 }, GLASS)).toEqual({
      angle: 0,
      height: 70,
      id: 4,
      width: 60,
      x: 0,
      y: 20,
    });
  });

  it("draws nothing for a click", () => {
    expect(
      drawnBox(4, { x: 60, y: 90 }, { x: 61, y: 91 }, GLASS),
    ).toBeUndefined();
  });
});

describe(movedBox, () => {
  it("moves, and stops at the glass's edges", () => {
    expect(movedBox(BOX, { x: 5, y: -5 }, GLASS)).toMatchObject({
      x: 25,
      y: 25,
    });
    expect(movedBox(BOX, { x: 500, y: -500 }, GLASS)).toMatchObject({
      x: 150,
      y: 0,
    });
  });
});

describe(resizedBox, () => {
  it("drags a corner and leaves the far one", () => {
    expect(resizedBox(BOX, { x: -1, y: -1 }, { x: 10, y: -10 }, GLASS)).toEqual(
      { ...BOX, height: 110, width: 40, x: 30, y: 20 },
    );
  });

  it("drags one side alone", () => {
    expect(resizedBox(BOX, { x: 0, y: 1 }, { x: 40, y: 10 }, GLASS)).toEqual({
      ...BOX,
      height: 110,
    });
  });

  it("stops at the glass's edges and at a least size", () => {
    expect(resizedBox(BOX, { x: 1, y: 1 }, { x: 900, y: -900 }, GLASS)).toEqual(
      { ...BOX, height: 5, width: 180 },
    );
  });

  it("follows a turned box's own sides", () => {
    const turned = { ...BOX, angle: 90 };
    const longer = resizedBox(turned, { x: 1, y: 0 }, { x: 0, y: 10 }, GLASS);
    expect(longer.width).toBeCloseTo(60);
    // The side it did not drag stays put.
    expect(boundsOf(longer).y).toBeCloseTo(boundsOf(turned).y);
  });
});

describe(typedBox, () => {
  it("places a side where it was typed", () => {
    expect(typedBox(BOX, "x", 40, GLASS)).toEqual({ ...BOX, x: 40 });
    expect(typedBox(BOX, "height", 60, GLASS)).toEqual({ ...BOX, height: 60 });
    const turned = { ...BOX, angle: 3 };
    expect(typedBox(turned, "width", 60, GLASS)).toEqual({
      ...turned,
      width: 60,
    });
  });

  it("stops at the glass's edges and at a least size", () => {
    expect(typedBox(BOX, "x", 190, GLASS)).toEqual({ ...BOX, x: 150 });
    expect(typedBox(BOX, "y", 290, GLASS)).toEqual({ ...BOX, y: 200 });
    expect(typedBox(BOX, "width", 200, GLASS)).toEqual({ ...BOX, width: 180 });
    expect(typedBox(BOX, "height", 0, GLASS)).toEqual({ ...BOX, height: 5 });
  });
});

describe(cornersOf, () => {
  it("goes round the box from its own top left", () => {
    expect(cornersOf(BOX)).toEqual([
      { x: 20, y: 30 },
      { x: 70, y: 30 },
      { x: 70, y: 130 },
      { x: 20, y: 130 },
    ]);
    const [first] = cornersOf({ ...BOX, angle: 180 });
    expect(first?.x).toBeCloseTo(70);
    expect(first?.y).toBeCloseTo(130);
  });
});

describe(spotIn, () => {
  it("places a point on the box as it is turned", () => {
    expect(spotIn(BOX, { x: 20, y: 80 })).toEqual({ x: 0, y: 0.5 });
    const spot = spotIn({ ...BOX, angle: 180 }, { x: 70, y: 130 });
    expect(spot?.x).toBeCloseTo(0);
    expect(spot?.y).toBeCloseTo(0);
  });

  it("knows a point off the box", () => {
    expect(spotIn(BOX, { x: 10, y: 80 })).toBeUndefined();
  });
});
