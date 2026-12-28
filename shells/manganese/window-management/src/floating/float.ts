// Floating boxes: where a floating window sits on the desktop, and how big.
//
// A float holds a node, not a window. Like sway, it floats whatever
// `focus parent` selected, so its box has a tree of its own, laid out like a
// workspace. See shells/manganese/window-management/docs/WINDOW-MANAGEMENT.md.

import type { Direction } from "../direction";
import { Axis, axisOf, isForward } from "../direction";
import type { Rect } from "../rect";
import { ADDRESS_BAR, EDGE, SURFACE_TUCK, TITLE_BAR } from "../rect";
import type { LayoutNode } from "../tree/node";
import { NodeKind, windowsIn } from "../tree/node";
import type { Tiling } from "../tree/tiling";
import { focusChainOf } from "../tree/tiling";
import type { SizeLimit } from "../window";

/**
 * A floating box, in desktop pixels.
 *
 * It is also a {@link Tiling}, so tree commands work inside a floating group.
 */
export type Float = {
  /**
   * Whether it opened as a dialog whose client draws its own frame, so the
   * shell draws no title bar while it holds that one window. See
   * {@link isBare}.
   */
  bare: boolean;
  /** How far down its tree the commands point. See `Tiling`. */
  depth: number;
  height: number;
  /**
   * Whether it opened while a window filled the screen, so it shows over that
   * window until another fills the screen. See `placementsOf`.
   */
  overFullscreen?: true;
  /** The window or group in the box. */
  root: LayoutNode;
  /** Whether it came from the scratchpad, so `scratchpad show` hides it. */
  scratchpad: boolean;
  width: number;
  x: number;
  y: number;
};

/**
 * The edges a resize drags: two for a corner, or one with the other axis
 * `undefined`.
 */
export type Grip = {
  horizontal: Direction | undefined;
  vertical: Direction | undefined;
};

/** The size of a newly floated window, when the screen has room. */
const OPENS_AT = { height: 800, width: 1280 };

/**
 * How far each float is offset from the one before it.
 *
 * Without the offset, a new float exactly covers the last one and looks like
 * it moved.
 */
const CASCADE = 36;

/** Where the first float sits. */
const ORIGIN = 48;

/** How far one keyed `move` or `resize` shifts a floating window. */
export const FLOAT_STEP = 10;

/**
 * A box for a window leaving the tiling, cascaded past `floating` existing
 * floats.
 *
 * Cascades by count, not from the last box, so a float dragged into a corner
 * does not push the next one off screen. Fits on `screen` with {@link ORIGIN}
 * to spare on each side.
 */
export const floatFor = (
  root: LayoutNode,
  floating: number,
  screen: Pick<Rect, "height" | "width">,
): Float => ({
  bare: false,
  depth: focusChainOf(root).length,
  height: fitted(OPENS_AT.height, screen.height, SMALLEST.height),
  root,
  scratchpad: false,
  width: fitted(OPENS_AT.width, screen.width, SMALLEST.width),
  x: ORIGIN + CASCADE * floating,
  y: ORIGIN + CASCADE * floating,
});

/**
 * A scratchpad window's box: the whole of `screen` but for {@link ORIGIN} at
 * the sides and bottom. It hangs from the top edge, from which it slides in
 * and out.
 */
export const scratchpadFloatFor = (
  root: LayoutNode,
  screen: Pick<Rect, "height" | "width">,
): Float => ({
  bare: false,
  depth: focusChainOf(root).length,
  height: Math.max(SMALLEST.height, screen.height - ORIGIN),
  root,
  scratchpad: true,
  width: Math.max(SMALLEST.width, screen.width - 2 * ORIGIN),
  x: ORIGIN,
  y: 0,
});

/**
 * A cascaded box for a window that asked for a size, such as from an
 * extension's `chrome.windows.create`. A 0 axis gets the default size. As in
 * Chrome, the box is shrunk and moved to fit `screen`.
 */
export const floatAskedFor = (
  root: LayoutNode,
  floating: number,
  screen: Pick<Rect, "height" | "width">,
  width: number,
  height: number,
): Float => {
  const float = floatFor(root, floating, screen);
  const sized = sizedTo(
    float,
    width === 0 ? float.width : inReach(width, screen.width, SMALLEST.width),
    height === 0
      ? float.height
      : inReach(height, screen.height, SMALLEST.height),
  );
  return {
    ...sized,
    x: startInReach(sized.x, sized.width, screen.width),
    y: startInReach(sized.y, sized.height, screen.height),
  };
};

/**
 * A box of `width` by `height` in the middle of `screen`, for a dialog at the
 * size its client drew, or shorter on a side longer than the screen, so its
 * buttons are {@link inReach}. {@link limitedTo} grows it back if the
 * client can't draw that small.
 */
