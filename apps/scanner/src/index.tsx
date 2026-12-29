// The app module Domicile runs: follows the desktop's theme, and its accent,
// contrast and motion, and mounts the app over the scanner service it spawns.

import type { AppMain } from "@domicile-desktop/sdk/app";
import { mediaThemeSource } from "@domicile-desktop/sdk-component-library/media-theme-source";
import { followPortalAppearance } from "@domicile-desktop/sdk-component-library/portal-appearance";
import { ThemeProvider } from "@domicile-desktop/sdk-component-library/ThemeProvider";
import { applyTheme } from "@domicile-desktop/sdk-component-library/theme-core";
import { followThemeOverrides } from "@domicile-desktop/sdk-component-library/theme-overrides";
import { mount } from "@domicile-desktop/sdk-react/mount";

import icon from "../icons/scanner.svg";
import { token } from "../styled-system/tokens";
import { App } from "./App";
import { domicileDesk } from "./desk";
import { portalFileChooser } from "./file-chooser";
import { isFirstWindow } from "./first-window";
import { spawnedScannerService } from "./scanner-service";
import { storeIn } from "./store";
import { colorAt } from "./tone-picker";

import "@domicile-desktop/sdk-component-library/fonts/inter.css";
import "./global.css";

/**
 * One thread for Tesseract, which reads a page no faster with more, and takes
 * minutes on a busy computer, as they wait on each other.
 */
const TESSERACT_THREADS = { OMP_THREAD_LIMIT: "1" };

export const main: AppMain = async (root, domicile) => {
  const themes = mediaThemeSource();
  // The window draws nothing until this resolves, so it never flashes another
  // look.
  applyTheme(themes.theme ?? "dark");
  document.title = "Scanner";
  // The launcher's icon, which the shell draws for the window.
  const link = document.createElement("link");
  link.rel = "icon";
  link.href = icon;
  document.head.append(link);
  const spawnService = () =>
    spawnedScannerService(() =>
      domicile.processes.spawn(["domicile-scanner"], {
        env: TESSERACT_THREADS,
        stdin: true,
      }),
    );
  // A process of its own, so pages are read while others are scanned.
  const maker = spawnService();
  const service = spawnService();
  const chooser = portalFileChooser(domicile.dbus);
  const desk = domicileDesk(domicile, {
    clipboard: navigator.clipboard,
    print: () => {
      window.print();
    },
  });
  const [isFirst] = await Promise.all([
    isFirstWindow(navigator.locks),
    followPortalAppearance(domicile),
    followThemeOverrides(domicile, { token }),
  ]);
  const store = storeIn(localStorage, isFirst);
  mount(() => (
    <ThemeProvider source={themes}>
      <App
        chooser={chooser}
        desk={desk}
        files={domicile.files}
        maker={maker}
        readColor={colorAt}
        service={service}
        store={store}
      />
    </ThemeProvider>
  ))(root, domicile);
};
