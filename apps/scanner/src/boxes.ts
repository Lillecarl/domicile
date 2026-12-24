// The boxes round what will be scanned, in millimeters of the scanner's glass.
// A box turned with a crooked page turns about its middle.

import type { Region, Size } from "./driver";
import { paperSize } from "./paper";
import type { FoundArea } from "./scanner-service";
import type { Turns } from "./scanner-wire-types";
import type { Paper } from "./settings";

export type Box = Region & {
  id: number;
  /** Degrees clockwise. */
  angle: number;
};

export type Point = { x: number; y: number };

/** The corner or side of a box being dragged, from its middle. */
export type Grip = { x: -1 | 0 | 1; y: -1 | 0 | 1 };

/** The least a box can be across. */
const LEAST = 5;

/** The boxes round what was found on a scan of `region`. */
export const boxesOf = (
  areas: readonly FoundArea[],
  region: Region,
  straighten: boolean,
): Box[] =>
  areas.map((area, index) => {
    const box = {
      angle: area.angle,
      height: area.height * region.height,
      id: index + 1,
      width: area.width * region.width,
      x: region.x + area.x * region.width,
      y: region.y + area.y * region.height,
    };
    return straighten ? box : { ...boundsOf(box), angle: 0, id: box.id };
  });

/** The one box for `paper`, or `undefined` when it is found or drawn. */
export const boxForPaper = (paper: Paper, glass: Size): Box | undefined => {
  const size = paper === "whole" ? glass : paperSize(paper);
  return size === undefined
    ? undefined
    : {
        angle: 0,
        height: Math.min(size.height, glass.height),
        id: 1,
        width: Math.min(size.width, glass.width),
        x: 0,
        y: 0,
      };
};

/** The box to scan before any is drawn, or `undefined` when it is found. */
export const startingBox = (paper: Paper, glass: Size): Box | undefined =>
  // Custom starts from the whole glass, for the user to make smaller.
  boxForPaper(paper === "custom" ? "whole" : paper, glass);

/** The part of the glass that holds every box. */
export const regionFor = (boxes: readonly Box[], glass: Size): Region => {
  const bounds = boxes.map(boundsOf);
  const x = Math.max(0, Math.min(...bounds.map((bound) => bound.x)));
  const y = Math.max(0, Math.min(...bounds.map((bound) => bound.y)));
  return {
    height:
      Math.min(
        glass.height,
        Math.max(...bounds.map((bound) => bound.y + bound.height)),
      ) - y,
    width:
      Math.min(
        glass.width,
        Math.max(...bounds.map((bound) => bound.x + bound.width)),
      ) - x,
    x,
    y,
  };
};

/** Where `box` is on a scan of `region`, as the service reads it. */
export const areaWithin = (box: Box, region: Region): FoundArea => ({
  angle: box.angle,
  height: box.height / region.height,
  width: box.width / region.width,
  x: (box.x - region.x) / region.width,
  y: (box.y - region.y) / region.height,
});

/**
 * `box` cut in two, for the pages of an open book, in the order they are read
 * once turned by `turns`.
 */
export const facingPages = (box: Box, turns: Turns): [Box, Box] => {
  const sideways = turns === "left" || turns === "right";
  const middle = middleOf(box);
  const half = (side: -1 | 1): Box => {
    const { x, y } = turned(
      sideways
        ? { x: 0, y: (side * box.height) / 4 }
        : { x: (side * box.width) / 4, y: 0 },
      box.angle,
    );
    return aboutMiddle(
      sideways
        ? { ...box, height: box.height / 2 }
        : { ...box, width: box.width / 2 },
      { x: middle.x + x, y: middle.y + y },
    );
  };
  // A turn to the right puts the bottom on the left; half a turn, the right.
  return turns === "right" || turns === "half"
    ? [half(1), half(-1)]
    : [half(-1), half(1)];
};

/** The box a drag from `from` to `to` draws, or `undefined` when tiny. */
export const drawnBox = (
  id: number,
  from: Point,
  to: Point,
  glass: Size,
): Box | undefined => {
  const [left, right] = [from.x, to.x]
    .map((x) => clamp(x, 0, glass.width))
    .toSorted((a, b) => a - b) as [number, number];
  const [top, bottom] = [from.y, to.y]
    .map((y) => clamp(y, 0, glass.height))
    .toSorted((a, b) => a - b) as [number, number];
  return right - left < LEAST || bottom - top < LEAST
    ? undefined
    : {
        angle: 0,
        height: bottom - top,
        id,
        width: right - left,
        x: left,
        y: top,
      };
};

