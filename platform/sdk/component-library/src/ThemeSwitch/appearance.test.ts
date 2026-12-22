import { afterEach, describe, expect, it } from "bun:test";

import {
  applyAppearance,
  applyThemeOverrides,
  mergeThemeOverrides,
  readThemeOverrides,
} from "./appearance";

const PLAIN = {
  accentColor: undefined,
  highContrast: false,
  reducedMotion: false,
};

describe("applyAppearance", () => {
  it("sets the accent and clears it again", () => {
    const root = document.createElement("html");

    applyAppearance({ ...PLAIN, accentColor: "#3584e4" }, root);
    expect(root.getAttribute("style")).toContain("#3584e4");

    applyAppearance(PLAIN, root);
    expect(root.getAttribute("style") ?? "").not.toContain("#3584e4");
  });

  it("marks high contrast and reduced motion, and unmarks them", () => {
    const root = document.createElement("html");

    applyAppearance(
      { ...PLAIN, highContrast: true, reducedMotion: true },
      root,
    );
    expect(root.getAttribute("data-contrast")).toBe("high");
    expect(root.hasAttribute("data-reduced-motion")).toBe(true);

    applyAppearance(PLAIN, root);
    expect(root.hasAttribute("data-contrast")).toBe(false);
    expect(root.hasAttribute("data-reduced-motion")).toBe(false);
  });
});

/** A generated `token`'s lookup, over a few hashed tokens. */
const VARS: Readonly<Record<string, string>> = {
  "colors.background": "var(--bg)",
  "colors.chrome": "var(--chrome)",
  "colors.foreground": "var(--fg)",
  "colors.neutral.950": "var(--n950)",
  "radii.md": "var(--md)",
};
const token = { var: (path: string) => VARS[path] };

const BASE = ":root:not([data-theme=light]), [data-tone=overPhoto]";
const LIGHT = "[data-theme=light]";
const CONTRAST =
  ":root[data-contrast=high]:not([data-theme=light]), [data-contrast=high] [data-tone=overPhoto]";
const LIGHT_CONTRAST = "[data-theme=light][data-contrast=high]";

/** The overrides sheet's rules, as `selector`: declarations. */
const applied = (): Record<string, Record<string, string>> => {
  const sheets = [
    ...document.head.querySelectorAll("style[data-theme-overrides]"),
  ];
  expect(sheets).toHaveLength(1);
  const sheet = (sheets[0] as HTMLStyleElement).sheet;
  if (sheet === null) {
    throw new Error("the overrides element has no sheet");
  } else {
    return Object.fromEntries(
      [...sheet.cssRules].map((rule) => {
        const { selectorText, style } = rule as CSSStyleRule;
        return [
          selectorText,
          Object.fromEntries(
            Array.from({ length: style.length }, (_, index) => {
              const name = style.item(index);
              return [name, style.getPropertyValue(name)];
            }),
          ),
        ];
      }),
    );
  }
};

describe("applyThemeOverrides", () => {
  afterEach(() => {
    applyThemeOverrides({}, { token });
  });

  it("sets each condition's custom property under the selector Panda uses for it", () => {
    applyThemeOverrides(
      {
        colors: {
          background: "#000000",
          foreground: {
            _contrastHigh: "#ffffff",
            _light: { _contrastHigh: "#000000", base: "#111111" },
            base: "#eeeeee",
          },
        },
        radii: { md: "0" },
      },
      { token },
    );

    expect(applied()).toEqual({
      [BASE]: { "--bg": "#000000", "--fg": "#eeeeee", "--md": "0" },
      [CONTRAST]: { "--fg": "#ffffff" },
      [LIGHT]: { "--bg": "#000000", "--fg": "#111111", "--md": "0" },
      [LIGHT_CONTRAST]: { "--fg": "#000000" },
    });
  });

  it("takes a string for the light theme as its base", () => {
    applyThemeOverrides({ colors: { chrome: { _light: "white" } } }, { token });

    expect(applied()).toEqual({ [LIGHT]: { "--chrome": "white" } });
  });

  it("resolves a token reference to the token's custom property", () => {
    applyThemeOverrides(
      {
        colors: {
          background:
            "color-mix(in oklab, {colors.neutral.950} 50%, {colors.foreground})",
        },
      },
      { token },
    );

    const mix = "color-mix(in oklab, var(--n950) 50%, var(--fg))";
    expect(applied()).toEqual({
      [BASE]: { "--bg": mix },
      [LIGHT]: { "--bg": mix },
    });
  });

  it("replaces the last call's overrides, and an empty theme clears them", () => {
    applyThemeOverrides({ colors: { background: "#000000" } }, { token });
    applyThemeOverrides({ colors: { foreground: "#ffffff" } }, { token });
    expect(applied()).toEqual({
      [BASE]: { "--fg": "#ffffff" },
      [LIGHT]: { "--fg": "#ffffff" },
    });

    applyThemeOverrides({}, { token });
    expect(applied()).toEqual({});
  });

  it("keeps a value in its declaration, whatever it holds", () => {
    applyThemeOverrides(
      { colors: { background: "red } :root { --fg: red" } },
      { token },
    );

    expect(Object.keys(applied())).toEqual([BASE, LIGHT]);
  });

  it("throws on a token the lookup has not, or a reference to one", () => {
    expect(() => {
      applyThemeOverrides({ colors: { bogus: "#000000" } }, { token });
    }).toThrow("colors.bogus: no such token");
    expect(() => {
      applyThemeOverrides(
        { colors: { background: "{colors.nope}" } },
        { token },
      );
    }).toThrow('colors.background: "{colors.nope}" names no token');
  });
});

describe("readThemeOverrides", () => {
  it("drops each override with no token or a reference to none, and says why", () => {
    expect(
      readThemeOverrides(
        {
          colors: {
            background: "#000000",
            bogus: "#000000",
            foreground: { _light: "{colors.nope}" },
          },
          sizes: { huge: "1px" },
        },
        token,
      ),
    ).toEqual({
      dropped: [
        "colors.bogus: no such token",
        'colors.foreground: {"_light":"{colors.nope}"} names no token',
        "sizes.huge: no such token",
      ],
      overrides: { colors: { background: "#000000" }, sizes: {} },
    });
  });
});

describe("mergeThemeOverrides", () => {
  it("takes the second's value for each token and condition it sets", () => {
    expect(
      mergeThemeOverrides(
        {
          colors: {
            background: { _light: "#ffffff", base: "#000000" },
            chrome: { _light: "#ffffff", base: "#000000" },
            foreground: "#eeeeee",
          },
          radii: { md: "0" },
        },
        {
          colors: {
            background: { base: "#111111" },
            chrome: "#111111",
            foreground: { _light: { _contrastHigh: "#000000" } },
          },
        },
      ),
    ).toEqual({
      colors: {
        background: { _light: { base: "#ffffff" }, base: "#111111" },
        chrome: "#111111",
        foreground: {
          _light: { _contrastHigh: "#000000", base: "#eeeeee" },
          base: "#eeeeee",
        },
      },
      radii: { md: "0" },
    });
  });
});
