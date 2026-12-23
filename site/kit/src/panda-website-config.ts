import { domicilePreset } from "@domicile-desktop/sdk-component-library/pandacss-preset";
import type { Config } from "@pandacss/dev";

/**
 * A website's Panda config: the library's preset, the page colors and fonts
 * (set by `fontVariables`), plus `extra`. Each website scans its own source,
 * the library's and this package's.
 */
export const websitePandaConfig = (extra: Config = {}): Config => ({
  exclude: [],
  hash: { className: true, cssVar: false },
  include: [
    "./src/**/*.{ts,tsx}",
    "../platform/sdk/component-library/src/**/*.{ts,tsx}",
    "../site/kit/src/**/*.{ts,tsx}",
  ],
  jsxFramework: "react",
  // Component props such as content are data; styles use Panda functions.
  jsxStyleProps: "none",
  outdir: "styled-system",
  preflight: true,
  presets: [domicilePreset],
  ...extra,
  globalCss: {
    "html, body": {
      backgroundColor: "background",
      color: "foreground",
      fontFamily: "body",
      lineHeight: "normal",
    },
    ...extra.globalCss,
  },
  theme: {
    ...extra.theme,
    extend: {
      ...extra.theme?.extend,
      tokens: {
        ...extra.theme?.extend?.tokens,
        fonts: {
          body: { value: "var(--font-inter), system-ui, sans-serif" },
          code: { value: "var(--font-jetbrains-mono), monospace" },
          display: { value: "var(--font-space-grotesk), sans-serif" },
        },
      },
    },
  },
});
