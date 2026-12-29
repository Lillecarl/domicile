import type { CSSProperties } from "react";

import type { Rect } from "./rect";
import { EDGE } from "./rect";
import type { SizeLimit } from "./window";

/**
 * The part of a window's contents box, `rect`, that its client fills, edges
 * included.
 *
 * A tile can be bigger than the largest size its client draws, such as a
 * dialog's. The engine would stretch the client's frame over all of it, so the
 * client keeps its size and sits in the middle, as in sway.
 */
export const clientBox = (
  rect: Rect,
  [maxWidth, maxHeight]: SizeLimit,
  bare: boolean,
): Rect => {
  const spareAcross = spareIn(rect.width - EDGES_ACROSS, maxWidth);
  const spareDown = spareIn(rect.height - edgesDown(bare), maxHeight);
  return {
    height: rect.height - spareDown,
    width: rect.width - spareAcross,
    x: rect.x + Math.floor(spareAcross / 2),
    y: rect.y + Math.floor(spareDown / 2),
  };
};

/**
 * Inline style placing the `<app>` of the box `rect` at `client`, its
 * {@link clientBox}, on each axis it does not fill.
 */
export const placedInBox = (
  client: Rect,
  rect: Rect,
  bare: boolean,
): CSSProperties => ({
  ...(client.width === rect.width
    ? {}
    : {
        marginInlineStart: `${(client.x - rect.x).toString()}px`,
        maxInlineSize: `${(client.width - EDGES_ACROSS).toString()}px`,
      }),
  ...(client.height === rect.height
    ? {}
    : {
        marginBlockStart: `${(client.y - rect.y).toString()}px`,
        maxBlockSize: `${(client.height - edgesDown(bare)).toString()}px`,
      }),
});

/** The size `client`, a {@link clientBox}, has inside its edges to draw in. */
export const drawingSizeOf = (
  client: Rect,
  bare: boolean,
): Pick<Rect, "height" | "width"> => ({
  height: client.height - edgesDown(bare),
  width: client.width - EDGES_ACROSS,
});

/** The contents box's edges on its left and right. */
const EDGES_ACROSS = 2 * EDGE;

/** Its edges above and below. Under a title bar, none is above. */
const edgesDown = (bare: boolean): number => (bare ? 2 : 1) * EDGE;

/** What `size` has over the client's largest, if it has one. */
const spareIn = (size: number, max: number | undefined): number =>
  max === undefined ? 0 : Math.max(0, size - max);
