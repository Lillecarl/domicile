// Display rotations: the four `wl_output.transform` rotations, named as the
// config file writes them. Generated, as `wire-enums.ts`, from
// `domicile_protocol::DisplayTransform`, with the engine's lists of the same
// set.
//
// Rotations count counterclockwise, as in `wl_output`, kanshi and sway:
// `rotate-90` suits a panel mounted a quarter turn clockwise.
//
// The engine exposes `transform` as a `DOMString`, not a WebIDL enum, to avoid
// patching another `.idl` into Chromium's build lists, so it is parsed here.
// An unknown name falls back to `normal` rather than failing: it arrives as
// part of the whole desktop, and failing would drop every display.
//
// A separate module because the desktop's displays and shells reading
// `DomicileDisplay.transform` both parse it.

import type { z } from "zod";

import { displayTransformSchema } from "./wire-enums";

export { displayTransformSchema };

/** How a display's content is rotated. */
export type DisplayTransform = z.infer<typeof displayTransformSchema>;

/**
 * Parse `DomicileDisplay.transform`, falling back to `normal` for an unknown
 * name (see the module comment).
 */
export const asDisplayTransform = (named: string): DisplayTransform =>
  displayTransformSchema.safeParse(named).data ?? "normal";
