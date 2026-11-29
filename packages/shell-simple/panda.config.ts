import { domicilePreset } from "@domicile-desktop/sdk-component-library/pandacss-preset";
import { defineConfig } from "@pandacss/dev";

// Only for the sdk-component-library controls and portal dialogs this desktop
// renders through `PortalDialogs`. Its own look is `src/shell.css`. Hashing
// must match the library's, so its runtime class names match the rules
// generated here.
export default defineConfig({
  exclude: [],
  hash: true,
  include: [
    "../../packages/sdk-component-library/src/**/*.{ts,tsx}",
    "../../packages/manganese-portal-dialog*/src/**/*.{ts,tsx}",
  ],
  jsxFramework: "react",
  // Component props such as content are data; styles use Panda functions.
  jsxStyleProps: "none",
  outdir: "styled-system",
  // `src/shell.css` resets what this desktop draws.
  preflight: false,
  presets: [domicilePreset],
});
