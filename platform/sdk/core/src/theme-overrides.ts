// The config's `shell_options.theme`, read from the compositor's Settings
// portal backend: `com.domicile_desktop.appearance`'s `theme-overrides`, as
// JSON text. An app module takes the shell's token overrides from here; a shell
// has them as its option. See "Theming" in docs/guidelines/STYLING.md.

import type { Result } from "@cprussin/option-result";
import { None, Ok, Some } from "@cprussin/option-result";
import { z } from "zod";
import type { Dbus } from "./desktop/dbus";
import type { ThemeOverrides } from "./options";
import { isThemeOverrides } from "./options";
import type { PortalSettingsDesktop } from "./portal-settings";
import { readPortalNamespace, watchPortalSettings } from "./portal-settings";
import type { SystemError } from "./system";

const NAMESPACE = "com.domicile_desktop.appearance";
const THEME_OVERRIDES = "theme-overrides";

/** The calls this module makes. */
export type ThemeOverridesDesktop = PortalSettingsDesktop;

/** The token overrides the config sets now; `{}` for none. */
export const currentThemeOverrides = async (domicile: {
  readonly dbus: Pick<Dbus, "call">;
}): Promise<Result<ThemeOverrides, SystemError>> =>
  (await readPortalNamespace(domicile, NAMESPACE)).map(
    ({ body }) =>
      readAllSchema.parse(body)[0][NAMESPACE][THEME_OVERRIDES].value,
  );

/**
 * Calls `listener` with the token overrides now and after each change to them,
 * until the returned function is called. Each change comes from its signal, so
 * one made while the desktop is locked arrives too. A watch the desktop
 * refuses is reported as an `Err`, and the overrides are still read once.
 */
export const watchThemeOverrides = (
  domicile: ThemeOverridesDesktop,
  listener: (theme: Result<ThemeOverrides, SystemError>) => void,
): (() => void) =>
  watchPortalSettings<ThemeOverrides>(
    domicile,
    "the theme overrides",
    () => currentThemeOverrides(domicile),
    (namespace, key, value) =>
      namespace === NAMESPACE && key === THEME_OVERRIDES
        ? Some(Promise.resolve(Ok(overridesSchema.parse(value))))
        : None(),
    listener,
  );

/**
 * The overrides in their JSON text. A shell's `theme` option may be something
 * else, such as a choice between its own themes, which overrides nothing here.
 */
const overridesSchema = z.string().transform((text): ThemeOverrides => {
  const value: unknown = JSON.parse(text);
  return isThemeOverrides(value) ? value : {};
});

/** `ReadAll`'s `a{sa{sv}}` for {@link NAMESPACE}. Domicile always serves it. */
const readAllSchema = z.tuple([
  z.object({
    [NAMESPACE]: z.object({
      [THEME_OVERRIDES]: z.object({ value: overridesSchema }),
    }),
  }),
]);
