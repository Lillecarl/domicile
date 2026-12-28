// Desktop rectangles, split into title bar and contents.
//
// The page spans every display, so these are desktop pixels. They are runtime
// values, not style tokens.

/** A position and size in desktop pixels. */
export type Rect = {
  height: number;
  width: number;
  x: number;
  y: number;
};

/**
 * The title bar height.
 *
 * The bar is inside the window's box, so a window's size includes its bar.
 */
export const TITLE_BAR = 30;

/**
 * The height of a browser window's address bar under the title bar, border
 * included, in the built-in theme's spacing. `barStyles` in `AddressBar.tsx`
 * draws it.
 */
export const ADDRESS_BAR = 37;

/** The strip along the top of `rect` that a title bar occupies. */
export const barOf = (rect: Rect): Rect => ({ ...rect, height: TITLE_BAR });

/**
 * How far a window's surface reaches up under its title bar, in CSS pixels.
 *
 * The bar draws over the surface. At fractional scales the two edges land
 * between device pixels and blend with what is behind them; with the surface
 * tucked under, that is the surface, not a sliver of the desktop.
 */
export const SURFACE_TUCK = 1;

/**
 * The part of `rect` below its title bar, tucked {@link SURFACE_TUCK} under
 * it.
 *
 * Clamped at 0 height, since a negative height would break the compositor.
 */
export const surfaceOf = (rect: Rect): Rect => ({
  ...rect,
  height: Math.max(0, rect.height - TITLE_BAR + SURFACE_TUCK),
  y: rect.y + TITLE_BAR - SURFACE_TUCK,
});

/**
 * How wide the line around a window's contents is, in CSS pixels, except at the
 * top, where the bar draws it. `edgeStyles` draws it.
 */
export const EDGE = 1;

/** `rect` reaching {@link SURFACE_TUCK} up under the bar above it. */
export const tuckedUnderBar = (rect: Rect): Rect => ({
  ...rect,
  height: rect.height + SURFACE_TUCK,
  y: rect.y - SURFACE_TUCK,
});

/** `rect` measured from the corner of `box` rather than the desktop's. */
export const within = (rect: Rect, box: Rect): Rect => ({
  ...rect,
  x: rect.x - box.x,
  y: rect.y - box.y,
});

export const sameRect = (one: Rect, other: Rect): boolean =>
  one.x === other.x &&
  one.y === other.y &&
  one.width === other.width &&
  one.height === other.height;

/** Whether the two rects overlap. */
export const overlaps = (one: Rect, other: Rect): boolean =>
  one.x < other.x + other.width &&
  other.x < one.x + one.width &&
  one.y < other.y + other.height &&
  other.y < one.y + one.height;

/** The smallest box holding both. */
export const spanning = (one: Rect, other: Rect): Rect => {
  const x = Math.min(one.x, other.x);
  const y = Math.min(one.y, other.y);
  return {
    height: Math.max(one.y + one.height, other.y + other.height) - y,
    width: Math.max(one.x + one.width, other.x + other.width) - x,
    x,
    y,
  };
};
