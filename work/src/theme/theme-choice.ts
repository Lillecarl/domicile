export const THEME_CHOICES = ["system", "light", "dark"] as const;

/** The theme picked in the header; `system` follows the computer's. */
export type ThemeChoice = (typeof THEME_CHOICES)[number];

export const THEME_KEY = "work.theme";

export const LIGHT_QUERY = "(prefers-color-scheme: light)";

/** The pick remembered in this browser, or `system` before there is one. */
export const storedChoice = (): ThemeChoice => {
  const stored = localStorage.getItem(THEME_KEY);
  return THEME_CHOICES.find((choice) => choice === stored) ?? "system";
};
