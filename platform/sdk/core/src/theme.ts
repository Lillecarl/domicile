// The desktop theme a shell reads and sets.
//
// There is no `system` option: the shell is the desktop, so there is no
// higher preference to follow. Read the theme from `theme` messages, not
// `prefers-color-scheme`. `theme.mode` sets the initial theme and `setTheme`
// changes it.
//
// Unknown values are rejected, not defaulted, so a typo cannot flip the
// theme.
//
// Generated, as `wire-enums.ts`, from `domicile_protocol::Theme`, with the
// engine's `theme.h` list, `mojom::Theme` and `domicile_theme.idl`.

import type { z } from "zod";

import { themeSchema } from "./wire-enums";

export { themeSchema };

/** The desktop theme. */
export type Theme = z.infer<typeof themeSchema>;