/** `box` moved by `by`, kept on the glass. */
export const movedBox = (box: Box, by: Point, glass: Size): Box => {
  const bounds = boundsOf(box);
  return {
    ...box,
    x:
      box.x +
      clamp(
        by.x,
        -bounds.x,
        Math.max(0, glass.width - bounds.x - bounds.width),
      ),
    y:
      box.y +
      clamp(
        by.y,
        -bounds.y,
        Math.max(0, glass.height - bounds.y - bounds.height),
      ),
  };
};

/**
 * `box` with `grip` dragged by `by`: the far corner or side stays where it is.
 * A straight box stays on the glass.
 */
export const resizedBox = (
  box: Box,
  grip: Grip,
  by: Point,
  glass: Size,
): Box => {
  const { x, y } = turned(by, -box.angle);
  const most = roomFor(box, grip, glass);
  const width = sideAfter(box.width, grip.x, x, most.width);
  const height = sideAfter(box.height, grip.y, y, most.height);
  const middle = middleOf(box);
  const shift = turned(
    {
      x: (grip.x * (width - box.width)) / 2,
      y: (grip.y * (height - box.height)) / 2,
    },
    box.angle,
  );
  return aboutMiddle(
    { ...box, height, width },
    { x: middle.x + shift.x, y: middle.y + shift.y },
  );
};

/** `box` with one of its numbers typed, within what a drag could reach. */
export const typedBox = (
  box: Box,
  key: keyof Region,
  value: number,
  glass: Size,
): Box => {
  switch (key) {
    case "x": {
      return movedBox(box, { x: value - box.x, y: 0 }, glass);
    }
    case "y": {
      return movedBox(box, { x: 0, y: value - box.y }, glass);
    }
    case "width":
    case "height": {
      const most = roomFor(box, { x: 1, y: 1 }, glass)[key];
      return { ...box, [key]: clamp(value, LEAST, most) };
    }
  }
};

/** The upright rectangle round a box. */
export const boundsOf = (box: Omit<Box, "id">): Region => {
  const radians = (box.angle * Math.PI) / 180;
  const [cos, sin] = [Math.abs(Math.cos(radians)), Math.abs(Math.sin(radians))];
  const width = box.width * cos + box.height * sin;
  const height = box.width * sin + box.height * cos;
  const middle = middleOf(box);
  return { height, width, x: middle.x - width / 2, y: middle.y - height / 2 };
};

/** The most `box` can grow to by `grip`. A turned box has no limit. */
const roomFor = (box: Box, grip: Grip, glass: Size): Size =>
  box.angle === 0
    ? {
        height: grip.y < 0 ? box.y + box.height : glass.height - box.y,
        width: grip.x < 0 ? box.x + box.width : glass.width - box.x,
      }
    : { height: Number.POSITIVE_INFINITY, width: Number.POSITIVE_INFINITY };

/** A box's corners, clockwise from its top left. */
export const cornersOf = (box: Box): Point[] => {
  const middle = middleOf(box);
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([across = 0, down = 0]) => {
    const { x, y } = turned(
      { x: (across * box.width) / 2, y: (down * box.height) / 2 },
      box.angle,
    );
    return { x: middle.x + x, y: middle.y + y };
  });
};

/** Where `point` is on a box, in shares of its size, or `undefined` off it. */
export const spotIn = (box: Box, point: Point): Point | undefined => {
  const middle = middleOf(box);
  const { x, y } = turned(
    { x: point.x - middle.x, y: point.y - middle.y },
    -box.angle,
  );
  const spot = { x: x / box.width + 0.5, y: y / box.height + 0.5 };
  return spot.x >= 0 && spot.x <= 1 && spot.y >= 0 && spot.y <= 1
    ? spot
    : undefined;
};

const sideAfter = (
  side: number,
  grip: -1 | 0 | 1,
  by: number,
  most: number,
): number => (grip === 0 ? side : clamp(side + grip * by, LEAST, most));

const middleOf = ({ height, width, x, y }: Region): Point => ({
  x: x + width / 2,
  y: y + height / 2,
});

const aboutMiddle = (box: Box, { x, y }: Point): Box => ({
  ...box,
  x: x - box.width / 2,
  y: y - box.height / 2,
});

/** `point` turned clockwise about the origin, as y points down. */
const turned = ({ x, y }: Point, degrees: number): Point => {
  const radians = (degrees * Math.PI) / 180;
  return {
    x: x * Math.cos(radians) - y * Math.sin(radians),
    y: x * Math.sin(radians) + y * Math.cos(radians),
  };
};

const clamp = (value: number, least: number, most: number): number =>
  Math.min(most, Math.max(least, value));
