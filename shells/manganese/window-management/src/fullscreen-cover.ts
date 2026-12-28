import type { Placement, Screenful } from "./placement";
import { FULLSCREEN } from "./placement";
import type { Rect } from "./rect";
import { overlaps } from "./rect";

/** The boxes that fullscreen windows fill, on every screen. */
export const fullscreenBoxesOf = (
  screens: readonly { screenful: Pick<Screenful, "placements"> }[],
): readonly Rect[] =>
  screens.flatMap(({ screenful }) =>
    screenful.placements
      .filter(({ depth }) => depth === FULLSCREEN)
      .map(({ frame }) => frame),
  );

/**
 * Whether a fullscreen window covers the window at `placement`, which stays
 * drawn under it.
 */
export const underFullscreen = (
  placement: Pick<Placement, "depth" | "frame"> | undefined,
  boxes: readonly Rect[],
): boolean =>
  placement !== undefined &&
  placement.depth < FULLSCREEN &&
  boxes.some((box) => overlaps(box, placement.frame));
