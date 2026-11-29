// Generated from `platform/core/protocol/wire/protocol.schema.json` by
// `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change
// `platform/core/protocol`, write its schema afresh (see `tests/schema.rs`
// there) and run `bun run generate` in `platform/sdk/core`.
//
// The wire's closed sets of names, which the engine's own copies of are
// generated beside this, so a shell parses what the engine hands it.

import { z } from "zod";

/**
 * Whether the desktop is drawn dark or light, in the config file and on the
 * wire.
 *
 * There is no "follow the system" option: the chrome is the system, so there
 * is nothing to follow. Clients follow this value through the settings
 * portal; see `domicile-portal-settings`.
 */
export const themeSchema = z.enum(["dark", "light"]);

/**
 * How a monitor is rotated, in the config file and on the wire.
 *
 * Matches the `wl_output.transform` rotations, which count counterclockwise:
 * `rotate-90` turns content a quarter counterclockwise, for a panel turned a
 * quarter clockwise. kanshi and sway use the same numbers. Rotations only;
 * nothing needs flips.
 *
 * Renamed per variant because serde's kebab-case would write `rotate270`.
 */
export const displayTransformSchema = z.enum([
  "normal",
  "rotate-90",
  "rotate-180",
  "rotate-270",
]);

/**
 * A cursor a client can ask for, named as the CSS `cursor` keyword the chrome
 * applies. These are the shapes `wp_cursor_shape_v1` defines, plus
 * [`CursorShape::None`] for a client that hides the cursor entirely.
 */
export const cursorShapeSchema = z.enum([
  "none",
  "default",
  "context-menu",
  "help",
  "pointer",
  "progress",
  "wait",
  "cell",
  "crosshair",
  "text",
  "vertical-text",
  "alias",
  "copy",
  "move",
  "no-drop",
  "not-allowed",
  "grab",
  "grabbing",
  "e-resize",
  "n-resize",
  "ne-resize",
  "nw-resize",
  "s-resize",
  "se-resize",
  "sw-resize",
  "w-resize",
  "ew-resize",
  "ns-resize",
  "nesw-resize",
  "nwse-resize",
  "col-resize",
  "row-resize",
  "all-scroll",
  "zoom-in",
  "zoom-out",
]);
