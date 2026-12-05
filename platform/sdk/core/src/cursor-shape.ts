// Cursor shapes a client can ask the chrome to show over its window.
//
// The `wp_cursor_shape_v1` shapes, named by their CSS `cursor` keyword, plus
// `none`. Generated, as `wire-enums.ts`, from `domicile_protocol::CursorShape`,
// with the engine's lists of the same set.
//
// The engine already restricts the value to this set, but the engine and the
// SDK ship separately. Parsing catches a version skew that would otherwise
// fail silently, since CSS ignores an unknown `cursor` keyword.
//
// A separate module because `DomicileHost` types it and shells name it.

import type { z } from "zod";

import { cursorShapeSchema } from "./wire-enums";

export { cursorShapeSchema };

/** A CSS `cursor` keyword a client can ask the chrome to show over its app. */
export type CursorShape = z.infer<typeof cursorShapeSchema>;
