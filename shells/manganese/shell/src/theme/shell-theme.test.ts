import { afterEach, describe, expect, it } from "bun:test";

import { token } from "../../styled-system/tokens";
import { applyShellTheme } from "./shell-theme";

/** The custom property behind `path` in manganese's tokens. */
const property = (path: Parameters<typeof token.var>[0]): string =>
  token.var(path).slice("var(".length, -")".length);

/** What the overrides sheet sets under `selector`, by custom property. */
const setUnder = (selector: string): Record<string, string> => {
  const sheet = document.head.querySelector<HTMLStyleElement>(
    "style[data-theme-overrides]",
  )?.sheet;
  const rule = [...(sheet?.cssRules ?? [])].find(
    (found): found is CSSStyleRule =>
      found instanceof CSSStyleRule && found.selectorText.startsWith(selector),
  );
  const style = rule?.style;
  return style === undefined
    ? {}
    : Object.fromEntries(
        Array.from({ length: style.length }, (_, index) => {
          const name = style.item(index);
          return [name, style.getPropertyValue(name)];
        }),
      );
};

describe("applyShellTheme", () => {
  afterEach(() => {
    applyShellTheme({}, {}, () => undefined);
  });

  it("sets the config's theme over the shell file's, per token and condition, for manganese's own tokens too", () => {
    applyShellTheme(
      {
        colors: {
          background: { _light: "#ffffff", base: "#000000" },
          tabRail: "#222222",
        },
      },
      { colors: { background: { base: "#111111" } } },
      () => undefined,
    );

    expect(setUnder(":root:not")).toEqual({
      [property("colors.background")]: "#111111",
      [property("colors.tabRail")]: "#222222",
    });
    expect(setUnder("[data-theme=light]")).toEqual({
      [property("colors.background")]: "#ffffff",
      [property("colors.tabRail")]: "#222222",
    });
  });

  it("drops and reports a config override with no token, and applies the rest", async () => {
    const reported = await new Promise<string>((resolve) => {
      applyShellTheme(
        {},
        { colors: { background: "#111111", bogus: "#000000" } },
        resolve,
      );
    });

    expect(reported).toBe("theme.colors.bogus: no such token");
    expect(setUnder(":root:not")).toEqual({
      [property("colors.background")]: "#111111",
    });
  });
});
