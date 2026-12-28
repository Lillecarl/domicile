import { domicilePreset } from "@domicile-desktop/sdk-component-library/pandacss-preset";
import { defineConfig } from "@pandacss/dev";

export default defineConfig({
  exclude: [],
  globalCss: {
    // Only the pages go on paper, up to its edges.
    "@media print": {
      "@page": { margin: 0 },
      // Over the inline `display` of the element the app is drawn in.
      "body > :not([data-print])": { display: "none !important" },
      "html, body": { blockSize: "auto" },
    },
    "html, body": {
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
});
