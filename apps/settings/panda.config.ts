import { domicilePreset } from "@domicile-desktop/sdk-component-library/pandacss-preset";
import { defineConfig } from "@pandacss/dev";

export default defineConfig({
  exclude: [],
  globalCss: {
    "html, body, #root": {
      blockSize: "100%",
    },
  },
  hash: true,
  include: [
    "./src/**/*.{ts,tsx}",
    "../../platform/sdk/component-library/src/**/*.{ts,tsx}",
  ],
  jsxFramework: "react",
  // Component props such as content are data; styles use Panda functions.
  jsxStyleProps: "none",
  outdir: "styled-system",
  preflight: true,
  presets: [domicilePreset],
  theme: {
    extend: {
      keyframes: {
        // A page or panel arriving.
        rise: {
          "0%": { opacity: "0", transform: "translateY({spacing.1.5})" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
      },
    },
  },
});
