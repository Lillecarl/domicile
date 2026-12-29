// An app module's page follows the token overrides of the shell's `theme`
// option, read over D-Bus from the compositor's Settings portal backend. A
// shell calls `applyThemeOverrides` with its option instead. See
// docs/BUILD-AN-APP.md.

import type { Result } from "@cprussin/option-result";
import type { Logger } from "@domicile-desktop/sdk/logger";
import { logger } from "@domicile-desktop/sdk/logger";
import type { ThemeOverrides } from "@domicile-desktop/sdk/options";
import type { SystemError } from "@domicile-desktop/sdk/system";
import type { ThemeOverridesDesktop } from "@domicile-desktop/sdk/theme-overrides";
import {
  currentThemeOverrides,
  watchThemeOverrides,
} from "@domicile-desktop/sdk/theme-overrides";

import type { TokenVars } from "./appearance";
import { applyThemeOverrides, readThemeOverrides } from "./appearance";

type Options<Path extends string> = {
  /** The app's own generated `token`. */
  readonly token: TokenVars<Path>;
  readonly document?: Document;
  readonly log?: Logger;
};

/**
 * Applies the shell's token overrides to the page, and again on each change.
 * Await it before mounting, so the first paint has them. An override of a
 * token only the shell has is left out. A read that fails is logged, and the
 * page keeps the look it has.
 *
 * @returns once the first read is applied or has failed: a function that
 *   stops following.
 */
export const followThemeOverrides = async <Path extends string>(
  domicile: ThemeOverridesDesktop,
  {
    document = globalThis.document,
    log = logger("portals"),
    token,
  }: Options<Path>,
): Promise<() => void> => {
  const apply = (read: Result<ThemeOverrides, SystemError>) => {
    read.match({
      Err: (error) => {
        log.error(
          "Could not read the shell's theme; keeping the page's look",
          error,
        );
      },
      Ok: (theme) => {
        const { overrides } = readThemeOverrides(theme, token);
        applyThemeOverrides(overrides, { document, token });
      },
    });
  };
  apply(await currentThemeOverrides(domicile));
  return watchThemeOverrides(domicile, apply);
};
