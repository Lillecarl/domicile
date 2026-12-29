// A window on the desk, whether an application's or a web page's. The SDK
// lists the two apart; a shell draws one kind of frame around both.

import type { BrowserWindow } from "@domicile-desktop/sdk/desktop/browser";
import type { Box, ClientWindow } from "@domicile-desktop/sdk/desktop/windows";
import type { App } from "@domicile-desktop/sdk-component-library/useAppNames";

export enum WindowKind {
  App,
  Page,
}

/** What both kinds have. */
type Common = {
  /** Names the window among both kinds. */
  id: string;
  /** What the desktop calls it: an app id, or a browser window's id. */
  ref: string;
  /**
   * The compositor's id for the window, never given to another, not even after
   * a restart as `ref` is. `undefined` until it has listed a browser window.
   */
  toplevelId: string | undefined;
  title: string;
  app: App;
  /** The {@link OpenWindow.id} of the window it came from. */
  opener: string | undefined;
  urgent: boolean;
  /** Its page is private, and so are its title and address. */
  isPrivate: boolean;
  /** A dialog, or a window of a fixed size. */
  dialog: boolean;
  /** An agent works in it, so it opens without taking the keyboard. */
  agent: boolean;
};

const OpenWindow = {
  App: (common: Common, client: ClientWindow) => ({
    ...common,
    client,
    kind: WindowKind.App as const,
  }),
  Page: (common: Common, page: BrowserWindow) => ({
    ...common,
    kind: WindowKind.Page as const,
    page,
  }),
};

export type OpenWindow = ReturnType<
  (typeof OpenWindow)[keyof typeof OpenWindow]
>;

export type AppWindow = Extract<OpenWindow, { kind: WindowKind.App }>;
export type PageWindow = Extract<OpenWindow, { kind: WindowKind.Page }>;

/** The {@link OpenWindow.id} of the application window `appId`. */
export const appWindowId = (appId: string): string => `app:${appId}`;

/** The {@link OpenWindow.id} of the browser window `id`. */
export const pageWindowId = (id: string): string => `page:${id}`;

/** Every window but the popups, applications first, named by `named`. */
export const openWindows = (
  apps: readonly ClientWindow[],
  pages: readonly BrowserWindow[],
  named: (appId: string) => App,
): readonly OpenWindow[] => [
  ...apps
    .filter(({ parent }) => parent === undefined)
    .map((client) =>
      OpenWindow.App(
        {
          agent: client.heldBy !== undefined,
          app: named(client.desktopId),
          dialog: client.dialog,
          id: appWindowId(client.appId),
          isPrivate: false,
          opener:
            client.transientFor === undefined
              ? undefined
              : appWindowId(client.transientFor),
          ref: client.appId,
          title:
            client.title === "" ? named(client.desktopId).name : client.title,
          toplevelId: client.toplevelId,
          urgent: client.urgent,
        },
        client,
      ),
    ),
  ...pages.map((page) =>
    OpenWindow.Page(
      {
        agent: page.agent !== undefined,
        app: page.isApp ? named(page.appId) : WEB,
        dialog: false,
        id: pageWindowId(page.id),
        isPrivate: page.isPrivate,
        opener:
          page.opener === undefined ? undefined : pageWindowId(page.opener),
        ref: page.id,
        title: page.title === "" ? siteOf(page.url) : page.title,
        toplevelId: page.toplevelId,
        urgent: page.urgent,
      },
      page,
    ),
  ),
];

/** The app a browser window belongs to. */
const WEB: App = { icon: undefined, name: "Web" };

/** The site at `url`, for a page that has not said its title. */
export const siteOf = (url: string): string => {
  const host = URL.parse(url)?.host ?? "";
  return host === "" ? "New page" : host;
};

type Size = Pick<Box, "height" | "width">;

/** The size `window` asks to open at, or of `sizes` where it asks for none. */
export const openingSize = (
  window: OpenWindow,
  sizes: { app: Size; page: Size },
): Size => {
  switch (window.kind) {
    case WindowKind.App: {
      const { height, width } = window.client;
      return {
        height: height ?? sizes.app.height,
        width: width ?? sizes.app.width,
      };
    }
    case WindowKind.Page: {
      return sizes.page;
    }
  }
};
