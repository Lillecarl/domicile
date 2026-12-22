import { describe, expect, it } from "bun:test";

import { Direction } from "./direction";
import {
  ClosedWindow,
  closedWindowOf,
  MOST_REMEMBERED,
  Reopening,
  remembered,
  reopenedIn,
} from "./recently-closed";
import { Layout, LayoutNode } from "./tree/node";
import { ShellWindow } from "./window";
import { emptyWorkspace } from "./workspace";

/** Workspace 2 with these windows tabbed in one group. */
const tabbed = (...ids: readonly string[]) => ({
  ...emptyWorkspace("2"),
  tiling: {
    depth: 0,
    root: LayoutNode.Container(
      Layout.Tabbed,
      ids.map((id) => LayoutNode.Window(id)),
    ),
  },
});

const browser = (id: string, isPrivate = false, popupWindow?: number) =>
  ShellWindow.Browser(
    id,
    "https://example.com/",
    "",
    popupWindow,
    isPrivate,
    false,
  );

/** An app window (`domicile open --app`), its bar hidden as it opens. */
const appWindow = (id: string) =>
  ShellWindow.Browser(id, "https://music.example/", "", undefined, false, true);

const app = (appId: string, desktopId: string, opener?: string) => ({
  ...ShellWindow.App(appId, appId, opener),
  desktopId,
});

describe("closedWindowOf", () => {
  it("keeps a browser window's engine id and the tab it sat beside", () => {
    expect(
      closedWindowOf(browser("7"), tabbed("browser:6", "browser:7")),
    ).toEqual(
      ClosedWindow.Browser("7", {
        neighbor: { edge: Direction.Right, target: { id: "browser:6", up: 0 } },
        workspace: "2",
      }),
    );
  });

  it("keeps that the user hid a browser window's address bar", () => {
    const hidden = { ...browser("7"), barHiddenAt: "https://example.com/" };

    expect(closedWindowOf(hidden, undefined)).toEqual(
      ClosedWindow.Browser(
        "7",
        { neighbor: undefined, workspace: undefined },
        { appStart: undefined, barHiddenAt: "https://example.com/" },
      ),
    );
  });

  it("keeps where an app window opened, wherever its page is", () => {
    const away = { ...appWindow("7"), url: "https://login.example/" };

    expect(closedWindowOf(away, undefined)).toMatchObject({
      bar: {
        appStart: "https://music.example/",
        barHiddenAt: "https://music.example/",
      },
    });
  });

  it("keeps the address bar the user showed on an app window", () => {
    const shown = { ...appWindow("7"), barHiddenAt: undefined };

    expect(closedWindowOf(shown, undefined)).toMatchObject({
      bar: { appStart: "https://music.example/", barHiddenAt: undefined },
    });
  });

  it("keeps a client's desktop id", () => {
    expect(closedWindowOf(app("1", "foot"), tabbed("app:1"))).toEqual(
      ClosedWindow.App("foot", { neighbor: undefined, workspace: "2" }),
    );
  });

  it("keeps a window on no workspace with nowhere to go back to", () => {
    expect(closedWindowOf(browser("7"), undefined)).toEqual(
      ClosedWindow.Browser("7", { neighbor: undefined, workspace: undefined }),
    );
  });

  it("keeps a floating window's workspace alone", () => {
    const floating = {
      ...emptyWorkspace("3"),
      floats: [
        {
          bare: false,
          depth: 0,
          height: 100,
          root: LayoutNode.Window("app:1"),
          scratchpad: false,
          width: 100,
          x: 0,
          y: 0,
        },
      ],
    };

    expect(closedWindowOf(app("1", "foot"), floating)).toEqual(
      ClosedWindow.App("foot", { neighbor: undefined, workspace: "3" }),
    );
  });

  it("keeps no private window, which leaves nothing behind", () => {
    expect(closedWindowOf(browser("7", true), tabbed("browser:7"))).toBe(
      undefined,
    );
  });

  it("keeps no extension's popup window, which closes with its one tab", () => {
    expect(
      closedWindowOf(browser("7", false, 3), tabbed("browser:7")),
    ).toBeUndefined();
  });

  it("keeps no client with no desktop id, which nothing can start again", () => {
    expect(closedWindowOf(app("1", ""), tabbed("app:1"))).toBeUndefined();
  });

  it("keeps no dialog, which its app opens", () => {
    expect(
      closedWindowOf(app("2", "foot", "1"), tabbed("app:1", "app:2")),
    ).toBeUndefined();
  });
});

describe("remembered", () => {
  it("puts the newest first", () => {
    const slot = { neighbor: undefined, workspace: "1" };

    expect(
      remembered(
        [ClosedWindow.Browser("1", slot)],
        ClosedWindow.Browser("2", slot),
      ),
    ).toEqual([
      ClosedWindow.Browser("2", slot),
      ClosedWindow.Browser("1", slot),
    ]);
  });

  it("forgets the oldest past the most it keeps", () => {
    const slot = { neighbor: undefined, workspace: "1" };
    const full = Array.from({ length: MOST_REMEMBERED }, (_, at) =>
      ClosedWindow.Browser(String(at), slot),
    );

    const kept = remembered(full, ClosedWindow.Browser("new", slot));

    expect(kept).toHaveLength(MOST_REMEMBERED);
    expect(kept.at(-1)).toEqual(
      ClosedWindow.Browser(String(MOST_REMEMBERED - 2), slot),
    );
  });
});

describe("reopenedIn", () => {
  const slot = { neighbor: undefined, workspace: "1" };

  it("finds a browser window by its id", () => {
    expect(
      reopenedIn(Reopening.Browser("browser:8", slot), [browser("8")]),
    ).toBe("browser:8");
  });

  it("waits for a browser window not yet listed", () => {
    expect(
      reopenedIn(Reopening.Browser("browser:8", slot), [browser("7")]),
    ).toBeUndefined();
  });

  it("finds a client's new window by its desktop id", () => {
    expect(
      reopenedIn(Reopening.App("foot", slot, ["app:1"]), [
        app("1", "foot"),
        app("2", "editor"),
        app("3", "foot"),
      ]),
    ).toBe("app:3");
  });

  it("passes over the windows of the app that were open already", () => {
    expect(
      reopenedIn(Reopening.App("foot", slot, ["app:1"]), [app("1", "foot")]),
    ).toBeUndefined();
  });
});
