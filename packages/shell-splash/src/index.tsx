// Entry point: `Shell` draws the splash in the desktop's theme and accent.
// Importing this module only installs its stylesheet.

import type { Shell as ShellModule } from "@domicile-desktop/sdk/shell";
import { applyAppearance } from "@domicile-desktop/sdk-component-library/appearance";
import { createRoot } from "react-dom/client";

import { followTheme } from "./follow-theme";
import { Splash } from "./Splash";

import "@domicile-desktop/sdk-component-library/fonts/inter.css";
import "./global.css";

/** The splash, mounted into `root` for as long as the page lives. */
export const Shell: ShellModule = (root, domicile) => {
  followTheme(domicile);
  const { appearance } = domicile;
  applyAppearance(appearance);
  appearance.on("change", () => {
    applyAppearance(appearance);
  });
  // A child of `root`: the document reports failures by appending to it.
  const mount = document.createElement("div");
  root.append(mount);
  createRoot(mount).render(<Splash domicile={domicile} />);
};
