// The app module Domicile runs: follows the desktop's theme, and its accent,
// contrast and motion, and mounts the app over the settings host it spawns.

import type { AppMain } from "@domicile-desktop/sdk/app";
import { mediaThemeSource } from "@domicile-desktop/sdk-component-library/media-theme-source";
import { followPortalAppearance } from "@domicile-desktop/sdk-component-library/portal-appearance";
import { ThemeProvider } from "@domicile-desktop/sdk-component-library/ThemeProvider";
import { applyTheme } from "@domicile-desktop/sdk-component-library/theme-core";
import { followThemeOverrides } from "@domicile-desktop/sdk-component-library/theme-overrides";
import { mount } from "@domicile-desktop/sdk-react/mount";

import icon from "../icons/settings.svg";
import { token } from "../styled-system/tokens";
import { App } from "./App";
import { hostExtensions } from "./extensions";
import { spawnedHost } from "./host";

import "@domicile-desktop/sdk-component-library/fonts/inter.css";
import "./global.css";

export const main: AppMain = async (root, domicile) => {
  const themes = mediaThemeSource();
  // The window draws nothing until this resolves, so it never flashes another
  // look.
  applyTheme(themes.theme ?? "dark");
  document.title = "Settings";
  // The launcher's icon, which the shell draws for the window.
  const link = document.createElement("link");
  link.rel = "icon";
  link.href = icon;
  document.head.append(link);
  const settings = spawnedHost(() =>
    domicile.processes.spawn(["domicile-app-host"], { stdin: true }),
  );
  const extensions = hostExtensions(settings);
  await Promise.all([
    followPortalAppearance(domicile),
    followThemeOverrides(domicile, { token }),
  ]);
  mount(() => (
    <ThemeProvider source={themes}>
      <App extensions={extensions} host={settings} />
    </ThemeProvider>
  ))(root, domicile);
};
