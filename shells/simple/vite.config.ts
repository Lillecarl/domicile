import { shellBuild } from "@domicile-desktop/sdk-vite";
import pandacssPostcssPlugin from "@pandacss/dev/postcss";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Builds the shell as a module. Domicile writes the document and serves this
// directory, so there is no `index.html` and the CSS ships in the bundle. See
// `@domicile-desktop/sdk-vite` for the reasons. `base: "./"` makes emitted
// URLs relative to the document.
const shell = shellBuild({ entry: "src/index.tsx" });

export default defineConfig({
  base: "./",
  build: { ...shell.build, outDir: ".vite/renderer/main_window" },
  css: {
    postcss: {
      // @pandacss/dev bundles another postcss version than Vite, so the
      // plugin types differ; the runtime shapes are the same. See
      // shell-manganese's vite.config.ts.
      plugins: [pandacssPostcssPlugin as never],
    },
  },
  plugins: [react(), ...shell.plugins],
});