export const floatCenteredFor = (
  root: LayoutNode,
  screen: Pick<Rect, "height" | "width">,
  width: number,
  height: number,
  bare: boolean,
): Float => {
  const across = inReach(width, screen.width, SMALLEST.width);
  const down = inReach(height, screen.height, SMALLEST.height);
  return {
    bare,
    depth: focusChainOf(root).length,
    height: down,
    root,
    scratchpad: false,
    width: across,
    x: Math.max(0, Math.round((screen.width - across) / 2)),
    y: Math.max(0, Math.round((screen.height - down) / 2)),
  };
};

/**
 * Whether the box draws no title bar: it opened {@link Float.bare} and still
 * holds only its own window.
 */
export const isBare = (float: Float): boolean =>
  float.bare && float.root.kind === NodeKind.Window;

/**
 * The box with its tree changed by `into`.
 *
 * Returns the same object when nothing changed, to avoid re-renders. Throws if
 * the box ends up empty; no command used here removes a window.
 */
export const retiled = (
  float: Float,
  into: (tiling: Tiling) => Tiling,
): Float => {
  const { depth, root } = into(float);
  if (root === undefined) {
    throw new Error("float: a command emptied a floating box");
  } else if (depth === float.depth && root === float.root) {
    return float;
  } else {
    return { ...float, depth, root };
  }
};

/** Whether the window `id` is in this box. */
export const floatHolds = (float: Float, id: string): boolean =>
  windowsIn(float.root).includes(id);

/**
 * The smallest size a resize allows.
 *
 * Resize grips sit inside the window, so a smaller window could become
 * impossible to grab. The height includes {@link TITLE_BAR}, so it must exceed
 * it.
 */
const SMALLEST = { height: 120, width: 240 };

/** How much of a float's width is not its client's: the edge down each side. */
const FRAME_ACROSS = 2 * EDGE;

/**
 * How much of a float's height is not its client's: the edge under it, and over
 * it the bar, or another edge if it is bare. See `surfaceOf`.
 */
const frameDown = (bare: boolean): number =>
  bare ? 2 * EDGE : TITLE_BAR - SURFACE_TUCK + EDGE;

/** The size of a float whose client draws `width` by `height`. */
export const sizeAround = (
  [width, height]: readonly [width: number, height: number],
  bare: boolean,
): [width: number, height: number] => [
  width + FRAME_ACROSS,
  height + frameDown(bare),
];

/**
 * The size of a float whose page, under the address bar, is `width` by
 * `height`. A 0 axis stays 0, for {@link floatAskedFor}.
 */
export const sizeAroundPage = (
  width: number,
  height: number,
): [width: number, height: number] => {
  const [across, down] = sizeAround([width, height + ADDRESS_BAR], false);
  return [width === 0 ? 0 : across, height === 0 ? 0 : down];
};

/** A client's limit on one axis with `frame` around it, if it has one. */
const limitAround = (
  limit: number | undefined,
  frame: number,
): number | undefined => (limit === undefined ? undefined : limit + frame);

/**
 * The box with its contents clamped to the client's `min` and `max` size,
 * plus the frame around them.
 *
 * Without this, the client's frame would not fill the box. An edge unchanged
 * since `before` stays put, so a window resized from the left stops at its
 * smallest instead of sliding right. A float on its screen that the client
 * grows past the far edge moves back by what hangs over. `room` is the screen's
 * size, or `undefined` before it is known.
 */
export const limitedTo = (
  float: Float,
  before: Float | undefined,
  [minWidth, minHeight]: SizeLimit,
  [maxWidth, maxHeight]: SizeLimit,
  room: Pick<Rect, "height" | "width"> | undefined,
): Float => {
  const across = spanLimited(
    { size: float.width, start: float.x },
    before === undefined ? undefined : { size: before.width, start: before.x },
    limitAround(minWidth, FRAME_ACROSS),
    limitAround(maxWidth, FRAME_ACROSS),
    room?.width,
  );
  const down = spanLimited(
    { size: float.height, start: float.y },
    before === undefined ? undefined : { size: before.height, start: before.y },
    limitAround(minHeight, frameDown(isBare(float))),
    limitAround(maxHeight, frameDown(isBare(float))),
    room?.height,
  );
  return across.size === float.width &&
    across.start === float.x &&
    down.size === float.height &&
    down.start === float.y
    ? float
    : {
        ...float,
        height: down.size,
        width: across.size,
        x: across.start,
        y: down.start,
      };
};

/** The box moved to `x`, `y`, even off the desktop. */
export const movedTo = (float: Float, x: number, y: number): Float => ({
  ...float,
  x,
  y,
});

/**
 * The box in page pixels instead of `screen` pixels. The page spans every
 * screen.
 */
export const onScreen = (float: Float, screen: Rect): Float =>
  movedTo(float, float.x + screen.x, float.y + screen.y);

