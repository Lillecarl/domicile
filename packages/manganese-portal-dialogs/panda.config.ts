import { domicilePreset } from "@domicile-desktop/sdk-component-library/pandacss-preset";
import { defineConfig } from "@pandacss/dev";

// Scans every portal dialog package, so the prebuilt `styled-system/styles.css`
// (`panda cssgen`) has their rules for a shell with no Panda step of its own.
// The component library's components load the library's own sheet, with its
// reset.
export default defineConfig({
  exclude: [],
  hash: true,
  include: [
    "./src/**/*.{ts,tsx}",
    "../../packages/manganese-portal-dialog*/src/**/*.{ts,tsx}",
  ],
  jsxFramework: "react",
  // Component props such as content are data; styles use Panda functions.
  jsxStyleProps: "none",
  outdir: "styled-system",
  preflight: false,
  presets: [domicilePreset],
});
