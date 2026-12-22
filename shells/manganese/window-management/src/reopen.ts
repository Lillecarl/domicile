// What `reopen` does outside the window state: asks the engine to restore a
// closed browser window, or starts a closed client's app again from its
// desktop entry. The window state puts the window back once it opens; see
// `recently-closed.ts`.

import type { Apps } from "@domicile-desktop/sdk/desktop/apps";
import type { Browser } from "@domicile-desktop/sdk/desktop/browser";
import type { InstalledApp } from "@domicile-desktop/sdk/system";

import type { ClosedWindow } from "./recently-closed";
import { ClosedKind, Reopening } from "./recently-closed";
import type { ShellWindow } from "./window";
import { browserWindowId, WindowKind } from "./window";

/** What `reopen` calls on the desktop. */
export type ReopenDesktop = {
  readonly apps: Pick<Apps, "installed">;
  readonly browser: Pick<Browser, "restoreClosed">;
};

/**
 * Brings `closed` back, `windows` giving the ones open now; `launch` starts
 * an app's command as the launcher does (`useWindows`), so starting programs
 * stays in one place. Resolves the
 * window to wait for, or `undefined` when nothing is coming: the engine kept
 * nothing of the browser window, or no desktop entry starts the client's
 * app. Rejects when the desk's apps can't be read.
 */
export const reopened = async (
  desktop: ReopenDesktop,
  closed: ClosedWindow,
  windows: () => readonly ShellWindow[],
  launch: (command: readonly string[]) => void,
): Promise<Reopening | undefined> => {
  switch (closed.kind) {
    case ClosedKind.Browser: {
      const id = await desktop.browser.restoreClosed(closed.windowId);
      return id === undefined
        ? undefined
        : Reopening.Browser(browserWindowId(id), closed.slot, closed.bar);
    }
    case ClosedKind.App: {
      const installed = (await desktop.apps.installed()).match({
        Err: (error) => {
          throw new Error(`reopen: the desk's apps: ${error.message}`);
        },
        Ok: (apps) => apps,
      });
      const app = appFor(installed, closed.desktopId);
      if (app === undefined) {
        return undefined;
      } else {
        // Just before it starts, so its window is none of these and every
        // other one is.
        const open = windows().flatMap((window) =>
          window.kind === WindowKind.App &&
          window.desktopId === closed.desktopId
            ? [window.id]
            : [],
        );
        launch(app.command);
        return Reopening.App(closed.desktopId, closed.slot, open);
      }
    }
  }
};

/**
 * The entry that starts the client whose Wayland app id is `desktopId`: the
 * one it names, else the one whose `StartupWMClass` it is. In any case, as
 * the windows' icons match (`client-icons.ts`).
 */
const appFor = (
  installed: readonly InstalledApp[],
  desktopId: string,
): InstalledApp | undefined => {
  const id = desktopId.toLowerCase();
  return (
    installed.find(
      (app) => app.id.replace(/\.desktop$/, "").toLowerCase() === id,
    ) ?? installed.find((app) => app.windowClass?.toLowerCase() === id)
  );
};
