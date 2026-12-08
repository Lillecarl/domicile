// manganese's `theme`: `runManganese`'s, with the config's
// `shell_options.theme` over it. See "Theming" in docs/guidelines/STYLING.md.

import type { ThemeOverrides } from "@domicile-desktop/sdk/options";
import {
  applyThemeOverrides,
  mergeThemeOverrides,
  readThemeOverrides,
} from "@domicile-desktop/sdk-component-library/appearance";

import { token } from "../../styled-system/tokens";
import type { Token } from "../../styled-system/types/tokens";

/** Token overrides, by manganese's own token paths. */
export type ManganeseTheme = ThemeOverrides<Token>;

/** `theme`, refused with every override it names no token for. */
export const checkedTheme = (theme: ManganeseTheme): ManganeseTheme => {
  const { dropped } = readThemeOverrides(theme, token);
  if (dropped.length > 0) {
    throw new Error(dropped.map((line) => `theme.${line}`).join("\n"));
  } else {
    return theme;
  }
};

/**
 * Applies `config` over `file`. A config override with no token is dropped
 * and passed to `report`, so a typo in the config never stops the shell.
 */
export const applyShellTheme = (
  file: ManganeseTheme,
  config: ThemeOverrides,
  report: (dropped: string) => void = reportToConsole,
): void => {
  const { dropped, overrides } = readThemeOverrides(config, token);
  for (const line of dropped) {
    report(`theme.${line}`);
  }
  applyThemeOverrides(mergeThemeOverrides(file, overrides), { token });
};

const reportToConsole = (dropped: string): void => {
  // biome-ignore lint/suspicious/noConsole: the override is dropped, and the config's author should learn why
  console.error(`shell_options.${dropped}`);
};
