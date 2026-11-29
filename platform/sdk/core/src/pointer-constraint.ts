// What a client asks of the pointer over its window, as
// `ClientWindow.pointerConstraint` says it: `domicile-protocol`'s
// `PointerConstraint`, by its wire names, from the generated schema.

import type { z } from "zod";

import type { pointerConstraintSchema } from "./shell-wire-enums";

/** `lock` holds the pointer in place; `confine` keeps it inside the window. */
export type PointerConstraint = z.infer<typeof pointerConstraintSchema>;
