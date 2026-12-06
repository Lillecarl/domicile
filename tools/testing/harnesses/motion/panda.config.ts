import { windowManagementPreset } from "@domicile-desktop/manganese-window-management/panda-preset";
import { domicilePreset } from "@domicile-desktop/sdk-component-library/pandacss-preset";
import { defineConfig } from "@pandacss/dev";

// The stories render manganese's own parts, so this scans their source to emit
// their CSS, as `shell-manganese` does. Hashing is deterministic per preset, so
// their class names match the rules generated here.
export default defineConfig({
  // Tests and stories style nothing the stories draw, and some pass objects
  // the extractor reads as styles.
  exclude: ["**/*.{test,stories}.{ts,tsx}"],
  hash: true,
  include: [
    "./src/**/*.{ts,tsx}",
    "../../../../platform/sdk/component-library/src/**/*.{ts,tsx}",
    "../../../../shells/manganese/window-management/src/**/*.{ts,tsx}",
  ],
  jsxFramework: "react",
  // Component props such as content are data; styles use Panda functions.
  jsxStyleProps: "none",
  outdir: "styled-system",
  preflight: true,
  presets: [domicilePreset, windowManagementPreset],
});