/** The box resized, never below {@link SMALLEST}. */
export const sizedTo = (
  float: Float,
  width: number,
  height: number,
): Float => ({
  ...float,
  height: Math.max(SMALLEST.height, height),
  width: Math.max(SMALLEST.width, width),
});

/**
 * The box with the edges in `grip` dragged by `dx`, `dy`. Opposite edges stay
 * put.
 *
 * Clamps at the dragged edge, so a window resized from the left to its
 * smallest does not slide right.
 */
export const stretched = (
  float: Float,
  { horizontal, vertical }: Grip,
  dx: number,
  dy: number,
): Float => {
  const across =
    horizontal === undefined
      ? { size: float.width, start: float.x }
      : spanStretched(
          { size: float.width, start: float.x },
          isForward(horizontal),
          dx,
          SMALLEST.width,
        );
  const down =
    vertical === undefined
      ? { size: float.height, start: float.y }
      : spanStretched(
          { size: float.height, start: float.y },
          isForward(vertical),
          dy,
          SMALLEST.height,
        );
  return {
    ...float,
    height: down.size,
    width: across.size,
    x: across.start,
    y: down.start,
  };
};

/** The box shifted one step in `direction`, for a keyed `move`. */
export const shifted = (float: Float, direction: Direction): Float => {
  const step = isForward(direction) ? FLOAT_STEP : -FLOAT_STEP;
  return axisOf(direction) === Axis.Horizontal
    ? movedTo(float, float.x + step, float.y)
    : movedTo(float, float.x, float.y + step);
};

/** The box one step bigger or smaller, for `resize grow`. */
export const grown = (float: Float, direction: Direction): Float => {
  const step = isForward(direction) ? FLOAT_STEP : -FLOAT_STEP;
  return axisOf(direction) === Axis.Horizontal
    ? sizedTo(float, float.width + step, float.height)
    : sizedTo(float, float.width, float.height + step);
};

/** The whole frame: the title bar and the contents under it. */
export const rectOf = ({ height, width, x, y }: Float): Rect => ({
  height,
  width,
  x,
  y,
});

/**
 * One axis of {@link floatFor}: `size`, shrunk to fit `room` with
 * {@link ORIGIN} on each side, but never below `smallest`.
 */
const fitted = (size: number, room: number, smallest: number): number =>
  Math.max(smallest, Math.min(size, room - 2 * ORIGIN));

/**
 * One axis of a box that opens at a size of its own: `size`, or {@link fitted}
 * if it is longer than `room`. `room` is 0 until the screens are listed.
 */
const inReach = (size: number, room: number, smallest: number): number =>
  room > 0 && size > room ? fitted(size, room, smallest) : size;

/** Where a box of `size` starts, moved back if it would end past `room`. */
const startInReach = (start: number, size: number, room: number): number =>
  room > 0 ? Math.max(0, Math.min(start, room - size)) : start;

/** Where a box starts along one axis, and how far it goes. */
type Span = { size: number; start: number };

/**
 * One axis of {@link stretched}: drags the far edge if `atEnd`, else the near
 * edge, which stops at the desktop's edge.
 */
const spanStretched = (
  { size, start }: Span,
  atEnd: boolean,
  by: number,
  smallest: number,
): Span => {
  const end = start + size;
  const moved = Math.min(Math.max(0, start + by), end - smallest);
  return atEnd
    ? { size: Math.max(smallest, size + by), start }
    : { size: end - moved, start: moved };
};

/** How far apart two edges can be, in pixels, and still be the same edge. */
const SAME_EDGE = 0.01;

/**
 * One axis of {@link limitedTo}: clamps the size between `min` and `max`,
 * anchored at the far edge if only the near edge moved since `before`, and back
 * from the end of `room` if the client's limit pushed it past.
 */
const spanLimited = (
  { size, start }: Span,
  before: Span | undefined,
  min: number | undefined,
  max: number | undefined,
  room: number | undefined,
): Span => {
  const limited = Math.min(
    max ?? Number.POSITIVE_INFINITY,
    Math.max(min ?? 0, size),
  );
  const end = start + size;
  const nearEdgeDragged =
    before !== undefined &&
    before.start !== start &&
    // The pointer can be between whole pixels, so the sums round apart.
    Math.abs(before.start + before.size - end) < SAME_EDGE;
  // A drag of the far edge changes the size alone. A move to a smaller screen
  // cuts the size and changes the start.
  const grownByClient =
    before !== undefined &&
    (before.size === size || before.start !== start) &&
    limited > size;
  if (nearEdgeDragged) {
    return { size: limited, start: end - limited };
  } else if (grownByClient && room !== undefined && start >= 0 && end <= room) {
    return {
      size: limited,
      start: Math.max(0, Math.min(start, room - limited)),
    };
  } else {
    return { size: limited, start };
  }
};
