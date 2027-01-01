// Where the user is looking: a point of the map in the middle of the view, and
// how large the map is drawn.

import type { Box } from "@domicile-desktop/sdk/desktop/windows";

import type { Point } from "./sheet";
import { centerOf, SHEET } from "./sheet";

export type Camera = Point & { zoom: number };

/** Windows are drawn pixel for pixel at 1. */
export const LARGEST = 2;

/** Below this, windows are for finding, not for using. */
export const READABLE = 0.5;

/** At and below this, only the rough land is drawn. */
export const ROUGH_ONLY = 0.4;

/** How much of the rough land shows over the squares, from none to all at 1. */
export const roughAt = (zoom: number): number =>
  Math.max(0, Math.min(1, (READABLE - zoom) / (READABLE - ROUGH_ONLY)));

/** Kept clear around what the camera goes to. */
const MARGIN = 40;

/** A window's sign stands this far over it. */
export const SIGN = 44;

/** `camera`, no smaller than the whole map and no further than its edge. */
export const clamped = (camera: Camera, view: Box): Camera => ({
  x: Math.max(0, Math.min(SHEET.width, camera.x)),
  y: Math.max(0, Math.min(SHEET.height, camera.y)),
  zoom: Math.max(wholeOf(view).zoom, Math.min(LARGEST, camera.zoom)),
});

/** The whole map, in `view`. */
export const wholeOf = (view: Box): Camera => ({
  ...centerOf({ ...SHEET, x: 0, y: 0 }),
  zoom: Math.min(
    view.width / (SHEET.width + 8 * MARGIN),
    view.height / (SHEET.height + 8 * MARGIN),
  ),
});

/**
 * How the map is laid on the page: its corner, in whole pixels unless it is
 * `gliding`, when those would shake it.
 */
export const layOf = (
  camera: Camera,
  view: Box,
  gliding: boolean,
): Point & { zoom: number } => {
  const middle = centerOf(view);
  const x = middle.x - camera.x * camera.zoom;
  const y = middle.y - camera.y * camera.zoom;
  return {
    x: gliding ? x : Math.round(x),
    y: gliding ? y : Math.round(y),
    zoom: camera.zoom,
  };
};

/** The point of the map at `point` of the page. */
export const onMap = (camera: Camera, view: Box, point: Point): Point => {
  const middle = centerOf(view);
  return {
    x: camera.x + (point.x - middle.x) / camera.zoom,
    y: camera.y + (point.y - middle.y) / camera.zoom,
  };
};

/** What of the map `area` of the page shows. */
export const shownIn = (camera: Camera, view: Box, area: Box): Box => ({
  ...onMap(camera, view, area),
  height: area.height / camera.zoom,
  width: area.width / camera.zoom,
});

/** `camera` moved by `dx`, `dy` of the page. */
export const panned = (
  camera: Camera,
  view: Box,
  dx: number,
  dy: number,
): Camera =>
  clamped(
    {
      ...camera,
      x: camera.x + dx / camera.zoom,
      y: camera.y + dy / camera.zoom,
    },
    view,
  );

/** `camera` at `zoom`, keeping what is at `point` of the page there. */
export const zoomedTo = (
  camera: Camera,
  view: Box,
  point: Point,
  to: number,
): Camera => {
  const { zoom } = clamped({ ...camera, zoom: to }, view);
  const held = onMap(camera, view, point);
  const middle = centerOf(view);
  return clamped(
    {
      x: held.x - (point.x - middle.x) / zoom,
      y: held.y - (point.y - middle.y) / zoom,
      zoom,
    },
    view,
  );
};

/** The furthest and the nearest of the looks `swept` and `to`. */
export const sweptTo = (
  swept: readonly Camera[],
  to: Camera,
): readonly Camera[] => {
  const all = [...swept, to].toSorted((a, b) => a.zoom - b.zoom);
  return [...all.slice(0, 1), ...all.slice(-1)];
};

/** The land is drawn again once it is shown this many times larger or smaller. */
const STRETCH = 2;

/**
 * The zoom the land is drawn at while shown at `zoom`, last drawn at `drawn`.
 * Drawing it at every step of a glide is too slow, so it is stretched.
 */
export const drawnFor = (
  drawn: number,
  zoom: number,
  gliding: boolean,
): number =>
  gliding && zoom < drawn * STRETCH && zoom > drawn / STRETCH ? drawn : zoom;

/** The nearest look at `camera` that has all of the window at `box` in it. */
export const showing = (camera: Camera, view: Box, box: Box): Camera => {
  const zoom = camera.zoom < READABLE || camera.zoom > 1 ? 1 : camera.zoom;
  const reach = {
    height: view.height / zoom - 2 * MARGIN,
    width: view.width / zoom - 2 * MARGIN,
  };
  return clamped(
    {
      x: along(camera.x, reach.width, box.x, box.width),
      y: along(camera.y, reach.height, box.y - SIGN, box.height + SIGN),
      zoom,
    },
    view,
  );
};

/** The nearest middle to `at` with `start` to `start + size` in reach. */
const along = (at: number, reach: number, start: number, size: number) => {
  const least = start + size - reach / 2;
  const most = start + reach / 2;
  // What does not fit is shown from its start.
  return least > most ? most : Math.max(least, Math.min(most, at));
};

/** `box` from corner to corner of the page's `screen`. */
export const filling = (view: Box, screen: Box, box: Box): Camera => {
  const middle = centerOf(view);
  return {
    x: box.x + middle.x - screen.x,
    y: box.y + middle.y - screen.y,
    zoom: 1,
  };
};
