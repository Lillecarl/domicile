import { describe, expect, it } from "bun:test";

import { AddressBarChange } from "./address-bar-change";
import { Axis, Direction } from "./direction";
import type { ClosedWindow as Closed } from "./recently-closed";
import { ClosedKind, ClosedWindow, Reopening } from "./recently-closed";
import { EDGE, SURFACE_TUCK, TITLE_BAR } from "./rect";
import { Beside } from "./tree/drop";
import {
  Layout,
  LayoutNode,
  NodeKind,
  showsOneChild,
  windowsIn,
} from "./tree/node";
import { RESIZE_STEP } from "./tree/resize";
import { focusedNodeOf, shownOver, windowsOf } from "./tree/tiling";
import { appWindowId, browserWindowId } from "./window";
import type { WindowState } from "./window-state";
import {
  activeIdOf,
  activeIsPrivate,
  closedBrowsersOf,
  closedIdsOf,
  currentHere,
  currentOn,
  isShutInOverview,
  NO_WINDOWS,
  reduceWindows,
  screenHolding,
  screenOfApp,
  shutIdsOf,
  titlesByWorkspace,
  WindowAction,
  WORKSPACES,
  windowActedOn,
  windowNamed,
  workspaceHere,
  workspaceNamed,
  workspaceOn,
  workspacesOn,
} from "./window-state";
import type { Workspace } from "./workspace";
import {
  commandedWindowsOn,
  fullscreenOn,
  pointedOn,
  windowsOn,
} from "./workspace";

const reduce = (
  state: WindowState,
  ...actions: readonly WindowAction[]
): WindowState => actions.reduce(reduceWindows, state);

/** A desktop with these clients open on workspace 1. */
const desktop = (...appIds: readonly string[]): WindowState =>
  reduce(
    NO_WINDOWS,
    ...appIds.map((appId) => WindowAction.AppAppeared(appId, appId)),
  );

const APP = appWindowId;
const BROWSER = browserWindowId;

/** A browser window as the engine lists it. */
const listed = (
  id: string,
  url: string,
  popup: { popupWindow: number; width: number; height: number } = {
    height: 0,
    popupWindow: 0,
    width: 0,
  },
  extensionWindow: number | undefined = undefined,
) => ({
  agent: undefined,
  appId: "",
  extensionWindow,
  height: popup.height,
  id,
  ignoresPointer: false,
  isApp: false,
  isCaptured: false,
  isDiscarded: false,
  isHidden: false,
  isPrivate: false,
  isShared: false,
  menu: undefined,
  menuBarAutoHide: false,
  menuBarVisible: true,
  messageBox: undefined,
  opener: undefined,
  parent: undefined,
  partition: "",
  pid: undefined,
  popupMenu: undefined,
  popupWindow: popup.popupWindow === 0 ? undefined : popup.popupWindow,
  profile: "default",
  shape: undefined,
  title: "",
  toplevelId: undefined,
  urgent: false,
  url,
  wantsFullscreen: false,
  wantsMaximized: false,
  wantsMinimized: false,
  width: popup.width,
  x: 0,
  y: 0,
});

/** Screens of 1920 by 1080, left to right in the order named. */
const sideBySide = (...names: readonly string[]) =>
  names.map((name, at) => ({
    box: { height: 1080, width: 1920, x: at * 1920, y: 0 },
    name,
  }));

describe("the windows a host announces", () => {
  it("opens a window for each client, tiled on the workspace on screen", () => {
    const state = desktop("kitty", "editor");

    expect(windowsOn(workspaceHere(state))).toEqual([
      APP("kitty"),
      APP("editor"),
    ]);
    expect(activeIdOf(state)).toBe(APP("editor"));
  });

  it("remembers the window that opened one", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.AppAppeared("editor", "editor", "kitty"),
    );

    expect(state.windows.find(({ id }) => id === APP("editor"))).toMatchObject({
      opener: APP("kitty"),
    });
  });

  it("remembers no opener for a window nothing opened", () => {
    expect(desktop("kitty").windows).toMatchObject([{ opener: undefined }]);
  });

  it("takes the window away when the client goes", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.AppClosed("editor"),
    );

    expect(state.windows.map(({ id }) => id)).toEqual([APP("kitty")]);
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("re-announces a client it already has a window for as the same window", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.AppAppeared("kitty", "kitty"),
    );

    expect(state.windows).toHaveLength(1);
  });

  it("names the window whatever the client last called it", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.AppTitled("kitty", "vim ~/notes"),
    );

    expect(state.windows[0]).toMatchObject({ title: "vim ~/notes" });
  });

  it("knows the desktop entry the client last named", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.AppDesktopIdChanged("kitty", "kitty"),
    );

    expect(state.windows[0]).toMatchObject({ desktopId: "kitty" });
  });

  it("grants a client asking for the keyboard, on the workspace it is on", () => {
    // The compositor forwards xdg-activation requests without granting them;
    // manganese grants them and switches to the window's workspace.
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.FocusRequested(APP("kitty")),
    );

    expect(currentHere(state)).toBe("1");
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("shows the hidden tab of a window it grants the keyboard", () => {
    // As from a notification click: the window must be seen, not only focused.
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.LayoutSet(Layout.Tabbed),
      WindowAction.FocusRequested(APP("kitty")),
    );

    const { root } = workspaceNamed(state, "1").tiling;
    expect(activeIdOf(state)).toBe(APP("kitty"));
    expect(root === undefined ? undefined : shownOver(root, APP("kitty"))).toBe(
      APP("kitty"),
    );
  });

  it("warps the pointer to a window it grants the keyboard", () => {
    // Counted as a key press is: the pointer is elsewhere, and focus follows
    // it, so it would take the keyboard back.
    const state = desktop("kitty", "editor");

    expect(
      reduceWindows(state, WindowAction.FocusRequested(APP("kitty"))).pressed,
    ).toBe(state.pressed + 1);
  });

  it("leaves the user's keyboard where it is when an agent holds the window asking", () => {
    // A page an agent drives asks to be in front when the agent focuses a
    // field in it. The user's keyboard must not follow.
    const state = desktop("kitty", "editor");

    expect(
      reduceWindows(state, WindowAction.FocusRequested(APP("kitty"), true)),
    ).toBe(state);
  });

  it("leaves a window that already has the keyboard as it is", () => {
    // A launched window asks with the launch's token once it opens focused.
    // Where the pointer goes is then the new window's rule.
    const state = desktop("kitty", "editor");

    expect(
      reduceWindows(state, WindowAction.FocusRequested(APP("editor"))),
    ).toBe(state);
  });
});

// The stage redraws only what changed, by identity, so a report that changes
// nothing keeps the state, and one that changes a window keeps the others.
describe("a report that changes nothing", () => {
  it("keeps the desktop when the engine lists the same browser windows", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([
        listed("1", "https://example.com/"),
        listed("2", "https://docs.rs/"),
      ]),
    );

    expect(
      reduceWindows(
        state,
        WindowAction.BrowserWindowsListed([
          listed("1", "https://example.com/"),
          listed("2", "https://docs.rs/"),
        ]),
      ),
    ).toBe(state);
  });

  it("keeps the browser windows whose pages did not change", () => {
    const state = reduce(
      desktop(),
      WindowAction.BrowserWindowsListed([
        listed("1", "https://example.com/"),
        listed("2", "https://docs.rs/"),
      ]),
    );

    const next = reduceWindows(
      state,
      WindowAction.BrowserWindowsListed([
        listed("1", "https://example.com/"),
        listed("2", "https://docs.rs/std"),
      ]),
    );

    expect(next.windows[0]).toBe(state.windows[0]);
    expect(next.windows[1]).toMatchObject({ url: "https://docs.rs/std" });
  });

  it("keeps a cursor a client drew until it names one again", () => {
    const drawn =
      'image-set(url("data:image/png;base64,iVBO") 1x) 1 2, default';
    const drawing = reduce(
      desktop("gimp"),
      WindowAction.AppCursorChanged("gimp", "default", drawn),
    );
    expect(drawing.windows[0]).toMatchObject({
      cursor: "default",
      cursorImage: drawn,
    });

    const named = reduce(
      drawing,
      WindowAction.AppCursorChanged("gimp", "crosshair"),
    );
    expect(named.windows[0]).toMatchObject({
      cursor: "crosshair",
      cursorImage: undefined,
    });
  });

  it("keeps the desktop when a window is told what it already has", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.AppCursorChanged("kitty", "text"),
      WindowAction.AppDesktopIdChanged("kitty", "kitty"),
      WindowAction.BrowserWindowsListed([listed("1", "https://docs.rs/")]),
      WindowAction.BrowserIconChanged("1", "https://docs.rs/icon.svg"),
      WindowAction.BrowserDescribed("1", "Rust documentation"),
    );

    expect(
      reduce(
        state,
        WindowAction.AppTitled("kitty", "kitty"),
        WindowAction.AppCursorChanged("kitty", "text"),
        WindowAction.AppDesktopIdChanged("kitty", "kitty"),
        WindowAction.BrowserIconChanged("1", "https://docs.rs/icon.svg"),
        WindowAction.BrowserDescribed("1", "Rust documentation"),
      ),
    ).toBe(state);
  });
});

describe("the browser windows the engine lists", () => {
  it("opens one on the workspace on screen and works in it", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([listed("1", "https://example.com/")]),
    );

    expect(activeIdOf(state)).toBe(BROWSER("1"));
    expect(state.windows[1]).toMatchObject({ title: "example.com" });
  });

  it("asks for one and opens nothing until it is listed", () => {
    // The engine owns the page, so the window arrives with the list.
    const state = reduce(
      desktop("kitty"),
      WindowAction.BrowserOpened("https://example.com/", false),
    );

    expect(state.windows).toHaveLength(1);
  });

  it("marks a private window as private", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([
        { ...listed("1", "https://example.com/"), isPrivate: true },
      ]),
    );

    expect(state.windows[1]).toMatchObject({ isPrivate: true });
  });

  it("says whether the active window is a private one", () => {
    const listedPrivate = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([
        { ...listed("1", "https://example.com/"), isPrivate: true },
      ]),
    );

    expect(activeIsPrivate(listedPrivate)).toBe(true);
    expect(activeIsPrivate(desktop("kitty"))).toBe(false);
  });

  it("names a window after the site its page is at now", () => {
    const state = reduce(
      desktop(),
      WindowAction.BrowserWindowsListed([listed("1", "https://example.com/")]),
      WindowAction.BrowserWindowsListed([listed("1", "https://docs.rs/")]),
    );

    expect(state.windows).toHaveLength(1);
    expect(state.windows[0]).toMatchObject({ title: "docs.rs" });
  });

  it("marks a window with its page's icon, through later lists", () => {
    const state = reduce(
      desktop(),
      WindowAction.BrowserWindowsListed([listed("1", "https://docs.rs/")]),
      WindowAction.BrowserIconChanged("1", "https://docs.rs/icon.svg"),
      WindowAction.BrowserWindowsListed([listed("1", "https://docs.rs/std")]),
    );

    expect(state.windows[0]).toMatchObject({
      icon: "https://docs.rs/icon.svg",
    });
  });

  it("takes the icon away from a page that has none", () => {
    const state = reduce(
      desktop(),
      WindowAction.BrowserWindowsListed([listed("1", "https://docs.rs/")]),
      WindowAction.BrowserIconChanged("1", "https://docs.rs/icon.svg"),
      WindowAction.BrowserIconChanged("1", ""),
    );

    expect(state.windows[0]).toMatchObject({ icon: undefined });
  });

  it("marks one that wants attention, through later lists, until it stops", () => {
    const urgent = reduce(
      desktop(),
      WindowAction.BrowserWindowsListed([listed("1", "https://docs.rs/")]),
      WindowAction.BrowserUrgent("1", true),
      WindowAction.BrowserWindowsListed([listed("1", "https://docs.rs/std")]),
    );
    expect(urgent.windows[0]).toMatchObject({ isUrgent: true });

    expect(
      reduce(urgent, WindowAction.BrowserUrgent("1", false)).windows[0],
    ).toMatchObject({ isUrgent: false });
  });

  it("describes a window with its page's description, through later lists", () => {
    const state = reduce(
      desktop(),
      WindowAction.BrowserWindowsListed([listed("1", "https://docs.rs/")]),
      WindowAction.BrowserDescribed("1", "Rust documentation"),
      WindowAction.BrowserWindowsListed([listed("1", "https://docs.rs/std")]),
    );

    expect(state.windows[0]).toMatchObject({
      description: "Rust documentation",
    });
  });

  it("takes the description away from a page that has none", () => {
    const state = reduce(
      desktop(),
      WindowAction.BrowserWindowsListed([listed("1", "https://docs.rs/")]),
      WindowAction.BrowserDescribed("1", "Rust documentation"),
      WindowAction.BrowserDescribed("1", ""),
    );

    expect(state.windows[0]).toMatchObject({ description: undefined });
  });

  it("names a window after its page's title once the page has one", () => {
    const state = reduce(
      desktop(),
      WindowAction.BrowserWindowsListed([listed("1", "https://docs.rs/")]),
      WindowAction.BrowserWindowsListed([
        { ...listed("1", "https://docs.rs/"), title: "Docs.rs" },
      ]),
    );

    expect(state.windows[0]).toMatchObject({ title: "Docs.rs" });
  });

  it("fills the screen with a window while its page is fullscreen", () => {
    const listing = WindowAction.BrowserWindowsListed([
      listed("1", "https://example.com/"),
    ]);
    const full = reduce(
      desktop("kitty"),
      listing,
      WindowAction.PageFullscreened(BROWSER("1"), true),
    );

    expect(workspaceHere(full).fullscreen).toMatchObject({ id: BROWSER("1") });
    expect(
      workspaceHere(
        reduce(full, WindowAction.PageFullscreened(BROWSER("1"), false)),
      ).fullscreen,
    ).toBeUndefined();
  });

  it("takes a window away when the engine no longer lists it", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([listed("1", "https://example.com/")]),
      WindowAction.BrowserWindowsListed([]),
    );

    expect(state.windows.map(({ id }) => id)).toEqual([APP("kitty")]);
  });

  it("leaves a browser window for the engine to close", () => {
    // `closeBrowserWindow` is asked, and the window goes when the list says.
    const state = reduce(
      desktop(),
      WindowAction.BrowserWindowsListed([listed("1", "https://example.com/")]),
      WindowAction.WindowKilled(),
    );

    expect(state.windows).toHaveLength(1);
  });

  it("leaves a client's window for the client to close", () => {
    // `closeApp` is a request: an editor with unsaved work may stay open, so
    // the window is removed only when the host reports it closed.
    const state = reduce(desktop("editor"), WindowAction.WindowKilled());

    expect(state.windows).toHaveLength(1);
  });
});

describe("the address bar a command shows or hides", () => {
  const TOGGLE = WindowAction.AddressBarSwitched(AddressBarChange.Toggle);

  it("hides a browser window's bar at the address its page is at, and shows it again", () => {
    const hidden = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([listed("1", "https://docs.rs/")]),
      TOGGLE,
    );

    expect(hidden.windows[1]).toMatchObject({
      barHiddenAt: "https://docs.rs/",
    });
    expect(reduce(hidden, TOGGLE).windows[1]).toMatchObject({
      barHiddenAt: undefined,
    });
  });

  it("shows an app window's bar, and hides it at the address it opened at", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([
        { ...listed("1", "https://music.example/"), isApp: true },
      ]),
      WindowAction.BrowserWindowsListed([
        { ...listed("1", "https://login.example/"), isApp: true },
      ]),
      WindowAction.AddressBarSwitched(AddressBarChange.Show),
      WindowAction.AddressBarSwitched(AddressBarChange.Hide),
    );

    // Hiding restores the app's origin, so the window shows a read-only
    // address until its page returns there.
    expect(state.windows[1]).toMatchObject({
      barHiddenAt: "https://music.example/",
      url: "https://login.example/",
    });
  });

  it("keeps an app window's origin when its hidden bar is hidden again", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([
        { ...listed("1", "https://music.example/"), isApp: true },
      ]),
      WindowAction.BrowserWindowsListed([
        { ...listed("1", "https://login.example/"), isApp: true },
      ]),
      WindowAction.AddressBarSwitched(AddressBarChange.Hide),
    );

    expect(state.windows[1]).toMatchObject({
      barHiddenAt: "https://music.example/",
    });
  });

  it("keeps where the bar was hidden as the engine lists the page elsewhere", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([listed("1", "https://docs.rs/")]),
      TOGGLE,
      WindowAction.BrowserWindowsListed([listed("1", "https://docs.rs/std")]),
    );

    expect(state.windows[1]).toMatchObject({
      barHiddenAt: "https://docs.rs/",
      url: "https://docs.rs/std",
    });
  });

  it("leaves a client's window as it is", () => {
    // A client draws its own window, so it has no bar to show or hide.
    const before = desktop("kitty");

    expect(reduce(before, TOGGLE)).toBe(before);
  });

  it("leaves an extension popup as it is", () => {
    // A popup is drawn without a bar, and with no read-only address either.
    const before = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([
        listed("1", "chrome-extension://vault/popup/index.html", {
          height: 630,
          popupWindow: 7,
          width: 380,
        }),
      ]),
    );

    expect(reduce(before, TOGGLE)).toBe(before);
  });
});

// A dialog, such as pinentry, or a window a floating rule names.
describe("the windows their apps hide", () => {
  /** Electron window `id`, as the engine lists it, `hidden` or not. */
  const app = (id: string, hidden: boolean) => ({
    ...listed(id, "file:///app/index.html"),
    appId: "slack",
    isApp: true,
    isHidden: hidden,
  });

  /** Slack's window listed and shown beside kitty. */
  const shown = () =>
    reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([app("1", false)], []),
    );

  it("opens a window its app hid on no workspace, its page running", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([app("1", true)], []),
    );

    expect(state.windows.map(({ id }) => id)).toContain(BROWSER("1"));
    expect(windowsOn(workspaceHere(state))).toEqual([APP("kitty")]);
    expect(activeIdOf(state)).toBe(APP("kitty"));
    expect(shutIdsOf(state)).toEqual([BROWSER("1")]);
  });

  it("takes the window off its workspace when its app hides it", () => {
    const state = reduce(
      shown(),
      WindowAction.BrowserWindowsListed([app("1", true)], []),
    );

    expect(state.windows.map(({ id }) => id)).toContain(BROWSER("1"));
    expect(windowsOn(workspaceHere(state))).toEqual([APP("kitty")]);
    expect(closedBrowsersOf(state)).toEqual(["1"]);
  });

  it("shows the window on the workspace on screen when its app shows it", () => {
    const hidden = reduce(
      shown(),
      WindowAction.BrowserWindowsListed([app("1", true)], []),
    );
    const state = reduce(
      hidden,
      WindowAction.BrowserWindowsListed([app("1", false)], []),
    );

    expect(windowsOn(workspaceHere(state))).toEqual([
      APP("kitty"),
      BROWSER("1"),
    ]);
    expect(shutIdsOf(state)).toEqual([]);
  });

  it("leaves a window where it is when its listing changes otherwise", () => {
    const before = shown();
    const state = reduce(
      before,
      WindowAction.BrowserWindowsListed(
        [{ ...app("1", false), title: "Slack" }],
        [],
      ),
    );

    expect(windowsOn(workspaceHere(state))).toEqual(
      windowsOn(workspaceHere(before)),
    );
  });
});

describe("the apps that run in the background", () => {
  /** App window `id` of app `appId`, as the engine lists it. */
  const app = (id: string, appId: string) => ({
    ...listed(id, "https://messages.example/"),
    appId,
    isApp: true,
  });

  /** Messages' window listed, with Messages running in the background. */
  const running = () =>
    reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([app("1", "messages")], ["messages"]),
    );

  it("opens a background app's window hidden, keeping the window in front", () => {
    const state = running();

    expect(state.windows.map(({ id }) => id)).toContain(BROWSER("1"));
    expect(windowsOn(workspaceHere(state))).toEqual([APP("kitty")]);
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("opens another app's window as any other", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([app("1", "mail")], ["messages"]),
    );

    expect(activeIdOf(state)).toBe(BROWSER("1"));
  });

  it("shows the hidden window on the workspace on screen when it asks to be in front", () => {
    const state = reduce(running(), WindowAction.FocusRequested(BROWSER("1")));

    expect(windowsOn(workspaceHere(state))).toEqual([
      APP("kitty"),
      BROWSER("1"),
    ]);
    expect(activeIdOf(state)).toBe(BROWSER("1"));
  });

  it("hides the window again when it is closed", () => {
    const shown = reduce(running(), WindowAction.FocusRequested(BROWSER("1")));
    const state = reduce(
      shown,
      WindowAction.WindowClosed(BROWSER("1"), undefined),
    );

    expect(state.windows.map(({ id }) => id)).toContain(BROWSER("1"));
    expect(windowsOn(workspaceHere(state))).toEqual([APP("kitty")]);
    expect(closedIdsOf(shown, [BROWSER("1"), APP("kitty")])).toEqual([
      APP("kitty"),
    ]);
  });

  it("hides the window when it is killed", () => {
    const shown = reduce(running(), WindowAction.FocusRequested(BROWSER("1")));
    const state = reduce(shown, WindowAction.WindowKilled());

    expect(state.windows.map(({ id }) => id)).toContain(BROWSER("1"));
    expect(windowsOn(workspaceHere(state))).toEqual([APP("kitty")]);
  });

  it("counts the window closed only while it is off every workspace and the scratchpad", () => {
    const shown = reduce(running(), WindowAction.FocusRequested(BROWSER("1")));
    const stashed = reduce(shown, WindowAction.WindowSentToScratchpad());
    const closed = reduce(
      shown,
      WindowAction.WindowClosed(BROWSER("1"), undefined),
    );

    expect(closedBrowsersOf(running())).toEqual(["1"]);
    expect(closedBrowsersOf(shown)).toEqual([]);
    expect(closedBrowsersOf(stashed)).toEqual([]);
    expect(closedBrowsersOf(closed)).toEqual(["1"]);
  });

  it("closes the window when the engine drops it", () => {
    const state = reduce(
      running(),
      WindowAction.BrowserWindowsListed([], ["messages"]),
    );

    expect(state.windows.map(({ id }) => id)).toEqual([APP("kitty")]);
  });
});

describe("the clients that open floating", () => {
  const floatOf = (state: WindowState) => {
    const [float] = workspaceHere(state).floats;
    if (float === undefined) {
      throw new Error("nothing is floating");
    } else {
      return float;
    }
  };

  it("opens one floating in the middle of the screen, at the size it drew", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left")),
      WindowAction.AppAppearedFloating("pin", "pinentry", [400, 300], false),
    );

    expect(activeIdOf(state)).toBe(APP("pin"));
    expect(windowsOf(workspaceHere(state).tiling)).toEqual([APP("kitty")]);
    // The title bar and the window's edges go around the size the client drew.
    const height = 300 + TITLE_BAR - SURFACE_TUCK + EDGE;
    expect(floatOf(state)).toMatchObject({
      bare: false,
      height,
      width: 400 + 2 * EDGE,
      x: 760 - EDGE,
      y: Math.round((1080 - height) / 2),
    });
  });

  it("remembers the window that opened one", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.AppAppearedFloating(
        "pin",
        "pinentry",
        [400, 300],
        false,
        "kitty",
      ),
    );

    expect(state.windows.find(({ id }) => id === APP("pin"))).toMatchObject({
      opener: APP("kitty"),
    });
  });

  it("opens one that draws its own frame with no bar, limits and all", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left")),
      WindowAction.AppAppearedFloating("huddle", "Huddle", [400, 300], true),
      WindowAction.AppMinSize("huddle", [400, 300]),
      WindowAction.AppMaxSize("huddle", [400, 300]),
    );

    expect(floatOf(state)).toMatchObject({
      bare: true,
      height: 300 + 2 * EDGE,
      width: 400 + 2 * EDGE,
      x: 760 - EDGE,
      y: 390 - EDGE,
    });
  });
});

// `chrome.windows.create` with a popup (such as Bitwarden's "Unlock"), opened
// as a browser window owned by the extension.
describe("the windows an extension asks for", () => {
  const POPUP = "chrome-extension://vault/popup/index.html?uilocation=popout";

  /** The one float on the workspace on screen. */
  const floatOf = (state: WindowState) => {
    const [float] = workspaceHere(state).floats;
    if (float === undefined) {
      throw new Error("nothing is floating");
    } else {
      return float;
    }
  };

  it("opens one floating in front, the size it asked for, and works in it", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([
        listed("1", POPUP, { height: 630, popupWindow: 7, width: 380 }),
      ]),
    );

    expect(activeIdOf(state)).toBe(BROWSER("1"));
    expect(state.windows[1]).toMatchObject({ popupWindow: 7 });
    expect(floatOf(state)).toMatchObject({ height: 630, width: 380 });
  });

  // 0 means the extension gave no size on that axis.
  it("opens at a float's own size on an axis it did not ask about", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left")),
      WindowAction.BrowserWindowsListed([
        listed("1", POPUP, { height: 630, popupWindow: 7, width: 0 }),
      ]),
    );

    expect(floatOf(state)).toMatchObject({ height: 630, width: 1280 });
  });

  // An extension's side panel: the engine opens it as a popup window at no
  // size, and the user wants it beside their windows.
  it("tiles one that asked for no size", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([
        listed("1", POPUP, { height: 0, popupWindow: 7, width: 0 }),
      ]),
    );

    expect(activeIdOf(state)).toBe(BROWSER("1"));
    expect(state.windows[1]).toMatchObject({ popupWindow: 7 });
    expect(workspaceHere(state).floats).toEqual([]);
  });
});

// `chrome.windows.create({tabId})` and `chrome.tabs.move(id, {windowId})`: the
// engine lists each browser window with the extension's window it is in.
describe("the tabs an extension moves between windows", () => {
  /** Browser window `id`, in the window an extension made, if `within` one. */
  const tab = (id: string, within?: number) =>
    listed(id, `https://example.com/${id}`, undefined, within);

  /** Each tab group on `workspace`, as the windows in it. */
  const groupsOn = ({ tiling }: Workspace) => {
    const { root } = tiling;
    if (root === undefined) {
      return [];
    }
    return root.kind === NodeKind.Container && !showsOneChild(root.layout)
      ? root.children.map(windowsIn)
      : [windowsIn(root)];
  };

  const three = WindowAction.BrowserWindowsListed([
    tab("1"),
    tab("2"),
    tab("3"),
  ]);

  it("splits a tab moved to a new window out of its group", () => {
    const state = reduce(
      NO_WINDOWS,
      three,
      WindowAction.BrowserWindowsListed([tab("1"), tab("2"), tab("3", 9)]),
    );

    expect(groupsOn(workspaceHere(state))).toEqual([
      [BROWSER("1"), BROWSER("2")],
      [BROWSER("3")],
    ]);
    expect(activeIdOf(state)).toBe(BROWSER("3"));
  });

  it("leaves the focus on another tab", () => {
    const state = reduce(
      NO_WINDOWS,
      three,
      WindowAction.BrowserWindowsListed([tab("1", 9), tab("2"), tab("3")]),
    );

    expect(groupsOn(workspaceHere(state))).toEqual([
      [BROWSER("2"), BROWSER("3")],
      [BROWSER("1")],
    ]);
    expect(activeIdOf(state)).toBe(BROWSER("3"));
  });

  it("gathers the tabs moved to one window in its group, in order", () => {
    const state = reduce(
      NO_WINDOWS,
      three,
      WindowAction.BrowserWindowsListed([tab("1", 9), tab("2"), tab("3")]),
      WindowAction.BrowserWindowsListed([
        tab("1", 9),
        tab("2", 9),
        tab("3", 9),
      ]),
    );

    expect(groupsOn(workspaceHere(state))).toEqual([
      [BROWSER("1"), BROWSER("2"), BROWSER("3")],
    ]);
  });

  it("puts two tabs listed as moved at once in one group", () => {
    const state = reduce(
      NO_WINDOWS,
      three,
      WindowAction.BrowserWindowsListed([tab("1", 9), tab("2", 9), tab("3")]),
    );

    expect(groupsOn(workspaceHere(state))).toEqual([
      [BROWSER("3")],
      [BROWSER("1"), BROWSER("2")],
    ]);
  });

  it("puts a tab moved back in a group of the desk's own", () => {
    const state = reduce(
      NO_WINDOWS,
      three,
      WindowAction.BrowserWindowsListed([tab("1"), tab("2"), tab("3", 9)]),
      three,
    );

    expect(groupsOn(workspaceHere(state))).toEqual([
      [BROWSER("1"), BROWSER("2"), BROWSER("3")],
    ]);
  });

  it("opens a new tab of an extension's window in its group", () => {
    const state = reduce(
      NO_WINDOWS,
      three,
      WindowAction.BrowserWindowsListed([tab("1", 9), tab("2"), tab("3")]),
      WindowAction.BrowserWindowsListed([
        tab("1", 9),
        tab("2"),
        tab("3"),
        tab("4", 9),
      ]),
    );

    expect(groupsOn(workspaceHere(state))).toEqual([
      [BROWSER("2"), BROWSER("3")],
      [BROWSER("1"), BROWSER("4")],
    ]);
  });

  it("follows its window to a workspace out of sight, and keeps this one", () => {
    const state = reduce(
      NO_WINDOWS,
      three,
      WindowAction.BrowserWindowsListed([tab("1"), tab("2"), tab("3", 9)]),
      WindowAction.WindowSentToWorkspace("5"),
      WindowAction.BrowserWindowsListed([tab("1"), tab("2", 9), tab("3", 9)]),
    );

    expect(windowsOn(workspaceHere(state))).toEqual([BROWSER("1")]);
    const away = state.workspaces.find(({ name }) => name === "5");
    expect(away === undefined ? [] : groupsOn(away)).toEqual([
      [BROWSER("3"), BROWSER("2")],
    ]);
  });

  it("splits tabs out on a workspace out of sight while nothing is focused", () => {
    const state = reduce(
      NO_WINDOWS,
      three,
      WindowAction.WorkspaceSelected("2"),
      WindowAction.BrowserWindowsListed([tab("1"), tab("2", 7), tab("3", 7)]),
    );

    const away = state.workspaces.find(({ name }) => name === "1");
    expect(away === undefined ? [] : groupsOn(away)).toEqual([
      [BROWSER("1")],
      [BROWSER("2"), BROWSER("3")],
    ]);
    expect(activeIdOf(state)).toBeUndefined();
  });

  it("leaves a tab in the scratchpad there", () => {
    const state = reduce(
      NO_WINDOWS,
      three,
      WindowAction.WindowSentToScratchpad(),
      WindowAction.BrowserWindowsListed([tab("1"), tab("2"), tab("3", 9)]),
    );

    expect(state.scratchpad).toEqual([BROWSER("3")]);
    expect(windowsOn(workspaceHere(state))).toEqual([
      BROWSER("1"),
      BROWSER("2"),
    ]);
  });
});

// `window.open()` with a size (such as Slack's huddle), which the engine lists
// with that size and no extension popup window.
describe("the windows a page asks for at a size", () => {
  it("opens one floating in front, its page the size it asked for", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([
        listed("1", "https://app.slack.com/huddle", {
          height: 420,
          popupWindow: 0,
          width: 640,
        }),
      ]),
    );

    expect(activeIdOf(state)).toBe(BROWSER("1"));
    expect(workspaceHere(state).floats).toEqual([
      // Around the page: an edge each side and under it, the title bar less
      // its overlap, and the address bar.
      expect.objectContaining({ height: 420 + 30 + 37, width: 640 + 2 }),
    ]);
  });

  it("opens at a float's own size on an axis it did not ask about", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left")),
      WindowAction.BrowserWindowsListed([
        listed("1", "https://app.slack.com/huddle", {
          height: 0,
          popupWindow: 0,
          width: 640,
        }),
      ]),
    );

    expect(workspaceHere(state).floats).toEqual([
      expect.objectContaining({ height: 800, width: 642 }),
    ]);
  });

  it("tiles one that asked for no size", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([
        listed("1", "https://app.slack.com/client"),
      ]),
    );

    expect(workspaceHere(state).floats).toEqual([]);
  });
});

describe("the screens", () => {
  it("is one screen nobody has named until the host describes a desk", () => {
    // A window can open before the handshake, so a screen always exists. No
    // display is named "", so nothing is drawn on it.
    expect(NO_WINDOWS.screens).toEqual([
      {
        box: { height: 0, width: 0, x: 0, y: 0 },
        current: "1",
        name: "",
      },
    ]);
    expect(NO_WINDOWS.focused).toBe("");
  });

  it("gives the first named screen what the unnamed one was showing", () => {
    // A window opened before the desk was described keeps its workspace, which
    // the first real screen then shows.
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
    );

    expect(currentOn(state, "left")).toBe("1");
    expect(state.focused).toBe("left");
    expect(windowsOn(workspaceOn(state, "left"))).toEqual([APP("kitty")]);
  });

  it("numbers the screens a desk starts with in reading order", () => {
    // The host lists the center monitor before the laptop left of it.
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed([
        { box: { height: 1080, width: 1920, x: 1920, y: 0 }, name: "center" },
        { box: { height: 1080, width: 1920, x: 0, y: 0 }, name: "laptop" },
        { box: { height: 1080, width: 1920, x: 3840, y: 0 }, name: "right" },
      ]),
    );

    expect(state.screens.map(({ current, name }) => [name, current])).toEqual([
      ["center", "2"],
      ["laptop", "1"],
      ["right", "3"],
    ]);
    expect(state.focused).toBe("laptop");
  });

  it("leaves out the monitors there is no workspace for", () => {
    const [first, ...others] = WORKSPACES.map((name) => `monitor ${name}`);
    const ten = [first ?? "", ...others];
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide(...ten)),
    );
    // The new one is leftmost, so it comes first in reading order.
    const eleven = reduce(
      state,
      WindowAction.ScreensDescribed(sideBySide("new", ...ten)),
    );
    const unplugged = reduce(
      eleven,
      WindowAction.ScreensDescribed(sideBySide("new", ...others)),
    );

    expect(eleven.screens.map(({ name }) => name)).toEqual(ten);
    expect(reduceWindows(eleven, WindowAction.ScreenHovered("new"))).toBe(
      eleven,
    );
    expect(currentOn(unplugged, "new")).toBe("1");
  });

  it("numbers the monitors plugged in together in reading order", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("laptop")),
      WindowAction.ScreensDescribed([
        { box: { height: 1080, width: 1920, x: 3840, y: 0 }, name: "right" },
        { box: { height: 1080, width: 1920, x: 0, y: 0 }, name: "laptop" },
        { box: { height: 1080, width: 1920, x: 1920, y: 0 }, name: "center" },
      ]),
    );

    expect(currentOn(state, "laptop")).toBe("1");
    expect(currentOn(state, "center")).toBe("2");
    expect(currentOn(state, "right")).toBe("3");
  });

  it("finds the screen a client's window is on, for its dialogs", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
    );

    expect(screenOfApp(state, "kitty")).toBe("left");
    expect(screenOfApp(state, "closed")).toBeUndefined();
  });

  it("finds the screen a window's workspace is on, shown or not, for its picture-in-picture video", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WorkspaceSelected("3"),
    );

    expect(currentOn(state, "left")).toBe("3");
    expect(screenHolding(state, APP("kitty"))).toBe("left");
    expect(screenHolding(state, APP("closed"))).toBeUndefined();
  });

  it("shows a workspace nobody else is on when a monitor is plugged in", () => {
    // Two screens on one workspace would embed each window twice, and the
    // second embedding takes the first's pixels.
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left")),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
    );

    expect(currentOn(state, "left")).toBe("1");
    expect(currentOn(state, "right")).toBe("2");
  });

  it("leaves a screen that was already there showing what it was", () => {
    // Every hotplug re-describes the whole desk, so unaffected monitors must
    // keep their workspaces.
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WorkspaceSelected("5"),
      WindowAction.ScreensDescribed(sideBySide("left", "right", "third")),
    );

    expect(currentOn(state, "left")).toBe("5");
    expect(currentOn(state, "right")).toBe("2");
  });

  it("keeps where each screen is on the desk, as the host last said", () => {
    // `focus left` uses these positions, and moving a monitor in display
    // settings re-describes it.
    const state = reduce(
      desktop(),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.ScreensDescribed(sideBySide("right", "left")),
    );

    expect(state.screens.map(({ box, name }) => [name, box.x])).toEqual([
      ["right", 0],
      ["left", 1920],
    ]);
  });

  it("hands a swapped monitor what the one it replaced was showing", () => {
    // A dock change renames every output. Workspaces carry over instead of
    // every monitor resetting to workspace 1.
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      // Switch to the right monitor, then to a workspace on it.
      WindowAction.WorkspaceSelected("2"),
      WindowAction.WorkspaceSelected("7"),
      WindowAction.ScreensDescribed(sideBySide("left", "docked")),
    );

    expect(currentOn(state, "docked")).toBe("7");
    expect(currentOn(state, "left")).toBe("1");
  });

  it("gives a monitor plugged in again the workspaces it had", () => {
    const docked = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("laptop", "dock")),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("notes", "notes"),
      WindowAction.WorkspaceSelected("5"),
      WindowAction.AppAppeared("mail", "mail"),
    );
    const undocked = reduce(
      docked,
      WindowAction.ScreensDescribed(sideBySide("laptop")),
    );
    expect(undocked.homes).toEqual({
      "1": "laptop",
      "2": "laptop",
      "5": "laptop",
    });

    const back = reduce(
      undocked,
      WindowAction.ScreensDescribed(sideBySide("laptop", "dock")),
    );

    expect(currentOn(back, "laptop")).toBe("1");
    expect(currentOn(back, "dock")).toBe("5");
    expect(back.homes).toEqual({ "1": "laptop", "2": "dock", "5": "dock" });
  });

  it("gives each monitor its own back when all go dark, whichever returns first", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.WorkspaceSelected("7"),
      WindowAction.ScreensDescribed(sideBySide()),
      WindowAction.ScreensDescribed(sideBySide("right")),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
    );

    expect(currentOn(state, "left")).toBe("1");
    expect(currentOn(state, "right")).toBe("7");
  });

  it("leaves a workspace the user is on where it is when its monitor returns", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("laptop", "dock")),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("notes", "notes"),
      WindowAction.ScreensDescribed(sideBySide("laptop")),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.ScreensDescribed(sideBySide("laptop", "dock")),
    );

    expect(currentOn(state, "laptop")).toBe("2");
    expect(currentOn(state, "dock")).toBe("3");
  });

  it("shows an empty workspace on a new monitor, not a hidden one's windows", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("laptop")),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.ScreensDescribed(sideBySide("laptop", "projector")),
    );

    expect(currentOn(state, "projector")).toBe("3");
    expect(state.homes["1"]).toBe("laptop");
  });

  it("moves the keyboard to the first screen when the one it was on goes", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.ScreensDescribed(sideBySide("left")),
    );

    expect(state.focused).toBe("left");
  });

  it("keeps the desktop on one unnamed screen when the last monitor goes", () => {
    // A laptop lid closed with nothing plugged in. Windows stay on their
    // workspaces; the empty name means there is nowhere to draw them.
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left")),
      WindowAction.ScreensDescribed(sideBySide()),
    );

    expect(state.screens).toEqual([
      {
        box: { height: 0, width: 0, x: 0, y: 0 },
        current: "1",
        name: "",
      },
    ]);
    expect(windowsOn(workspaceOn(state, ""))).toEqual([APP("kitty")]);
  });
});

describe("a key pressed on the desk", () => {
  it("is counted", () => {
    // Counted in the desk state because the monitor that receives focus answers
    // it by warping the pointer.
    const pressed = reduce(
      NO_WINDOWS,
      WindowAction.KeyPressed(),
      WindowAction.KeyPressed(),
    ).pressed;

    expect(pressed).toBe(2);
  });
});

describe("the workspaces", () => {
  it("starts on the first one", () => {
    expect(currentHere(NO_WINDOWS)).toBe("1");
  });

  it("switches to the one the key names", () => {
    const state = reduce(desktop("kitty"), WindowAction.WorkspaceSelected("3"));

    expect(currentHere(state)).toBe("3");
    expect(activeIdOf(state)).toBeUndefined();
  });

  it("goes back to the last one when the key names the one on screen", () => {
    // `workspaceAutoBackAndForth = true`.
    const state = reduce(
      desktop("kitty"),
      WindowAction.WorkspaceSelected("3"),
      WindowAction.WorkspaceSelected("3"),
    );

    expect(currentHere(state)).toBe("1");
  });

  it("moves the keyboard to the screen already showing the one named", () => {
    // As in sway, focus moves to the screen showing the workspace instead of
    // moving the workspace. Moving it would leave one monitor empty.
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WorkspaceSelected("2"),
    );

    expect(state.focused).toBe("right");
    expect(currentOn(state, "left")).toBe("1");
    expect(currentOn(state, "right")).toBe("2");
  });

  it("shows a workspace nobody is showing on the screen the keyboard is on", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WorkspaceSelected("9"),
    );

    expect(state.focused).toBe("left");
    expect(currentOn(state, "left")).toBe("9");
    expect(currentOn(state, "right")).toBe("2");
  });

  it("opens a window an agent holds without taking the user's focus", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.AgentStaysWithUser("agent-3", true),
      WindowAction.AppAppeared("browser", "browser", undefined, "agent-3"),
    );

    expect(windowsOn(workspaceHere(state))).toEqual([
      APP("kitty"),
      APP("browser"),
    ]);
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("opens a window an agent holds in a group of its own beside the user's", () => {
    // Not a tab behind the user's, where nobody could watch the agent.
    const state = reduce(
      desktop("kitty"),
      WindowAction.AgentStaysWithUser("agent-3", true),
      WindowAction.AppAppeared("browser", "browser", undefined, "agent-3"),
    );

    expect(workspaceHere(state).tiling.root).toMatchObject({
      children: [
        { children: [{ id: APP("kitty") }], layout: Layout.Tabbed },
        { children: [{ id: APP("browser") }], layout: Layout.Tabbed },
      ],
      layout: Layout.SplitH,
    });
  });

  it("leaves the user's floating window whole when an agent's window opens", () => {
    const before = reduce(
      desktop("kitty"),
      WindowAction.AgentStaysWithUser("agent-3", true),
      WindowAction.ContainerSplit(Axis.Vertical),
      WindowAction.AppAppeared("notes", "notes"),
      WindowAction.ParentFocused(),
      // The tab group floats, so a new window tabs into it.
      WindowAction.FloatToggled(),
    );

    const state = reduce(
      before,
      WindowAction.AppAppeared("browser", "browser", undefined, "agent-3"),
    );

    // It tabs into the float, whose box stays as the user left it.
    const [float] = workspaceHere(state).floats;
    expect(float?.root).toMatchObject({ layout: Layout.Tabbed });
    expect(float?.width).toBe(workspaceHere(before).floats[0]?.width);
    expect(activeIdOf(state)).toBe(APP("notes"));
  });

  it("opens a browser window an agent opened beside the user's, keeping their focus", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.AgentStaysWithUser("agent-3", true),
      WindowAction.BrowserWindowsListed([
        { ...listed("1", "https://example.com/"), agent: "agent-3" },
      ]),
    );

    expect(workspaceHere(state).tiling.root).toMatchObject({
      children: [
        { children: [{ id: APP("kitty") }] },
        { children: [{ id: BROWSER("1") }] },
      ],
      layout: Layout.SplitH,
    });
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("keeps the user's focus when an agent's browser window is listed again", () => {
    const opened = reduce(
      desktop("kitty"),
      WindowAction.AgentStaysWithUser("agent-3", true),
      WindowAction.BrowserWindowsListed([
        { ...listed("1", "https://example.com/"), agent: "agent-3" },
      ]),
    );

    const state = reduce(
      opened,
      WindowAction.BrowserWindowsListed([
        { ...listed("1", "https://example.com/a"), agent: "agent-3" },
      ]),
    );

    expect(workspaceHere(state).tiling).toEqual(workspaceHere(opened).tiling);
  });

  it("opens a floating window an agent holds without taking the user's focus", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.AgentStaysWithUser("agent-3", true),
      WindowAction.AppAppearedFloating(
        "dialog",
        "dialog",
        [400, 300],
        false,
        undefined,
        "agent-3",
      ),
    );

    expect(windowsOn(workspaceHere(state))).toContain(APP("dialog"));
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("focuses a window an agent holds on an empty workspace", () => {
    // The user's keyboard has nowhere else to be.
    const state = reduce(
      desktop(),
      WindowAction.AgentStaysWithUser("agent-3", true),
      WindowAction.AppAppeared("browser", "browser", undefined, "agent-3"),
    );

    expect(activeIdOf(state)).toBe(APP("browser"));
  });

  it("opens a window on the screen the keyboard is on", () => {
    // A new window opens on the focused screen, not always on the first.
    const state = reduce(
      desktop(),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("kitty", "kitty"),
    );

    expect(windowsOn(workspaceOn(state, "right"))).toEqual([APP("kitty")]);
    expect(windowsOn(workspaceOn(state, "left"))).toEqual([]);
  });

  it("sends the window being worked in to another workspace, and stays", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowSentToWorkspace("2"),
    );

    expect(currentHere(state)).toBe("1");
    expect(windowsOn(workspaceHere(state))).toEqual([APP("kitty")]);
    expect(windowsOn(workspaceNamed(state, "2"))).toEqual([APP("editor")]);
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("sends a whole tab group selected by focus parent", () => {
    const state = reduce(
      desktop("mail", "kitty"),
      WindowAction.ContainerSplit(Axis.Vertical),
      WindowAction.AppAppeared("editor", "editor"),
      WindowAction.ParentFocused(),
      WindowAction.WindowSentToWorkspace("2"),
    );

    expect(windowsOn(workspaceHere(state))).toEqual([APP("mail")]);
    expect(workspaceNamed(state, "2").tiling.root).toEqual(
      LayoutNode.Container(
        Layout.Tabbed,
        [
          LayoutNode.Window(APP("kitty"), 2),
          LayoutNode.Window(APP("editor"), 3),
        ],
        1,
      ),
    );
  });

  it("leaves fullscreen behind with the group a fullscreen window went in", () => {
    const state = reduce(
      desktop("mail", "kitty"),
      WindowAction.ContainerSplit(Axis.Vertical),
      WindowAction.AppAppeared("editor", "editor"),
      WindowAction.FullscreenToggled(false),
      WindowAction.ParentFocused(),
      WindowAction.WindowSentToWorkspace("2"),
    );

    expect(workspaceHere(state).fullscreen).toBeUndefined();
  });

  it("tiles it there even while a floating group has the keyboard", () => {
    // Only a newly opened window joins the floating group; a window sent here
    // lands tiled.
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.ContainerSplit(Axis.Vertical),
      WindowAction.AppAppeared("mail", "mail"),
      WindowAction.ParentFocused(),
      WindowAction.FloatToggled(),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("term", "term"),
      WindowAction.WindowSentToWorkspace("1"),
    );

    expect(windowsOf(workspaceNamed(state, "1").tiling)).toEqual([
      APP("kitty"),
      APP("term"),
    ]);
  });

  it("keeps a window that closes on a workspace nobody is looking at", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowSentToWorkspace("2"),
      WindowAction.AppClosed("editor"),
    );

    expect(windowsOn(workspaceNamed(state, "2"))).toEqual([]);
    expect(state.windows.map(({ id }) => id)).toEqual([APP("kitty")]);
  });
});

describe("an agent's own workspace", () => {
  /** Kitty focused on workspace 1, and agent 3 working on workspace 7. */
  const pinned = () =>
    reduce(desktop("kitty"), WindowAction.AgentWorkspaceChosen("agent-3", "7"));

  it("opens the agent's windows there, leaving the user's screen and focus", () => {
    const state = reduce(
      pinned(),
      WindowAction.AppAppeared("browser", "browser", undefined, "agent-3"),
    );

    expect(windowsOn(workspaceNamed(state, "7"))).toEqual([APP("browser")]);
    expect(windowsOn(workspaceHere(state))).toEqual([APP("kitty")]);
    expect(currentHere(state)).toBe("1");
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("focuses the agent's new window on its workspace", () => {
    const state = reduce(
      pinned(),
      WindowAction.AppAppeared("browser", "browser", undefined, "agent-3"),
      WindowAction.AppAppeared("editor", "editor", undefined, "agent-3"),
    );

    expect(focusedNodeOf(workspaceNamed(state, "7").tiling)).toMatchObject({
      id: APP("editor"),
    });
  });

  it("opens the agent's floating windows there", () => {
    const state = reduce(
      pinned(),
      WindowAction.AppAppearedFloating(
        "dialog",
        "dialog",
        [400, 300],
        false,
        undefined,
        "agent-3",
      ),
    );

    expect(windowsOn(workspaceNamed(state, "7"))).toEqual([APP("dialog")]);
    expect(windowsOn(workspaceHere(state))).toEqual([APP("kitty")]);
  });

  it("opens the browser windows the agent opened there", () => {
    const state = reduce(
      pinned(),
      WindowAction.BrowserWindowsListed([
        { ...listed("1", "https://example.com/"), agent: "agent-3" },
      ]),
    );

    expect(windowsOn(workspaceNamed(state, "7"))).toEqual([BROWSER("1")]);
    expect(windowsOn(workspaceHere(state))).toEqual([APP("kitty")]);
  });

  it("opens another agent's windows on a workspace of its own", () => {
    const state = reduce(
      pinned(),
      WindowAction.AppAppeared("browser", "browser", undefined, "agent-4"),
    );

    expect(windowsOn(workspaceNamed(state, "10"))).toEqual([APP("browser")]);
    expect(windowsOn(workspaceHere(state))).toEqual([APP("kitty")]);
  });
});

describe("an agent that chose no workspace", () => {
  it("opens its windows on the last empty one the user isn't on", () => {
    // An agent that forgets to choose one still keeps out of the user's way.
    const state = reduce(
      desktop("kitty"),
      WindowAction.AppAppeared("browser", "browser", undefined, "agent-3"),
    );

    expect(windowsOn(workspaceNamed(state, "10"))).toEqual([APP("browser")]);
    expect(windowsOn(workspaceHere(state))).toEqual([APP("kitty")]);
    expect(currentHere(state)).toBe("1");
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("keeps opening them on that workspace", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.AppAppeared("browser", "browser", undefined, "agent-3"),
      WindowAction.AppAppeared("editor", "editor", undefined, "agent-3"),
    );

    expect(windowsOn(workspaceNamed(state, "10"))).toEqual([
      APP("browser"),
      APP("editor"),
    ]);
  });

  it("opens the browser windows it opened there", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([
        { ...listed("1", "https://example.com/"), agent: "agent-3" },
      ]),
    );

    expect(windowsOn(workspaceNamed(state, "10"))).toEqual([BROWSER("1")]);
    expect(windowsOn(workspaceHere(state))).toEqual([APP("kitty")]);
  });

  it("passes over a workspace with the user's windows on it", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.WorkspaceSelected("10"),
      WindowAction.AppAppeared("notes", "notes"),
      WindowAction.WorkspaceSelected("1"),
      WindowAction.AppAppeared("browser", "browser", undefined, "agent-3"),
    );

    expect(windowsOn(workspaceNamed(state, "10"))).toEqual([APP("notes")]);
    expect(windowsOn(workspaceNamed(state, "9"))).toEqual([APP("browser")]);
  });

  it("passes over another agent's workspace", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.AppAppeared("browser", "browser", undefined, "agent-3"),
      WindowAction.AppAppeared("editor", "editor", undefined, "agent-4"),
    );

    expect(windowsOn(workspaceNamed(state, "10"))).toEqual([APP("browser")]);
    expect(windowsOn(workspaceNamed(state, "9"))).toEqual([APP("editor")]);
  });

  it("opens them beside the user's once it asks to stay with the user", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.AppAppeared("browser", "browser", undefined, "agent-3"),
      WindowAction.AgentStaysWithUser("agent-3", true),
      WindowAction.AppAppeared("editor", "editor", undefined, "agent-3"),
    );

    expect(windowsOn(workspaceHere(state))).toEqual([
      APP("kitty"),
      APP("editor"),
    ]);
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("opens them on its own workspace again once it leaves the user", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.AppAppeared("browser", "browser", undefined, "agent-3"),
      WindowAction.AgentStaysWithUser("agent-3", true),
      WindowAction.AgentStaysWithUser("agent-3", false),
      WindowAction.AppAppeared("editor", "editor", undefined, "agent-3"),
    );

    expect(windowsOn(workspaceNamed(state, "10"))).toEqual([
      APP("browser"),
      APP("editor"),
    ]);
  });

  it("leaves the user once it chooses a workspace", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.AgentStaysWithUser("agent-3", true),
      WindowAction.AgentWorkspaceChosen("agent-3", "7"),
      WindowAction.AppAppeared("browser", "browser", undefined, "agent-3"),
    );

    expect(windowsOn(workspaceNamed(state, "7"))).toEqual([APP("browser")]);
  });
});

describe("titlesByWorkspace", () => {
  it("lists each workspace's window titles, in its windows' order", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("mail", "Inbox"),
    );

    const titles = titlesByWorkspace(state);

    // Each client is titled with its app id here.
    expect(titles["1"]).toEqual(
      windowsOn(workspaceNamed(state, "1")).map((id) => ({
        id,
        isPrivate: false,
        title: id === APP("kitty") ? "kitty" : "editor",
      })),
    );
    expect(titles["1"]).toHaveLength(2);
    expect(titles["2"]).toEqual([
      { id: APP("mail"), isPrivate: false, title: "Inbox" },
    ]);
    expect(titles["3"]).toEqual([]);
  });
});

describe("the workspaces each screen has", () => {
  /**
   * Two monitors: kitty on the left one's workspace 1, and an editor on
   * workspace 2, which the right one showed before switching to 3.
   */
  const twoScreens = (): WindowState =>
    reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("editor", "editor"),
      WindowAction.WorkspaceSelected("3"),
    );

  it("keeps a workspace on the screen it was last shown on", () => {
    // As in sway, a workspace belongs to one output, and only that output's bar
    // lists it.
    const state = twoScreens();

    expect(workspacesOn(state, "left")).toEqual(["1"]);
    expect(workspacesOn(state, "right")).toEqual(["2", "3"]);
  });

  it("shows a hidden workspace on its own screen, and takes the keyboard there", () => {
    const state = reduce(
      twoScreens(),
      WindowAction.WorkspaceSelected("1"),
      WindowAction.WorkspaceSelected("2"),
    );

    expect(state.focused).toBe("right");
    expect(currentOn(state, "left")).toBe("1");
    expect(currentOn(state, "right")).toBe("2");
  });

  it("puts a window sent to an empty workspace on the screen it was sent from", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WindowSentToWorkspace("5"),
    );

    expect(workspacesOn(state, "left")).toEqual(["1", "5"]);
    expect(workspacesOn(state, "right")).toEqual(["2"]);
  });

  it("hands the workspaces of a monitor that goes to the screen the keyboard is on", () => {
    const state = reduce(
      twoScreens(),
      WindowAction.WorkspaceSelected("1"),
      WindowAction.ScreensDescribed(sideBySide("left")),
    );

    expect(workspacesOn(state, "left")).toEqual(["1", "2"]);
  });
});

describe("the scratchpad", () => {
  it("takes the window being worked in off the desktop", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowSentToScratchpad(),
    );

    expect(windowsOn(workspaceHere(state))).toEqual([APP("kitty")]);
    expect(state.scratchpad).toEqual([APP("editor")]);
    expect(state.windows).toHaveLength(2);
  });

  it("shows it again, floating over whatever workspace is on screen", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowSentToScratchpad(),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.ScratchpadShown(),
    );

    expect(state.scratchpad).toEqual([]);
    expect(
      workspaceHere(state).floats.flatMap(({ root }) => windowsIn(root)),
    ).toEqual([APP("editor")]);
    expect(activeIdOf(state)).toBe(APP("editor"));
  });

  // A drop-down: it hangs from the top of the screen, which it slides down
  // from.
  it("shows it as wide and tall as the screen, less a gutter but at the top", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WindowSentToScratchpad(),
      WindowAction.ScratchpadShown(),
    );

    expect(workspaceHere(state).floats).toMatchObject([
      { height: 1080 - 48, width: 1920 - 2 * 48, x: 48, y: 0 },
    ]);
  });

  it("hides the one it is showing rather than fetching another", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowSentToScratchpad(),
      WindowAction.ScratchpadShown(),
      WindowAction.ScratchpadShown(),
    );

    expect(state.scratchpad).toEqual([APP("editor")]);
    expect(workspaceHere(state).floats).toEqual([]);
  });

  // Its window stays out, in front, when another opens under it.
  it("hides the one it is showing once the focus has moved on", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowSentToScratchpad(),
      WindowAction.ScratchpadShown(),
      WindowAction.AppAppeared("files", "files"),
      WindowAction.ScratchpadShown(),
    );

    expect(state.scratchpad).toEqual([APP("editor")]);
    expect(activeIdOf(state)).toBe(APP("files"));
  });

  it("brings the one out on another workspace when none is hidden", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowSentToScratchpad(),
      WindowAction.ScratchpadShown(),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.ScratchpadShown(),
    );

    expect(windowsOn(workspaceNamed(state, "1"))).toEqual([APP("kitty")]);
    expect(windowsOn(workspaceNamed(state, "2"))).toEqual([APP("editor")]);
    expect(activeIdOf(state)).toBe(APP("editor"));
  });

  it("rotates through its windows, oldest first, as sway does", () => {
    const hidden = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowSentToScratchpad(),
      WindowAction.WindowSentToScratchpad(),
    );
    const first = reduce(hidden, WindowAction.ScratchpadShown());
    const second = reduce(
      first,
      WindowAction.ScratchpadShown(),
      WindowAction.ScratchpadShown(),
    );

    expect(activeIdOf(first)).toBe(APP("editor"));
    expect(activeIdOf(second)).toBe(APP("kitty"));
    expect(second.scratchpad).toEqual([APP("editor")]);
  });

  // A click on the backdrop behind it, even after focus has moved on.
  it("hides a window it shows when the window is dismissed", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowSentToScratchpad(),
      WindowAction.ScratchpadShown(),
      WindowAction.WindowSelected(APP("kitty")),
      WindowAction.ScratchpadDismissed(APP("editor")),
    );

    expect(state.scratchpad).toEqual([APP("editor")]);
    expect(windowsOn(workspaceHere(state))).toEqual([APP("kitty")]);
  });

  // A gesture that goes one way: down only brings, up only hides.
  it("brings a window only while none is out", () => {
    const hidden = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowSentToScratchpad(),
      WindowAction.WindowSentToScratchpad(),
    );
    const brought = reduce(hidden, WindowAction.ScratchpadBrought());

    expect(activeIdOf(brought)).toBe(APP("editor"));
    expect(reduceWindows(brought, WindowAction.ScratchpadBrought())).toBe(
      brought,
    );
  });

  it("hides the window it shows, even once focus has moved on", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowSentToScratchpad(),
      WindowAction.ScratchpadBrought(),
      WindowAction.WindowSelected(APP("kitty")),
      WindowAction.ScratchpadHidden(),
    );

    expect(state.scratchpad).toEqual([APP("editor")]);
    expect(workspaceHere(state).floats).toEqual([]);
  });

  // As from a notification click, or opening an app that is already running.
  it("shows a hidden window that asks for the keyboard", () => {
    const hidden = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowSentToScratchpad(),
      WindowAction.WindowSentToScratchpad(),
      WindowAction.WorkspaceSelected("2"),
    );
    const state = reduce(hidden, WindowAction.FocusRequested(APP("kitty")));

    expect(state.scratchpad).toEqual([APP("editor")]);
    expect(currentHere(state)).toBe("2");
    expect(workspaceHere(state).floats).toMatchObject([{ scratchpad: true }]);
    expect(activeIdOf(state)).toBe(APP("kitty"));
    expect(state.pressed).toBe(hidden.pressed + 1);
  });

  it("has nothing to hide while nothing is out", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowSentToScratchpad(),
    );

    expect(reduceWindows(state, WindowAction.ScratchpadHidden())).toBe(state);
  });

  it("has nothing to show on an empty scratchpad", () => {
    const state = desktop("kitty");

    expect(reduceWindows(state, WindowAction.ScratchpadShown())).toBe(state);
  });

  it("takes a window out of the scratchpad when its client goes", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowSentToScratchpad(),
      WindowAction.AppClosed("editor"),
    );

    expect(state.scratchpad).toEqual([]);
    expect(state.windows).toHaveLength(1);
  });
});

describe("focus across screens", () => {
  /** Kitty on the left screen; the editor and a terminal on the right. */
  const twoScreens = () =>
    reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("editor", "editor"),
      WindowAction.AppAppeared("term", "term"),
    );

  it("goes on to the screen that way from the edge of the tiling", () => {
    // sway's order: a window that way, then a screen that way, then wrap.
    const state = reduce(
      twoScreens(),
      WindowAction.FocusStepped(Direction.Left),
      WindowAction.FocusStepped(Direction.Left),
    );

    expect(state.focused).toBe("left");
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("comes in by the window on the near edge", () => {
    const state = reduce(
      twoScreens(),
      WindowAction.LayoutSet(Layout.SplitH),
      WindowAction.ScreenHovered("left"),
      WindowAction.FocusStepped(Direction.Right),
    );

    expect(state.focused).toBe("right");
    expect(activeIdOf(state)).toBe(APP("editor"));
  });

  it("goes on to a screen with nothing on it", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.FocusStepped(Direction.Right),
    );

    expect(state.focused).toBe("right");
    expect(activeIdOf(state)).toBeUndefined();
  });

  it("leaves a screen with nothing on it", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.ScreenHovered("right"),
      WindowAction.FocusStepped(Direction.Left),
    );

    expect(state.focused).toBe("left");
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("wraps round where no screen lies that way", () => {
    const state = reduce(
      twoScreens(),
      WindowAction.FocusStepped(Direction.Right),
    );

    expect(state.focused).toBe("right");
    expect(activeIdOf(state)).toBe(APP("editor"));
  });
});

describe("moves across screens", () => {
  /** Kitty on the left screen; a row of the editor and a terminal on the right. */
  const twoScreens = () =>
    reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("editor", "editor"),
      WindowAction.AppAppeared("term", "term"),
      WindowAction.LayoutSet(Layout.SplitH),
    );

  it("goes on to the screen that way from the edge of the tiling", () => {
    // sway's order: through the tiling, then to the screen that way.
    const state = reduce(
      twoScreens(),
      WindowAction.FocusStepped(Direction.Left),
      WindowAction.WindowStepped(Direction.Left),
    );

    expect(state.focused).toBe("left");
    expect(activeIdOf(state)).toBe(APP("editor"));
    expect(windowsOf(workspaceNamed(state, "1").tiling)).toEqual([
      APP("kitty"),
      APP("editor"),
    ]);
    expect(windowsOf(workspaceNamed(state, "2").tiling)).toEqual([APP("term")]);
  });

  it("comes in on the near edge of a row", () => {
    const state = reduce(
      twoScreens(),
      WindowAction.ScreenHovered("left"),
      WindowAction.WindowStepped(Direction.Right),
    );

    expect(state.focused).toBe("right");
    expect(windowsOf(workspaceNamed(state, "2").tiling)).toEqual([
      APP("kitty"),
      APP("editor"),
      APP("term"),
    ]);
  });

  it("goes on to a screen with nothing on it", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.LayoutSet(Layout.SplitH),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WindowStepped(Direction.Right),
    );

    expect(state.focused).toBe("right");
    // In the workspace's tab group, as a window opened there would be.
    expect(workspaceOn(state, "right").tiling.root).toEqual(
      LayoutNode.Container(Layout.Tabbed, [
        LayoutNode.Window(APP("editor"), 2),
      ]),
    );
  });

  it("leaves the keyboard in the front float when it was the last tiled", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.FloatToggled(),
      WindowAction.ModeSwapped(),
      WindowAction.WindowStepped(Direction.Right),
      WindowAction.FocusStepped(Direction.Left),
    );

    expect(state.focused).toBe("left");
    expect(activeIdOf(state)).toBe(APP("editor"));
  });
});

describe("the keyed commands", () => {
  it("passes the tiling commands to the workspace on screen", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.FocusStepped(Direction.Left),
    );

    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("moves a window through the tiling", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowStepped(Direction.Left),
    );

    expect(windowsOf(workspaceHere(state).tiling)).toEqual([
      APP("editor"),
      APP("kitty"),
    ]);
  });

  it("resizes the window being worked in, and only on the workspace shown", () => {
    // 1 and 2 each hold two windows side by side, and 2 is shown.
    const split = [
      WindowAction.WindowStepped(Direction.Right),
      WindowAction.WindowSelected(APP("kitty")),
    ];
    const before = reduce(
      reduce(desktop("kitty", "editor"), ...split),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("files", "files"),
      WindowAction.AppAppeared("foot", "foot"),
      WindowAction.WindowStepped(Direction.Right),
    );

    const state = reduce(before, WindowAction.WindowGrown(Direction.Left));

    expect(workspaceHere(state).tiling.root).toMatchObject({
      children: [
        { children: [{ id: APP("files") }] },
        { children: [{ id: APP("foot") }] },
      ],
      fractions: [0.5 + RESIZE_STEP, 0.5 - RESIZE_STEP],
    });
    expect(workspaceNamed(state, "1")).toBe(workspaceNamed(before, "1"));
  });

  it("rearranges and splits the container the focus is in", () => {
    const stacked = reduce(
      desktop("kitty", "editor"),
      WindowAction.LayoutSet(Layout.Stacking),
    );
    expect(workspaceHere(stacked).tiling.root).toMatchObject({
      layout: Layout.Stacking,
    });

    const split = reduce(
      desktop("kitty", "editor"),
      WindowAction.ContainerSplit(Axis.Vertical),
    );
    expect(workspaceHere(split).tiling.root).toMatchObject({
      children: [
        { children: [{ id: APP("kitty") }], layout: Layout.Tabbed },
        { children: [{ id: APP("editor") }], layout: Layout.Tabbed },
      ],
      layout: Layout.SplitV,
    });
  });

  it("opens a window as a tab of one moved out of its group", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowStepped(Direction.Right),
      WindowAction.AppAppeared("files", "files"),
    );

    expect(workspaceHere(state).tiling.root).toMatchObject({
      children: [
        { children: [{ id: APP("kitty") }], layout: Layout.Tabbed },
        {
          children: [{ id: APP("editor") }, { id: APP("files") }],
          layout: Layout.Tabbed,
        },
      ],
      layout: Layout.SplitH,
    });
  });

  it("floats the window being worked in, and puts it back", () => {
    const floated = reduce(
      desktop("kitty", "editor"),
      WindowAction.FloatToggled(),
    );
    expect(
      workspaceHere(floated).floats.flatMap(({ root }) => windowsIn(root)),
    ).toEqual([APP("editor")]);

    const tiled = reduce(floated, WindowAction.FloatToggled());
    expect(workspaceHere(tiled).floats).toEqual([]);
  });

  it("fills the screen with the window being worked in", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.FullscreenToggled(false),
    );

    expect(workspaceHere(state).fullscreen).toEqual({
      global: false,
      id: APP("kitty"),
      up: 0,
    });
  });

  it("changes the mode the keys are read in, on every page of the desk", () => {
    const state = reduce(desktop(), WindowAction.ModeSet("resize"));

    expect(state.mode).toBe("resize");
  });
});

describe("what the compositor says about the keyboard", () => {
  it("follows the seat onto the window it names", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.FocusChanged("kitty"),
    );

    expect(state.focusedId).toBe(APP("kitty"));
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("leaves the window being worked in alone when the chrome takes it", () => {
    // Pressing the top bar gives keyboard focus to the page, but the active
    // window is unchanged.
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.FocusChanged(undefined),
    );

    expect(state.focusedId).toBeUndefined();
    expect(activeIdOf(state)).toBe(APP("editor"));
  });

  it("keeps a window opened after the launcher when the old one's grant lands late", () => {
    // Closing the launcher hands the keyboard back to kitty. The editor it
    // launched can open before the compositor answers.
    const state = reduce(
      desktop("kitty"),
      WindowAction.FocusChanged("kitty"),
      WindowAction.FocusChanged(undefined),
      WindowAction.AppAppeared("editor", "editor"),
      WindowAction.FocusChanged("kitty"),
    );

    expect(state.focusedId).toBe(APP("kitty"));
    expect(activeIdOf(state)).toBe(APP("editor"));
  });

  it("keeps a window opened after the launcher when the old one asks for the keyboard it has", () => {
    // A client may ask for focus when the keyboard enters it, so the launcher
    // handing the keyboard back makes kitty ask. The compositor forwards it,
    // since kitty has the keyboard, and the editor can open first.
    const state = reduce(
      desktop("kitty"),
      WindowAction.FocusChanged("kitty"),
      WindowAction.AppAppeared("editor", "editor"),
      WindowAction.FocusRequested(APP("kitty")),
    );

    expect(activeIdOf(state)).toBe(APP("editor"));
  });

  it("follows the window the first report names onto its workspace", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.FocusChanged("kitty"),
    );

    expect(currentHere(state)).toBe("1");
  });

  it("stays on a workspace switched to when the first report named the chrome", () => {
    // A fresh session's first word gives the chrome the keyboard. Meta+2 can
    // land before the grant of the shell's own ask for kitty.
    const state = reduce(
      desktop("kitty"),
      WindowAction.FocusChanged(undefined),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.FocusChanged("kitty"),
    );

    expect(state.focusedId).toBe(APP("kitty"));
    expect(currentHere(state)).toBe("2");
  });

  it("waits for the compositor's word when a read at mount finds the chrome", () => {
    // Before its first word, the compositor seems to give the chrome the
    // keyboard.
    const state = reduce(
      desktop("kitty"),
      WindowAction.FocusChanged(undefined, false),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.FocusChanged("kitty"),
    );

    expect(currentHere(state)).toBe("1");
  });

  it("ends the replay when a read at mount names a window", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.FocusChanged("kitty", false),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.FocusChanged("editor"),
    );

    expect(currentHere(state)).toBe("2");
  });

  it("says nothing twice", () => {
    // The host reports focus to a newly connected chrome, which usually matches
    // the existing state.
    const state = reduce(desktop("kitty"), WindowAction.FocusChanged("kitty"));

    expect(reduceWindows(state, WindowAction.FocusChanged("kitty"))).toBe(
      state,
    );
  });
});

describe("the pointer", () => {
  it("makes the window under it the one being worked in", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.LayoutSet(Layout.SplitH),
      WindowAction.WindowHovered(APP("kitty")),
    );

    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("raises a floating window it crosses into", () => {
    // Applies to every window kind, including browser windows with no client.
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.FloatToggled(),
      WindowAction.WindowHovered(APP("kitty")),
      WindowAction.FloatToggled(),
      WindowAction.WindowHovered(APP("editor")),
    );

    expect(
      workspaceHere(state).floats.flatMap(({ root }) => windowsIn(root)),
    ).toEqual([APP("kitty"), APP("editor")]);
  });

  // Crossing a tab row enters the container, so focus goes to its shown tab.
  // Only a click changes the shown tab.
  it("goes to the open tab of a container whose hidden tab it crosses", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.LayoutSet(Layout.SplitH),
      WindowAction.ContainerSplit(Axis.Vertical),
      WindowAction.AppAppeared("mail", "mail"),
      WindowAction.FocusStepped(Direction.Left),
      WindowAction.FocusStepped(Direction.Left),
      WindowAction.WindowHovered(APP("mail")),
    );

    expect(activeIdOf(state)).toBe(APP("editor"));
  });

  it("goes to the open tab of a floating group whose hidden tab it crosses", () => {
    const state = reduce(
      desktop("mail", "kitty"),
      WindowAction.ContainerSplit(Axis.Vertical),
      WindowAction.AppAppeared("editor", "editor"),
      WindowAction.LayoutSet(Layout.Tabbed),
      WindowAction.ParentFocused(),
      WindowAction.FloatToggled(),
      WindowAction.ModeSwapped(),
      WindowAction.WindowHovered(APP("kitty")),
    );

    expect(activeIdOf(state)).toBe(APP("editor"));
  });

  describe("when a dialog closes", () => {
    const dialog = WindowAction.AppAppearedFloating(
      "dialog",
      "Open",
      [600, 400],
      false,
      "editor",
    );
    // kitty floats, and editor, tiled, has the keyboard.
    const besideFloat = reduce(
      desktop("editor", "kitty"),
      WindowAction.FloatToggled(),
      WindowAction.ModeSwapped(),
    );

    it("goes back to the window it was for, not to another float", () => {
      const state = reduce(
        besideFloat,
        dialog,
        WindowAction.AppClosed("dialog"),
      );

      expect(activeIdOf(state)).toBe(APP("editor"));
    });

    it("stays on the user's tab when the window it was for is in a hidden one", () => {
      const state = reduce(
        desktop("editor", "kitty"),
        dialog,
        WindowAction.AppClosed("dialog"),
      );

      expect(activeIdOf(state)).toBe(APP("kitty"));
    });

    it("stays in a fullscreen window over the one it was for", () => {
      const state = reduce(
        desktop("editor"),
        WindowAction.AppAppeared("kitty", "kitty"),
        WindowAction.ContainerSplit(Axis.Horizontal),
        WindowAction.FullscreenToggled(false),
        dialog,
        WindowAction.AppClosed("dialog"),
      );

      expect(activeIdOf(state)).toBe(APP("kitty"));
    });

    it("stays where the user has gone since", () => {
      const state = reduce(
        besideFloat,
        dialog,
        WindowAction.WindowSelected(APP("kitty")),
        WindowAction.AppClosed("dialog"),
      );

      expect(activeIdOf(state)).toBe(APP("kitty"));
    });
  });

  it("goes back to the fullscreen window when the scratchpad over it hides, not to a float behind it", () => {
    const state = reduce(
      desktop("editor", "kitty", "music"),
      WindowAction.WindowSentToScratchpad(),
      WindowAction.WindowSelected(APP("kitty")),
      WindowAction.FloatToggled(),
      WindowAction.ModeSwapped(),
      WindowAction.FullscreenToggled(false),
      WindowAction.ScratchpadShown(),
      WindowAction.ScratchpadShown(),
    );

    expect(state.scratchpad).toStrictEqual([APP("music")]);
    expect(activeIdOf(state)).toBe(APP("editor"));
  });

  it("goes to the front float when a fullscreen float closes", () => {
    const state = reduce(
      desktop("editor", "kitty", "music"),
      WindowAction.FloatToggled(),
      WindowAction.WindowSelected(APP("kitty")),
      WindowAction.FloatToggled(),
      WindowAction.FullscreenToggled(false),
      WindowAction.AppClosed("kitty"),
    );

    expect(activeIdOf(state)).toBe(APP("music"));
  });

  describe("switching between tiles and floats under a fullscreen window", () => {
    // kitty floats behind editor, which fills the screen.
    const filled = reduce(
      desktop("editor", "kitty"),
      WindowAction.FloatToggled(),
      WindowAction.ModeSwapped(),
      WindowAction.FullscreenToggled(false),
    );

    it("stays in it, not going to a float behind it", () => {
      expect(activeIdOf(reduce(filled, WindowAction.ModeSwapped()))).toBe(
        APP("editor"),
      );
    });

    it("goes between it and a dialog over it", () => {
      const back = reduce(
        filled,
        WindowAction.AppAppearedFloating(
          "dialog",
          "Open",
          [600, 400],
          false,
          "editor",
        ),
        WindowAction.ModeSwapped(),
      );

      expect(activeIdOf(back)).toBe(APP("editor"));
      expect(activeIdOf(reduce(back, WindowAction.ModeSwapped()))).toBe(
        APP("dialog"),
      );
    });

    it("goes back to a fullscreen float from a dialog over it", () => {
      const state = reduce(
        desktop("editor", "kitty"),
        WindowAction.FloatToggled(),
        WindowAction.FullscreenToggled(false),
        WindowAction.AppAppearedFloating(
          "dialog",
          "Open",
          [600, 400],
          false,
          "kitty",
        ),
        WindowAction.ModeSwapped(),
      );

      expect(activeIdOf(state)).toBe(APP("kitty"));
    });
  });

  describe("with a window filling the screen", () => {
    const filled = reduce(
      desktop("kitty", "editor"),
      WindowAction.FullscreenToggled(false),
    );

    it.each([
      ["the launcher", WindowAction.LauncherWindowPicked(APP("kitty"))],
      ["the overview", WindowAction.OverviewWindowPicked(APP("kitty"))],
      ["its own request", WindowAction.FocusRequested(APP("kitty"))],
    ])("uncovers a window reached from %s", (_, reach) => {
      const state = reduceWindows(filled, reach);

      expect(activeIdOf(state)).toBe(APP("kitty"));
      expect(workspaceHere(state).fullscreen).toBeUndefined();
    });

    it("keeps it filled going to its own dialog", () => {
      const state = reduce(
        filled,
        WindowAction.AppAppearedFloating(
          "dialog",
          "Open",
          [600, 400],
          false,
          "editor",
        ),
        WindowAction.WindowSelected(APP("editor")),
        WindowAction.LauncherWindowPicked(APP("dialog")),
      );

      expect(activeIdOf(state)).toBe(APP("dialog"));
      expect(workspaceHere(state).fullscreen).toBeDefined();
    });

    it("keeps a group filled going to a window in it", () => {
      const state = reduce(
        desktop("kitty", "editor"),
        WindowAction.ParentFocused(),
        WindowAction.FullscreenToggled(false),
        WindowAction.LauncherWindowPicked(APP("kitty")),
      );

      expect(workspaceHere(state).fullscreen).toBeDefined();
    });
  });

  it("goes to a fullscreen window a tab opened since would hide", () => {
    // A fullscreen window is visible regardless of the tree.
    const state = reduce(
      desktop("kitty"),
      WindowAction.FullscreenToggled(false),
      WindowAction.AppAppeared("editor", "editor"),
      WindowAction.WindowHovered(APP("kitty")),
    );

    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("reports a window on another workspace as nothing at all", () => {
    // The page cannot report this, since an off-screen window has no box, and
    // it would focus something invisible.
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowSentToWorkspace("2"),
    );

    expect(
      reduceWindows(state, WindowAction.WindowHovered(APP("editor"))),
    ).toBe(state);
  });

  it("answers a press in the window it is already in with the same state", () => {
    // `AppWindow` reports every press, most of which change nothing. Returning
    // a new object would re-render the desktop on every click.
    const state = desktop("kitty", "editor");

    expect(
      reduceWindows(state, WindowAction.WindowSelected(APP("editor"))),
    ).toBe(state);
  });

  it("ends a selection around the window pressed in", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.ParentFocused(),
      WindowAction.WindowSelected(APP("editor")),
    );

    expect(focusedNodeOf(workspaceHere(state).tiling)).toMatchObject({
      id: APP("editor"),
      kind: NodeKind.Window,
    });
  });

  it("goes to the workspace of a window that asks to be reached", () => {
    // `xdg-activation`, which this shell grants. The window already has its
    // workspace's focus, so granting means switching to that workspace.
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowSentToWorkspace("2"),
    );

    expect(
      currentHere(
        reduceWindows(state, WindowAction.FocusRequested(APP("editor"))),
      ),
    ).toBe("2");
  });

  it("moves the keyboard to the screen the window it crossed is on", () => {
    // Focus follows the pointer across monitors. Each screen is its own page,
    // so the page that saw the pointer reports it.
    const state = reduce(
      desktop(),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.AppAppeared("kitty", "kitty"),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("editor", "editor"),
      WindowAction.WindowHovered(APP("kitty")),
    );

    expect(state.focused).toBe("left");
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  describe("coming back to a selected group from another screen", () => {
    /** Kitty and the editor tabbed and selected on the left, mail on the right. */
    const selected = () =>
      reduce(
        desktop(),
        WindowAction.ScreensDescribed(sideBySide("left", "right")),
        WindowAction.AppAppeared("kitty", "kitty"),
        WindowAction.AppAppeared("editor", "editor"),
        WindowAction.WorkspaceSelected("2"),
        WindowAction.AppAppeared("mail", "mail"),
        WindowAction.WindowHovered(APP("editor")),
        WindowAction.ParentFocused(),
      );

    it("ends the selection after crossing a window there", () => {
      // As crossing another group on the same screen does.
      const state = reduce(
        selected(),
        WindowAction.WindowHovered(APP("mail")),
        WindowAction.WindowHovered(APP("editor")),
      );

      expect(focusedNodeOf(workspaceOn(state, "left").tiling)).toMatchObject({
        id: APP("editor"),
        kind: NodeKind.Window,
      });
    });

    it("ends the selection after crossing an empty spot there", () => {
      const state = reduce(
        selected(),
        WindowAction.ScreenHovered("right"),
        WindowAction.WindowHovered(APP("editor")),
      );

      expect(focusedNodeOf(workspaceOn(state, "left").tiling)).toMatchObject({
        id: APP("editor"),
        kind: NodeKind.Window,
      });
    });

    it("keeps the selection while the pointer stays on its screen", () => {
      const state = reduce(
        selected(),
        WindowAction.WindowHovered(APP("editor")),
      );

      expect(focusedNodeOf(workspaceOn(state, "left").tiling).kind).toBe(
        NodeKind.Container,
      );
    });
  });

  it("moves the keyboard to a screen it crossed onto with no window under it", () => {
    // As in sway, focus follows the pointer onto an empty output, where the
    // next window should open.
    const state = reduce(
      desktop(),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.AppAppeared("kitty", "kitty"),
      WindowAction.ScreenHovered("right"),
    );

    expect(state.focused).toBe("right");
    expect(activeIdOf(state)).toBeUndefined();
  });

  it("answers a pointer on the screen the keyboard is on with the same state", () => {
    // Reported on every pointer move, so a no-op must return the same state.
    const state = reduce(
      desktop(),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
    );

    expect(reduceWindows(state, WindowAction.ScreenHovered("left"))).toBe(
      state,
    );
  });

  it("leaves the keyboard where it is for a screen the desk has not taken up", () => {
    // A new monitor's page can see the pointer before the reducer learns the
    // screen exists.
    const state = reduce(
      desktop(),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
    );

    expect(reduceWindows(state, WindowAction.ScreenHovered("docked"))).toBe(
      state,
    );
  });

  it("raises and holds the window a drag takes hold of", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.FloatToggled(),
      WindowAction.WindowGrabbed(APP("editor")),
    );

    expect(state.draggingId).toBe(APP("editor"));
    expect(
      reduceWindows(state, WindowAction.WindowDropped()).draggingId,
    ).toBeUndefined();
  });

  it("tabs a tiled window after the one it is dropped in the middle of", () => {
    const state = reduce(
      desktop("kitty", "editor", "browser"),
      WindowAction.WindowDroppedOn(
        APP("kitty"),
        { id: APP("browser"), up: 0 },
        undefined,
      ),
    );

    expect(windowsOf(workspaceHere(state).tiling)).toEqual([
      APP("editor"),
      APP("browser"),
      APP("kitty"),
    ]);
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  // Two windows share a 1060px screen minus three 20px gaps, one between them
  // and one at each edge, so 100px is a tenth of their share.
  const WIDE = { height: 800, width: 1060, x: 0, y: 0 };

  it("drags a tiled window's edge by a share of the screen it is on", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.LayoutSet(Layout.SplitH),
      WindowAction.WindowStretched(
        APP("kitty"),
        Direction.Right,
        { by: 100, from: 0 },
        WIDE,
      ),
    );

    expect(workspaceHere(state).tiling.root).toMatchObject({
      fractions: [0.6, 0.4],
    });
  });

  it("holds an edge dragged past its limit until the pointer is back", () => {
    const drag = (by: number, from: number) =>
      WindowAction.WindowStretched(
        APP("kitty"),
        Direction.Right,
        { by, from },
        WIDE,
      );
    const held = reduce(
      desktop("kitty", "editor"),
      WindowAction.LayoutSet(Layout.SplitH),
      drag(900, 0),
      drag(-440, 900),
    );
    // Kitty's share. The limit is 450px from the press.
    const share = (state: WindowState) => {
      const { root } = workspaceHere(state).tiling;
      return root?.kind === NodeKind.Container ? root.fractions[0] : undefined;
    };

    expect(share(held)).toBeCloseTo(0.95);
    expect(share(reduce(held, drag(-160, 460)))).toBeCloseTo(0.8);
    // The next drag owes nothing to this one.
    expect(share(reduce(held, drag(-100, 0)))).toBeCloseTo(0.85);
  });

  it("puts a dragged window where it was dropped", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.FloatToggled(),
      WindowAction.WindowMoved(APP("kitty"), 300, 200),
      WindowAction.WindowResized(APP("kitty"), {
        height: 600,
        width: 800,
        x: 250,
        y: 150,
      }),
    );

    // A resize from the top-left corner moves the window as well.
    expect(workspaceHere(state).floats[0]).toMatchObject({
      height: 600,
      width: 800,
      x: 250,
      y: 150,
    });
  });
});

describe("a client that draws another size than its box", () => {
  const SMALL = { height: 700, width: 900, x: 100, y: 0 };
  const floatedAt = (x: number, y: number) =>
    reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed([{ box: SMALL, name: "small" }]),
      WindowAction.FloatToggled(),
      WindowAction.WindowResized(APP("kitty"), {
        height: 300,
        width: 400,
        x,
        y,
      }),
    );
  const grown = (state: WindowState, width: number, height: number) =>
    reduceWindows(
      state,
      WindowAction.GrownToFit(APP("kitty"), { height, width }),
    );

  it("has its float grow by the difference", () => {
    expect(
      workspaceHere(grown(floatedAt(50, 40), 100, -20)).floats[0],
    ).toMatchObject({ height: 280, width: 500, x: 50, y: 40 });
  });

  it("stays whole on its screen", () => {
    expect(
      workspaceHere(grown(floatedAt(480, 380), 100, 100)).floats[0],
    ).toMatchObject({ height: 400, width: 500, x: 400, y: 300 });
    expect(
      workspaceHere(grown(floatedAt(50, 40), 5000, 5000)).floats[0],
    ).toMatchObject({ height: 700, width: 900, x: 0, y: 0 });
  });

  // The user left it there: a client that draws another size moves nothing.
  it.each([-50, 50])("stays partly off its screen as it grows by %d", (by) => {
    expect(
      workspaceHere(grown(floatedAt(800, 600), by, by)).floats[0],
    ).toMatchObject({ height: 300 + by, width: 400 + by, x: 800, y: 600 });
  });

  it("leaves a tile alone", () => {
    const tiled = desktop("kitty");

    expect(grown(tiled, 100, 100)).toBe(tiled);
  });
});

// The drag follows the pointer on `window`, so it goes on after the window
// changes layers under it.
describe("a drag of a window that changed layers since the press", () => {
  const BOX = { height: 600, width: 800, x: 250, y: 150 };

  it("neither moves nor resizes a float tiled meanwhile", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.FloatToggled(),
      WindowAction.WindowGrabbed(APP("editor")),
      WindowAction.FloatToggled(),
    );

    expect(
      reduceWindows(state, WindowAction.WindowMoved(APP("editor"), 300, 200)),
    ).toBe(state);
    expect(
      reduceWindows(state, WindowAction.WindowResized(APP("editor"), BOX)),
    ).toBe(state);
  });

  it("stretches no tile floated meanwhile", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.FloatToggled(),
    );

    expect(
      reduceWindows(
        state,
        WindowAction.WindowStretched(
          APP("editor"),
          Direction.Left,
          { by: 100, from: 0 },
          BOX,
        ),
      ),
    ).toBe(state);
  });
});

// The aim is from the last pointer move, so a group can collapse under a
// pointer held still.
describe("a drop naming a group that collapsed since", () => {
  /**
   * Tabs of a group of `a` and `b`, once beside `c`, on the left screen, and
   * a terminal on the right.
   */
  const collapsed = () => {
    const grouped = reduce(
      desktop("a"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.LayoutSet(Layout.Tabbed),
      WindowAction.AppAppeared("c", "c"),
      WindowAction.WindowSelected(APP("a")),
      WindowAction.TabSubgrouped(),
      WindowAction.AppAppeared("b", "b"),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("term", "term"),
    );
    expect(workspaceNamed(grouped, "1").tiling.root).toMatchObject({
      children: [{ children: [{ id: APP("a") }, { id: APP("b") }] }, {}],
    });
    return reduce(grouped, WindowAction.AppClosed("c"));
  };
  const GONE = { id: APP("a"), up: 2 };

  it("drops nothing on it", () => {
    const state = collapsed();

    expect(
      reduceWindows(
        state,
        WindowAction.WindowDroppedOn(APP("term"), GONE, undefined),
      ),
    ).toBe(state);
  });

  it("drops it nowhere", () => {
    const state = collapsed();

    expect(
      reduceWindows(
        state,
        WindowAction.GroupDroppedOn(
          GONE,
          { id: APP("term"), up: 0 },
          undefined,
        ),
      ),
    ).toBe(state);
    expect(
      reduceWindows(state, WindowAction.GroupDroppedOnScreen(GONE, "right")),
    ).toBe(state);
  });
});

describe("a tiled window dragged across screens", () => {
  /** Kitty and the editor on the left screen; a terminal on the right. */
  const twoScreens = () =>
    reduce(
      desktop("kitty", "editor"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("term", "term"),
      WindowAction.ScreenHovered("left"),
    );

  it("goes beside the window it is dropped on, and takes the keyboard there", () => {
    const state = reduce(
      twoScreens(),
      WindowAction.WindowDroppedOn(
        APP("kitty"),
        { id: APP("term"), up: 0 },
        Direction.Left,
      ),
    );

    expect(state.focused).toBe("right");
    expect(activeIdOf(state)).toBe(APP("kitty"));
    expect(windowsOf(workspaceOn(state, "left").tiling)).toEqual([
      APP("editor"),
    ]);
    expect(windowsOf(workspaceOn(state, "right").tiling)).toEqual([
      APP("kitty"),
      APP("term"),
    ]);
  });

  it("splits a nested group it is dropped apart from", () => {
    const state = reduce(
      desktop("a", "b"),
      WindowAction.TabSubgrouped(),
      WindowAction.AppAppeared("c", "c"),
      WindowAction.WindowDroppedOn(
        APP("c"),
        { id: APP("b"), up: 1 },
        Direction.Right,
        Beside.Apart,
      ),
    );

    expect(workspaceHere(state).tiling.root).toMatchObject({
      children: [
        { id: APP("a") },
        {
          children: [
            { children: [{ id: APP("b") }] },
            { children: [{ id: APP("c") }] },
          ],
          layout: Layout.SplitH,
        },
      ],
      layout: Layout.Tabbed,
    });
  });

  it("joins the tab group of the window it is dropped in the middle of", () => {
    const state = reduce(
      twoScreens(),
      WindowAction.WindowDroppedOn(
        APP("kitty"),
        { id: APP("term"), up: 0 },
        undefined,
      ),
    );

    expect(windowsOf(workspaceOn(state, "left").tiling)).toEqual([
      APP("editor"),
    ]);
    expect(workspaceOn(state, "right").tiling.root).toMatchObject({
      children: [{ id: APP("term") }, { id: APP("kitty") }],
      layout: Layout.Tabbed,
    });
  });

  // The aim is from the last pointer move, so its screen can go under it.
  it("drops nothing on a screen unplugged during the drag", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.ScreensDescribed(sideBySide("left")),
    );

    expect(
      reduceWindows(
        state,
        WindowAction.WindowDroppedOnScreen(APP("kitty"), "right"),
      ),
    ).toBe(state);
  });

  it("fills a screen with nothing tiled on it", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WindowDroppedOnScreen(APP("kitty"), "right"),
    );

    expect(state.focused).toBe("right");
    expect(windowsOf(workspaceOn(state, "left").tiling)).toEqual([
      APP("editor"),
    ]);
    expect(windowsOf(workspaceOn(state, "right").tiling)).toEqual([
      APP("kitty"),
    ]);
  });
});

describe("focus around a fullscreen window", () => {
  it("never goes to a window behind it", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.ScreensDescribed(sideBySide("left")),
      WindowAction.LayoutSet(Layout.SplitH),
      WindowAction.FullscreenToggled(false),
      WindowAction.FocusStepped(Direction.Left),
    );

    expect(activeIdOf(state)).toBe(APP("editor"));
  });

  it("walks a fullscreen group's tabs before the next screen", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.GroupFullscreened({ id: APP("editor"), up: 1 }),
      WindowAction.FocusStepped(Direction.Left),
    );
    expect(activeIdOf(state)).toBe(APP("kitty"));

    const back = reduce(state, WindowAction.FocusStepped(Direction.Right));
    expect(back.focused).toBe("left");
    expect(activeIdOf(back)).toBe(APP("editor"));

    expect(
      reduce(back, WindowAction.FocusStepped(Direction.Right)).focused,
    ).toBe("right");
  });
});

describe("a fullscreen window sent to another workspace", () => {
  /** What fills workspace `name`. */
  const filling = (state: WindowState, name: string) =>
    workspaceNamed(state, name).fullscreen;

  const video = {
    bare: true,
    byPage: true,
    global: false,
    id: APP("video"),
    up: 0,
  } as const;

  it("stays fullscreen there and back", () => {
    const sent = reduce(
      desktop("chat", "video"),
      WindowAction.PageFullscreened(APP("video"), true),
      WindowAction.WindowSentToWorkspace("2"),
    );
    expect(filling(sent, "1")).toBeUndefined();
    expect(filling(sent, "2")).toEqual(video);

    const back = reduce(
      sent,
      WindowAction.WorkspaceSelected("2"),
      WindowAction.WindowSentToWorkspace("1"),
    );
    expect(filling(back, "1")).toEqual(video);
    expect(filling(back, "2")).toBeUndefined();
  });

  it("takes the screen from the window filling it there", () => {
    const state = reduce(
      desktop("video"),
      WindowAction.PageFullscreened(APP("video"), true),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("film", "film"),
      WindowAction.PageFullscreened(APP("film"), true),
      WindowAction.WindowMovedToWorkspace(APP("video"), "2"),
    );

    expect(filling(state, "2")).toEqual(video);
  });

  it("leaves the group it was fullscreen in behind", () => {
    const state = reduce(
      desktop("chat", "video"),
      WindowAction.GroupFullscreened({ id: APP("video"), up: 1 }),
      WindowAction.PageFullscreened(APP("video"), true),
      WindowAction.WindowMovedToWorkspace(APP("video"), "2"),
    );

    expect(filling(state, "1")?.id).toBe(APP("chat"));
    expect(filling(state, "2")).toEqual(video);
  });

  it("stays fullscreen as a whole group", () => {
    const state = reduce(
      desktop("mail", "kitty"),
      WindowAction.ContainerSplit(Axis.Vertical),
      WindowAction.AppAppeared("editor", "editor"),
      WindowAction.ParentFocused(),
      WindowAction.FullscreenToggled(false),
      WindowAction.WindowSentToWorkspace("2"),
    );
    const root = fullscreenOn(workspaceNamed(state, "2"))?.tiling.root;

    expect(root === undefined ? [] : windowsIn(root)).toEqual([
      APP("kitty"),
      APP("editor"),
    ]);
  });

  it("does not fill the screen when only its group did", () => {
    const state = reduce(
      desktop("chat", "video"),
      WindowAction.GroupFullscreened({ id: APP("video"), up: 1 }),
      WindowAction.WindowMovedToWorkspace(APP("video"), "2"),
    );

    expect(filling(state, "2")).toBeUndefined();
  });
});

describe("a video in a fullscreen group", () => {
  /** The windows full screen on workspace 1. */
  const fullscreenIn = (state: WindowState): readonly string[] => {
    const root = fullscreenOn(workspaceNamed(state, "1"))?.tiling.root;
    return root === undefined ? [] : windowsIn(root);
  };

  it("goes back to all of the group after a split inside it", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.GroupFullscreened({ id: APP("editor"), up: 1 }),
      WindowAction.PageFullscreened(APP("editor"), true),
      WindowAction.ContainerSplit(Axis.Horizontal),
      WindowAction.PageFullscreened(APP("editor"), false),
    );

    expect(fullscreenIn(state)).toEqual([APP("kitty"), APP("editor")]);
  });

  it("goes back to no window outside the group after a close in it", () => {
    const state = reduce(
      desktop("chat", "kitty"),
      WindowAction.ContainerSplit(Axis.Horizontal),
      WindowAction.AppAppeared("editor", "editor"),
      WindowAction.ContainerSplit(Axis.Vertical),
      WindowAction.GroupFullscreened({ id: APP("editor"), up: 2 }),
      WindowAction.PageFullscreened(APP("editor"), true),
    );
    const after = reduce(
      state,
      WindowAction.AppClosed("kitty"),
      WindowAction.PageFullscreened(APP("editor"), false),
    );

    expect(fullscreenIn(after)).toEqual([APP("editor")]);
  });
});

describe("a float whose screen changed", () => {
  const LAPTOP = {
    box: { height: 1200, width: 1920, x: 0, y: 0 },
    name: "laptop",
  };
  const MONITOR = {
    box: { height: 2160, width: 3840, x: 1920, y: 0 },
    name: "monitor",
  };
  const FLOATED = WindowAction.WindowMoved(APP("kitty"), 1920 + 2400, 1300);
  const floating = (...screens: readonly (typeof LAPTOP)[]) =>
    reduce(
      desktop(),
      WindowAction.ScreensDescribed(screens),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppearedFloating("kitty", "kitty", [400, 300], false),
      FLOATED,
    );
  const cornerOf = (state: WindowState) => {
    const [float] = workspaceNamed(state, "2").floats;
    return [float?.x, float?.y];
  };

  it("is on the screen its workspace shows on after an unplug", () => {
    const state = reduce(
      floating(LAPTOP, MONITOR),
      WindowAction.ScreensDescribed([LAPTOP]),
      WindowAction.WorkspaceSelected("2"),
    );

    expect(currentOn(state, "laptop")).toBe("2");
    expect(cornerOf(state)).toEqual([1518, expect.any(Number)]);
    expect(cornerOf(state)[1]).toBeLessThan(1200);
  });

  it("is on its screen after it shrinks", () => {
    const state = reduce(
      floating(LAPTOP, MONITOR),
      WindowAction.ScreensDescribed([
        LAPTOP,
        { ...MONITOR, box: { ...MONITOR.box, height: 1080, width: 1920 } },
      ]),
    );

    expect(cornerOf(state)[0]).toBe(1518);
  });

  it("stays put when it is still on it", () => {
    const state = reduce(
      floating(LAPTOP, MONITOR),
      WindowAction.ScreensDescribed([
        LAPTOP,
        { ...MONITOR, box: { ...MONITOR.box, width: 2560 } },
      ]),
    );

    expect(cornerOf(state)).toEqual([2400, 1300]);
  });
});

describe("a float asking to be fullscreen on another screen", () => {
  it("is still a float there after", () => {
    const state = reduce(
      desktop(),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.AppAppearedFloating("player", "mpv", [400, 300], false),
      WindowAction.PageFullscreened(APP("player"), true, "right"),
      WindowAction.PageFullscreened(APP("player"), false),
    );

    expect(state.focused).toBe("right");
    expect(
      workspaceOn(state, "right").floats.map(({ root }) => windowsIn(root)),
    ).toEqual([[APP("player")]]);
  });
});

describe("back and forth over a workspace another screen shows", () => {
  it("goes back to the one the keyboard was on", () => {
    const state = reduce(
      desktop(),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WorkspaceSelected("3"),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.WorkspaceSelected("2"),
    );

    expect(state.focused).toBe("left");
    expect(currentOn(state, "left")).toBe("3");
  });

  it.each([
    ["the pointer", WindowAction.ScreenHovered("left")],
    ["`focus left`", WindowAction.FocusStepped(Direction.Left)],
  ])("goes to the one %s left", (_, back) => {
    const state = reduce(
      desktop(),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WorkspaceSelected("3"),
      WindowAction.WorkspaceSelected("1"),
      WindowAction.WorkspaceSelected("2"),
      back,
      WindowAction.WorkspaceSelected("1"),
    );

    expect(state.focused).toBe("right");
    expect(currentHere(state)).toBe("2");
  });

  it("goes to one that was hidden there, once the pointer left it", () => {
    const state = reduce(
      desktop(),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.WorkspaceSelected("5"),
      WindowAction.AppAppeared("term", "term"),
      WindowAction.WorkspaceSelected("6"),
      WindowAction.ScreenHovered("left"),
      WindowAction.WorkspaceSelected("5"),
      WindowAction.ScreenHovered("left"),
      WindowAction.WorkspaceSelected("1"),
    );

    expect(state.focused).toBe("right");
    expect(currentHere(state)).toBe("5");
  });

  it("goes to one from a monitor unplugged with the keyboard on it", () => {
    const state = reduce(
      desktop(),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.ScreenHovered("right"),
      WindowAction.ScreensDescribed(sideBySide("left")),
    );
    expect(currentHere(state)).toBe("1");

    expect(
      currentHere(reduce(state, WindowAction.WorkspaceSelected("1"))),
    ).toBe("2");
  });

  it("stays as it was when the monitors go and come back", () => {
    // With none, the desk shows the first listed one's workspace, 2.
    const monitors = sideBySide("left", "right").reverse();
    const state = reduce(
      desktop(),
      WindowAction.ScreensDescribed(monitors),
      WindowAction.WorkspaceSelected("3"),
      WindowAction.WorkspaceSelected("1"),
      WindowAction.ScreensDescribed([]),
      WindowAction.ScreensDescribed(monitors),
    );

    expect(currentHere(state)).toBe("1");
    expect(state.previous).toBe("3");
  });

  it("stays as it was when a swap moves the keyboard's workspace", () => {
    const state = reduce(
      desktop("term"),
      WindowAction.WorkspaceSelected("3"),
      WindowAction.AppAppeared("editor", "editor"),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.WorkspaceSelected("1"),
      WindowAction.OverviewToggled(),
      WindowAction.WorkspacesSwapped("1", "3"),
    );

    expect(currentHere(state)).toBe("3");
    expect(state.previous).toBe("2");
  });
});

describe("the buttons on a tab group's strip", () => {
  /** Kitty and the editor tabbed on the left screen; a terminal on the right. */
  const twoScreens = () =>
    reduce(
      desktop("kitty", "editor"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("term", "term"),
    );
  /** The tab group, named by its open tab, as its strip names it. */
  const GROUP = { id: APP("editor"), up: 1 };

  it("floats the whole group, from another screen", () => {
    const state = reduce(twoScreens(), WindowAction.GroupFloated(GROUP));
    const left = workspaceOn(state, "left");

    expect(windowsOf(left.tiling)).toEqual([]);
    expect(left.floats.map(({ root }) => windowsIn(root))).toEqual([
      [APP("kitty"), APP("editor")],
    ]);
    expect(state.focused).toBe("left");
  });

  it("fills the screen with the whole group, and gives it back", () => {
    const full = reduce(twoScreens(), WindowAction.GroupFullscreened(GROUP));

    expect(workspaceOn(full, "left").fullscreen).toEqual({
      global: false,
      ...GROUP,
    });
    expect(
      workspaceOn(reduce(full, WindowAction.GroupFullscreened(GROUP)), "left")
        .fullscreen,
    ).toBeUndefined();
  });

  it("leaves the selection on the open tab", () => {
    const state = reduce(
      twoScreens(),
      WindowAction.GroupFullscreened(GROUP),
      WindowAction.GroupFullscreened(GROUP),
    );

    expect(focusedNodeOf(workspaceOn(state, "left").tiling)).toEqual(
      LayoutNode.Window(APP("editor"), 2),
    );
  });

  it("fills the screen with a floating group", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.FloatToggled(),
      WindowAction.GroupFullscreened(GROUP),
    );

    expect(workspaceHere(state).fullscreen).toEqual({
      global: false,
      ...GROUP,
    });
  });
});

describe("a tab closed from its strip", () => {
  /** The strip the close holds the tab widths of. See `heldOnClose`. */
  const HELD = {
    box: { height: TITLE_BAR, width: 1000, x: 0, y: 0 },
    tabs: 2,
    widened: 116,
    width: 116,
  };

  it("holds the strip's tab widths, leaving the window to its app", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowClosed(APP("kitty"), HELD),
    );

    expect(workspaceHere(state).heldTabs).toEqual(HELD);
    // A request only: the window goes when its app says it closed.
    expect(windowsOn(workspaceHere(state))).toEqual([
      APP("kitty"),
      APP("editor"),
    ]);
  });

  // A group's tab, closed with its close button. The group here is the
  // workspace's root group, not a nested tab in a tabbed strip: the reducer
  // only finds the workspace by the window naming the group and the group's
  // windows. `heldOnGroupClose` builds `held`.
  it("holds the strip's tab widths for a group closed from its tab", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.GroupClosed({ id: APP("kitty"), up: 1 }, HELD),
    );

    expect(workspaceHere(state).heldTabs).toEqual(HELD);
    // A request only, as for a window's tab.
    expect(windowsOn(workspaceHere(state))).toEqual([
      APP("kitty"),
      APP("editor"),
    ]);
  });

  // `useHeldTabs` watches one strip, so a close elsewhere ends the old hold.
  it("holds only the strip closed from last", () => {
    const elsewhere = { ...HELD, box: { ...HELD.box, x: 1000 } };
    const state = reduce(
      desktop("kitty", "editor", "foot", "mpv"),
      WindowAction.WindowMovedToWorkspace(APP("foot"), "2"),
      WindowAction.WindowMovedToWorkspace(APP("mpv"), "2"),
      WindowAction.WindowClosed(APP("kitty"), HELD),
      WindowAction.WindowClosed(APP("foot"), elsewhere),
    );

    expect(workspaceNamed(state, "1").heldTabs).toBeUndefined();
    expect(workspaceNamed(state, "2").heldTabs).toEqual(elsewhere);
  });

  it("lets go of the strip once the pointer leaves it", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowClosed(APP("kitty"), HELD),
      WindowAction.TabStripLeft(),
    );

    expect(state.workspaces.map(({ heldTabs }) => heldTabs)).toEqual(
      state.workspaces.map(() => undefined),
    );
  });
});

describe("a page's text, link or image dropped on a tab strip", () => {
  it("opens its tab where the drop aimed, and only that one", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.TabDropped(
        { id: APP("kitty"), up: 0 },
        Direction.Left,
        "https://a.example/",
      ),
      WindowAction.BrowserWindowsListed([listed("1", "https://a.example/")]),
      WindowAction.BrowserWindowsListed([
        listed("1", "https://a.example/"),
        listed("2", "https://b.example/"),
      ]),
    );

    // The second opens beside the focus, as any new window does.
    expect(windowsOf(workspaceHere(state).tiling)).toEqual([
      BROWSER("1"),
      BROWSER("2"),
      APP("kitty"),
      APP("editor"),
    ]);
  });

  it("closes the launcher, as opening a page from it does", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.LauncherToggled(),
      WindowAction.TabDropped(
        { id: APP("kitty"), up: 0 },
        Direction.Right,
        "https://a.example/",
      ),
    );

    expect(state.launcherOpen).toBe(false);
  });
});

describe("a tab's menu", () => {
  const pages = reduce(
    NO_WINDOWS,
    WindowAction.BrowserWindowsListed([
      listed("1", "https://a.example/"),
      listed("2", "https://b.example/"),
    ]),
  );

  it("opens a duplicate beside its tab, wherever the focus is", () => {
    const state = reduce(
      pages,
      WindowAction.WindowSelected(BROWSER("2")),
      WindowAction.TabDuplicated(BROWSER("1"), Direction.Right),
      WindowAction.BrowserWindowsListed([
        listed("1", "https://a.example/"),
        listed("2", "https://b.example/"),
        listed("3", "https://a.example/"),
      ]),
    );

    expect(windowsOf(workspaceHere(state).tiling)).toEqual([
      BROWSER("1"),
      BROWSER("3"),
      BROWSER("2"),
    ]);
  });

  it("reloads its own page, anew each time, and leaves the focus", () => {
    const once = reduce(pages, WindowAction.TabReloaded(BROWSER("1")));
    const twice = reduce(once, WindowAction.TabReloaded(BROWSER("1")));

    expect(once.reloadAsk?.id).toBe(BROWSER("1"));
    expect(twice.reloadAsk?.count).not.toBe(once.reloadAsk?.count);
    expect(activeIdOf(twice)).toBe(activeIdOf(pages));
  });
});

describe("a tab of a selected group", () => {
  /** Kitty and the editor tabbed, the whole group selected. */
  const selected = () =>
    reduce(desktop("kitty", "editor"), WindowAction.ParentFocused());
  /** The two tabbed and floated as one box. */
  const floated = () => reduce(selected(), WindowAction.FloatToggled());
  const floatsOf = (state: WindowState) =>
    workspaceHere(state).floats.map(({ root }) => windowsIn(root));

  it("takes the selection when its open tab is pressed", () => {
    const state = reduce(
      selected(),
      WindowAction.WindowBarPressed(APP("editor")),
    );

    expect(focusedNodeOf(workspaceHere(state).tiling)).toEqual(
      LayoutNode.Window(APP("editor"), 2),
    );
  });

  it("answers a press on the bar of a window alone in focus with the same state", () => {
    const state = desktop("kitty", "editor");

    expect(
      reduceWindows(state, WindowAction.WindowBarPressed(APP("editor"))),
    ).toBe(state);
  });

  it("floats alone from its float button", () => {
    const state = reduce(selected(), WindowAction.WindowFloated(APP("editor")));

    expect(windowsOf(workspaceHere(state).tiling)).toEqual([APP("kitty")]);
    expect(floatsOf(state)).toEqual([[APP("editor")]]);
  });

  it("tiles alone from its float button in a floating group", () => {
    const state = reduce(floated(), WindowAction.WindowFloated(APP("editor")));

    expect(windowsOf(workspaceHere(state).tiling)).toEqual([APP("editor")]);
    expect(floatsOf(state)).toEqual([[APP("kitty")]]);
  });
});

describe("a tab group dragged by its strip", () => {
  /** Kitty and the editor tabbed on the left screen; a terminal on the right. */
  const twoScreens = () =>
    reduce(
      desktop("kitty", "editor"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("term", "term"),
      WindowAction.ScreenHovered("left"),
    );
  /** Mail beside kitty and the editor tabbed, the editor focused. */
  const tabbedBesideMail = () =>
    reduce(
      desktop("mail", "kitty"),
      WindowAction.ContainerSplit(Axis.Vertical),
      WindowAction.AppAppeared("editor", "editor"),
      WindowAction.LayoutSet(Layout.Tabbed),
    );
  const GROUP = { id: APP("kitty"), up: 1 };

  it("holds the group a drag takes hold of, focusing its open tab alone", () => {
    const state = reduce(
      twoScreens(),
      WindowAction.WindowSelected(APP("editor")),
      WindowAction.GroupGrabbed(GROUP),
    );

    expect(state.draggingId).toBe(APP("kitty"));
    expect(focusedNodeOf(workspaceHere(state).tiling)).toMatchObject({
      id: APP("editor"),
      kind: NodeKind.Window,
    });
  });

  it("keeps a selection already on the group a drag takes hold of", () => {
    const state = reduce(
      twoScreens(),
      WindowAction.WindowSelected(APP("editor")),
      WindowAction.ParentFocused(),
      WindowAction.GroupGrabbed(GROUP),
    );

    expect(focusedNodeOf(workspaceHere(state).tiling)).toMatchObject({
      layout: Layout.Tabbed,
    });
  });

  it("goes whole beside the window it is dropped on, on another screen", () => {
    const state = reduce(
      twoScreens(),
      WindowAction.GroupDroppedOn(
        GROUP,
        { id: APP("term"), up: 0 },
        Direction.Left,
      ),
    );

    expect(state.focused).toBe("right");
    expect(windowsOf(workspaceOn(state, "left").tiling)).toEqual([]);
    expect(windowsOf(workspaceOn(state, "right").tiling)).toEqual([
      APP("kitty"),
      APP("editor"),
      APP("term"),
    ]);
  });

  it("fills a screen with nothing tiled on it", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.GroupDroppedOnScreen(GROUP, "right"),
    );

    expect(state.focused).toBe("right");
    expect(windowsOf(workspaceOn(state, "left").tiling)).toEqual([]);
    expect(windowsOf(workspaceOn(state, "right").tiling)).toEqual([
      APP("kitty"),
      APP("editor"),
    ]);
  });

  it("leaves its open tab focused alone when dropped on another screen", () => {
    const state = reduce(
      twoScreens(),
      WindowAction.GroupGrabbed(GROUP),
      WindowAction.GroupDroppedOn(
        GROUP,
        { id: APP("term"), up: 0 },
        Direction.Left,
      ),
    );

    expect(focusedNodeOf(workspaceOn(state, "right").tiling)).toMatchObject({
      kind: NodeKind.Window,
    });
  });

  it("leaves its open tab focused alone when dropped on its own screen", () => {
    const state = reduce(
      tabbedBesideMail(),
      WindowAction.GroupGrabbed(GROUP),
      WindowAction.GroupDroppedOn(
        GROUP,
        { id: APP("mail"), up: 0 },
        Direction.Left,
      ),
    );

    expect(focusedNodeOf(workspaceHere(state).tiling)).toMatchObject({
      kind: NodeKind.Window,
    });
  });

  it("stays selected when dropped while selected", () => {
    const state = reduce(
      tabbedBesideMail(),
      WindowAction.ParentFocused(),
      WindowAction.GroupDroppedOn(
        GROUP,
        { id: APP("mail"), up: 0 },
        Direction.Left,
      ),
    );

    expect(focusedNodeOf(workspaceHere(state).tiling)).toMatchObject({
      layout: Layout.Tabbed,
    });
  });

  it("stays selected when dropped on another screen while selected", () => {
    const state = reduce(
      twoScreens(),
      WindowAction.ParentFocused(),
      WindowAction.GroupDroppedOn(
        GROUP,
        { id: APP("term"), up: 0 },
        Direction.Left,
      ),
    );

    expect(focusedNodeOf(workspaceOn(state, "right").tiling)).toMatchObject({
      layout: Layout.Tabbed,
    });
  });

  it("leaves its open tab focused alone when dropped on an empty screen", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.GroupGrabbed(GROUP),
      WindowAction.GroupDroppedOnScreen(GROUP, "right"),
    );

    expect(focusedNodeOf(workspaceOn(state, "right").tiling)).toMatchObject({
      kind: NodeKind.Window,
    });
  });
});

describe("a floating window dragged across screens", () => {
  /** Kitty floating on the left of two screens, grabbed. */
  const held = () =>
    reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.FloatToggled(),
      WindowAction.WindowGrabbed(APP("kitty")),
    );

  it("goes to the screen its middle crosses onto, in that screen's pixels", () => {
    // 640 wide from 1700 puts its center at 2020, 100 past the edge.
    const state = reduce(
      held(),
      WindowAction.WindowMoved(APP("kitty"), 1700, 100),
    );

    expect(windowsOn(workspaceOn(state, "left"))).toEqual([]);
    expect(workspaceOn(state, "right").floats[0]).toMatchObject({
      x: -220,
      y: 100,
    });
    expect(state.focused).toBe("right");
    expect(activeIdOf(state)).toBe(APP("kitty"));
    expect(state.draggingId).toBe(APP("kitty"));
  });

  it("keeps focus while the pointer is still on the screen it left", () => {
    // Held off-center, its middle crosses before the pointer does, and the
    // pointer keeps reporting the screen it is over.
    const state = reduce(
      held(),
      WindowAction.WindowMoved(APP("kitty"), 1700, 100),
      WindowAction.ScreenHovered("left"),
    );

    expect(state.focused).toBe("right");
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("keeps focus while the pointer crosses another window", () => {
    const state = reduce(
      desktop("editor", "kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.FloatToggled(),
      WindowAction.WindowGrabbed(APP("kitty")),
      WindowAction.WindowHovered(APP("editor")),
    );

    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("takes the drag in the page's pixels, whichever screen it is on", () => {
    // One page spans the desk, so drags use desk coordinates: the second move
    // lands on the right screen at 1800 - 1920.
    const state = reduce(
      held(),
      WindowAction.WindowMoved(APP("kitty"), 1700, 100),
      WindowAction.WindowMoved(APP("kitty"), 1800, 120),
    );

    expect(workspaceOn(state, "right").floats[0]).toMatchObject({
      x: -120,
      y: 120,
    });
  });

  it("comes back to the screen its middle crosses back onto", () => {
    const state = reduce(
      held(),
      WindowAction.WindowMoved(APP("kitty"), 1700, 100),
      WindowAction.WindowMoved(APP("kitty"), 1000, 100),
    );

    expect(windowsOn(workspaceOn(state, "right"))).toEqual([]);
    expect(workspaceOn(state, "left").floats[0]).toMatchObject({
      x: 1000,
      y: 100,
    });
    expect(state.focused).toBe("left");
  });

  it("stays on its screen while its middle is on no screen at all", () => {
    const state = reduce(
      held(),
      WindowAction.WindowMoved(APP("kitty"), 1700, -1000),
    );

    expect(workspaceOn(state, "left").floats[0]).toMatchObject({
      x: 1700,
      y: -1000,
    });
    expect(state.focused).toBe("left");
  });

  it("takes a browser window across like any other", () => {
    // The desk draws each window once, so the `<webview>` keeps its element and
    // does not reload. See docs/architecture/ONE-PAGE-FOR-THE-DESK.md.
    const state = reduce(
      desktop(),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.BrowserWindowsListed([listed("1", "https://example.com/")]),
      WindowAction.FloatToggled(),
      WindowAction.WindowMoved(BROWSER("1"), 1700, 100),
    );

    expect(windowsOn(workspaceOn(state, "left"))).toEqual([]);
    expect(workspaceOn(state, "right").floats[0]).toMatchObject({
      x: -220,
      y: 100,
    });
    expect(state.focused).toBe("right");
  });
});

describe("the buttons on a window's own title bar", () => {
  it("fills the screen with the window whose bar it is, not the one being worked in", () => {
    // A title bar button acts on its own window, not the focused one.
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowFullscreened(APP("kitty")),
    );

    expect(workspaceHere(state).fullscreen).toEqual({
      global: false,
      id: APP("kitty"),
      up: 0,
    });
    expect(activeIdOf(state)).toBe(APP("kitty"));
  });

  it("gives the screen back when the same button is pressed again", () => {
    // The same toggle as `mod+f`.
    const state = reduce(
      desktop("kitty"),
      WindowAction.WindowFullscreened(APP("kitty")),
      WindowAction.WindowFullscreened(APP("kitty")),
    );

    expect(workspaceHere(state).fullscreen).toBeUndefined();
  });

  it("floats the window whose bar it is, not the one being worked in, and tiles it again", () => {
    const floated = reduce(
      desktop("kitty", "editor"),
      WindowAction.WindowFloated(APP("kitty")),
    );
    expect(
      workspaceHere(floated).floats.flatMap(({ root }) => windowsIn(root)),
    ).toEqual([APP("kitty")]);

    const tiled = reduce(floated, WindowAction.WindowFloated(APP("kitty")));
    expect(workspaceHere(tiled).floats).toEqual([]);
  });
});

describe("the clipboard panel", () => {
  it("is shut on a desktop nobody has opened it on", () => {
    expect(NO_WINDOWS.clipboardOpen).toBe(false);
  });

  it("opens and shuts on the same key", () => {
    // Same as the launcher: the key that opens the panel also closes it.
    const opened = reduce(NO_WINDOWS, WindowAction.ClipboardToggled());
    expect(opened.clipboardOpen).toBe(true);

    expect(reduce(opened, WindowAction.ClipboardToggled()).clipboardOpen).toBe(
      false,
    );
  });

  it("shuts when it is dismissed, however many times", () => {
    // Escape, a backdrop click and choosing a row all report a close, so
    // dismissing a closed panel must be a no-op.
    const dismissed = reduce(
      NO_WINDOWS,
      WindowAction.ClipboardToggled(),
      WindowAction.ClipboardDismissed(),
      WindowAction.ClipboardDismissed(),
    );

    expect(dismissed.clipboardOpen).toBe(false);
  });

  it("gives way to the launcher", () => {
    const state = reduce(
      NO_WINDOWS,
      WindowAction.ClipboardToggled(),
      WindowAction.LauncherToggled(),
    );

    expect([state.clipboardOpen, state.launcherOpen]).toEqual([false, true]);
  });
});

describe("the windows focused lately", () => {
  it("come most recent first, across workspaces", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("mail", "mail"),
      WindowAction.WorkspaceSelected("1"),
      WindowAction.WindowSelected(APP("kitty")),
    );

    expect(state.recent).toStrictEqual([
      APP("kitty"),
      APP("editor"),
      APP("mail"),
    ]);
  });

  it("forget one that closed", () => {
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.AppClosed("editor"),
    );

    expect(state.recent).toStrictEqual([APP("kitty")]);
  });
});

describe("the launcher", () => {
  it("is shut on a desktop nobody has opened it on", () => {
    expect(NO_WINDOWS.launcherOpen).toBe(false);
  });

  it("opens and shuts on the same key", () => {
    // One binding: pressing `mod+space` again to close is the same reflex as
    // Escape.
    const opened = reduce(NO_WINDOWS, WindowAction.LauncherToggled());
    expect(opened.launcherOpen).toBe(true);

    expect(reduce(opened, WindowAction.LauncherToggled()).launcherOpen).toBe(
      false,
    );
  });

  it("starts with the line it was opened with, and none the next time", () => {
    const opened = reduce(NO_WINDOWS, WindowAction.LauncherToggled("!t "));
    expect(opened.launcherLine).toBe("!t ");

    // Kept while it closes, so its box doesn't change as it goes.
    const closed = reduce(opened, WindowAction.LauncherToggled());
    expect(closed.launcherLine).toBe("!t ");

    expect(reduce(closed, WindowAction.LauncherToggled()).launcherLine).toBe(
      "",
    );
  });

  it("starts empty from a tab strip's new-tab button", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.LauncherToggled("!t "),
      WindowAction.LauncherDismissed(),
      WindowAction.NewTabPressed(APP("kitty")),
    );

    expect(state.launcherLine).toBe("");
  });

  it("goes to the window picked in it, on its workspace, as a press", () => {
    const away = reduce(
      desktop("kitty", "editor"),
      WindowAction.WorkspaceSelected("2"),
    );

    const picked = reduce(
      away,
      WindowAction.LauncherWindowPicked(APP("kitty")),
    );

    expect(currentHere(picked)).toBe("1");
    expect(activeIdOf(picked)).toBe(APP("kitty"));
    expect(picked.pressed).toBe(away.pressed + 1);
  });

  it("opens from a tab strip's new-tab button, on the strip's open tab", () => {
    // A new window opens beside the focused one, so it joins the strip.
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.LayoutSet(Layout.SplitH),
      WindowAction.ContainerSplit(Axis.Vertical),
      WindowAction.AppAppeared("mail", "mail"),
      WindowAction.FocusStepped(Direction.Left),
      WindowAction.FocusStepped(Direction.Left),
      WindowAction.NewTabPressed(APP("mail")),
    );

    expect(state.launcherOpen).toBe(true);
    expect(activeIdOf(state)).toBe(APP("editor"));
  });

  it("stays shut when a tab strip's control runs a command, on the strip's open tab", () => {
    // What the command opens opens beside the focused window, so it joins the
    // strip.
    const state = reduce(
      desktop("kitty", "editor"),
      WindowAction.LayoutSet(Layout.SplitH),
      WindowAction.ContainerSplit(Axis.Vertical),
      WindowAction.AppAppeared("mail", "mail"),
      WindowAction.FocusStepped(Direction.Left),
      WindowAction.FocusStepped(Direction.Left),
      WindowAction.NewTabRun(APP("mail"), ["open", "https://example.com/"]),
    );

    expect(state.launcherOpen).toBe(false);
    expect(activeIdOf(state)).toBe(APP("editor"));
  });

  it("shuts when it is dismissed, however many times", () => {
    // Escape and a backdrop click both report a close, and the dialog also
    // reports its own closing, so dismissing a closed launcher must be a no-op.
    const dismissed = reduce(
      NO_WINDOWS,
      WindowAction.LauncherToggled(),
      WindowAction.LauncherDismissed(),
      WindowAction.LauncherDismissed(),
    );

    expect(dismissed.launcherOpen).toBe(false);
  });

  it("shuts behind the browser window it opened", () => {
    // Leaving the launcher over the new window would force the user to dismiss
    // it. The launch action closes it on both query paths.
    const launched = reduce(
      NO_WINDOWS,
      WindowAction.LauncherToggled(),
      WindowAction.BrowserOpened("https://example.com", false),
    );

    expect(launched.launcherOpen).toBe(false);
  });

  it("shuts behind the application it ran, and opens no window itself", () => {
    // The application is a Wayland client, as with opening a file.
    const launched = reduce(
      NO_WINDOWS,
      WindowAction.LauncherToggled(),
      WindowAction.AppLaunched(["gedit"]),
    );

    expect(launched.launcherOpen).toBe(false);
    expect(launched.windows).toStrictEqual([]);
  });

  it("shuts behind the file it opened, and opens no window itself", () => {
    // The file opener is a spawned Wayland client, so its window arrives
    // through `app_appeared`.
    const launched = reduce(
      NO_WINDOWS,
      WindowAction.LauncherToggled(),
      WindowAction.FileOpened("Notes/today.org"),
    );

    expect(launched.launcherOpen).toBe(false);
    expect(launched.windows).toStrictEqual([]);
  });
});

describe("a client's limits on its size", () => {
  /** The one float on the workspace on screen. */
  const floatOf = (state: WindowState) => {
    const [float] = workspaceHere(state).floats;
    if (float === undefined) {
      throw new Error("nothing is floating");
    } else {
      return float;
    }
  };

  it("float a window no smaller than its client will draw", () => {
    // Bitwarden's 680x500 minimum exceeds the default float size when no screen
    // is described. Smaller, its frame would be cut off at the box's edge. Its
    // bar and edges come around it.
    const state = reduce(
      desktop("vault"),
      WindowAction.AppMinSize("vault", [680, 500]),
      WindowAction.FloatToggled(),
    );

    // The client's surface tucks under the bar. See `surfaceOf`.
    expect(floatOf(state)).toMatchObject({
      height: 500 + TITLE_BAR - SURFACE_TUCK + EDGE,
      width: 680 + 2 * EDGE,
    });
  });

  it("float a window no bigger than the screen the keyboard is on", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed([
        { box: { height: 400, width: 600, x: 0, y: 0 }, name: "small" },
      ]),
      WindowAction.FloatToggled(),
    );

    expect(floatOf(state).width).toBeLessThanOrEqual(600);
    expect(floatOf(state).height).toBeLessThanOrEqual(400);
  });

  it("grow a float when the limit arrives after it", () => {
    // A client sends its limits on its own commit, which can come after the
    // window was floated.
    const state = reduce(
      desktop("vault"),
      WindowAction.FloatToggled(),
      WindowAction.AppMinSize("vault", [680, undefined]),
    );

    expect(floatOf(state).width).toBe(680 + 2 * EDGE);
  });

  describe("bigger than the screen", () => {
    const onLaptop = (...actions: readonly WindowAction[]) =>
      floatOf(
        reduce(
          NO_WINDOWS,
          WindowAction.ScreensDescribed([
            { box: { height: 768, width: 1366, x: 0, y: 0 }, name: "laptop" },
          ]),
          ...actions,
        ),
      );

    it("grow a float back from the screen's far edge", () => {
      const float = onLaptop(
        WindowAction.AppAppearedFloating("save", "gtk", [900, 740], false),
        WindowAction.AppMinSize("save", [900, 740]),
        WindowAction.AppMaxSize("save", [900, 740]),
      );

      expect(float).toMatchObject({
        height: 740 + TITLE_BAR - SURFACE_TUCK + EDGE,
        width: 900 + 2 * EDGE,
        x: (1366 - 900 - 2 * EDGE) / 2,
        y: 0,
      });
    });

    it("grow one back that reopens there from a bigger screen", () => {
      const state = reduce(
        NO_WINDOWS,
        WindowAction.ScreensDescribed([
          { box: { height: 1440, width: 2560, x: 0, y: 0 }, name: "big" },
          { box: { height: 768, width: 1024, x: 2560, y: 0 }, name: "small" },
        ]),
        WindowAction.ReopenStarted(
          Reopening.App("save", { neighbor: undefined, workspace: "2" }, []),
        ),
        WindowAction.AppAppearedFloating("save", "save", [900, 740], false),
        WindowAction.AppMinSize("save", [900, 740]),
        WindowAction.AppDesktopIdChanged("save", "save"),
      );

      expect(state.focused).toBe("small");
      expect(floatOf(state)).toMatchObject({
        height: 740 + TITLE_BAR - SURFACE_TUCK + EDGE,
        y: 0,
      });
    });

    it.each([
      ["far", { x: 1000, y: 500 }],
      ["near", { x: -200, y: 0 }],
    ])("leave a float the user put past the %s edge there", (_, at) => {
      const float = onLaptop(
        WindowAction.AppAppearedFloating("save", "gtk", [600, 400], false),
        WindowAction.WindowResized(APP("save"), {
          height: 400,
          width: 600,
          ...at,
        }),
        WindowAction.AppMinSize("save", [700, 500]),
      );

      expect(float).toMatchObject({ width: 700 + 2 * EDGE, ...at });
    });
  });

  it("stop a float being dragged past the largest its client will draw", () => {
    const floated = reduce(
      desktop("dialog"),
      WindowAction.AppMaxSize("dialog", [700, undefined]),
      WindowAction.FloatToggled(),
    );
    const { x, y } = floatOf(floated);

    const state = reduce(
      floated,
      WindowAction.WindowResized(APP("dialog"), {
        height: 900,
        width: 1200,
        x,
        y,
      }),
    );

    expect(floatOf(state)).toMatchObject({
      height: 900,
      width: 700 + 2 * EDGE,
      x,
      y,
    });
  });

  it("keep the edge nobody dragged where it was", () => {
    // Dragged in from the left, the right edge stays put, so a window at its
    // minimum stops instead of sliding right.
    const floated = reduce(
      desktop("vault"),
      WindowAction.AppMinSize("vault", [680, undefined]),
      WindowAction.FloatToggled(),
    );
    const before = floatOf(floated);
    const right = before.x + before.width;

    const state = reduce(
      floated,
      WindowAction.WindowResized(APP("vault"), {
        height: before.height,
        width: before.width - 100,
        x: before.x + 100,
        y: before.y,
      }),
    );

    const width = 680 + 2 * EDGE;
    expect(floatOf(state)).toMatchObject({ width, x: right - width });
  });

  it("keep that edge there when the pointer is between whole pixels", () => {
    // As at 125% scale. The right edge comes back a rounding error away.
    const box = { height: 700, width: 900, x: 102.4, y: 88 };
    const width = box.width - 250.4;
    const x = box.x + 250.4;
    expect(x + width).not.toBe(box.x + box.width);

    const state = reduce(
      desktop("vault"),
      WindowAction.AppMinSize("vault", [700, undefined]),
      WindowAction.FloatToggled(),
      WindowAction.WindowResized(APP("vault"), box),
      WindowAction.WindowResized(APP("vault"), { ...box, width, x }),
    );

    expect(floatOf(state).width).toBe(700 + 2 * EDGE);
    expect(floatOf(state).x).toBeCloseTo(302.4 - 2 * EDGE);
  });
});

describe("a client's popups", () => {
  const MENU = {
    appId: "menu",
    cursor: "default",
    frame: 0,
    parent: "term",
    position: [12, 30],
    size: [180, 240],
  } as const;

  it("are held as they are placed, and moved in place", () => {
    const state = reduce(
      desktop("term"),
      WindowAction.PopupPlaced(MENU),
      WindowAction.PopupPlaced({ ...MENU, position: [40, 30] }),
    );

    expect(state.popups).toEqual([{ ...MENU, position: [40, 30] }]);
    // Popups are never windows: a menu in its own frame is a bug.
    expect(state.windows.map(({ id }) => id)).toEqual([APP("term")]);
  });

  it("go when the client closes them, and leave the window alone", () => {
    const state = reduce(
      desktop("term"),
      WindowAction.PopupPlaced(MENU),
      WindowAction.AppClosed("menu"),
    );

    expect(state.popups).toEqual([]);
    expect(state.windows.map(({ id }) => id)).toEqual([APP("term")]);
  });
});

describe("stepping through the workspaces", () => {
  /** Windows on workspaces 1 and 3, showing 3. */
  const onOneAndThree = () =>
    reduce(
      desktop("kitty"),
      WindowAction.WorkspaceSelected("3"),
      WindowAction.AppAppeared("foot", "foot"),
    );

  it("goes to the screen's next and previous ones, as its bar lists them", () => {
    const back = reduce(onOneAndThree(), WindowAction.WorkspaceStepped("prev"));
    const ahead = reduce(back, WindowAction.WorkspaceStepped("next"));

    expect(currentHere(back)).toBe("1");
    expect(currentHere(ahead)).toBe("3");
  });

  it("wraps around, as sway's `next_on_output` does", () => {
    const state = reduce(
      onOneAndThree(),
      WindowAction.WorkspaceStepped("next"),
    );

    expect(currentHere(state)).toBe("1");
  });

  it("stays put with nothing else on the screen", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.WorkspaceStepped("next"),
    );

    expect(currentHere(state)).toBe("1");
  });
});

describe("the overview", () => {
  /** kitty on workspace 1, foot on 3, showing 3. */
  const onOneAndThree = () =>
    reduce(
      desktop("kitty"),
      WindowAction.WorkspaceSelected("3"),
      WindowAction.AppAppeared("foot", "foot"),
    );

  it("opens and shuts on the same key, closing the launcher and clipboard", () => {
    const opened = reduce(
      NO_WINDOWS,
      WindowAction.LauncherToggled(),
      WindowAction.ClipboardToggled(),
      WindowAction.OverviewToggled(),
    );

    expect(opened.overviewOpen).toBe(true);
    expect(opened.launcherOpen).toBe(false);
    expect(opened.clipboardOpen).toBe(false);
    expect(reduce(opened, WindowAction.OverviewToggled()).overviewOpen).toBe(
      false,
    );
  });

  describe("`layer up` and `layer down`", () => {
    const out = () =>
      reduce(
        desktop("kitty", "editor"),
        WindowAction.WindowSentToScratchpad(),
        WindowAction.ScratchpadBrought(),
      );

    it("puts the scratchpad away going up, and opens the overview once it is", () => {
      const away = reduce(out(), WindowAction.LayerRaised());
      const opened = reduce(away, WindowAction.LayerRaised());

      expect([away.scratchpad, away.overviewOpen]).toEqual([
        [APP("editor")],
        false,
      ]);
      expect(opened.overviewOpen).toBe(true);
      expect(reduceWindows(opened, WindowAction.LayerRaised())).toBe(opened);
    });

    it("closes the overview going down, and pulls the scratchpad down once it is", () => {
      const opened = reduce(
        desktop("kitty", "editor"),
        WindowAction.WindowSentToScratchpad(),
        WindowAction.OverviewShown(),
      );
      const closed = reduce(opened, WindowAction.LayerLowered());
      const pulled = reduce(closed, WindowAction.LayerLowered());

      expect([closed.overviewOpen, closed.scratchpad]).toEqual([
        false,
        [APP("editor")],
      ]);
      expect(activeIdOf(pulled)).toBe(APP("editor"));
      expect(reduceWindows(pulled, WindowAction.LayerLowered())).toBe(pulled);
    });
  });

  it("opens and stays open on `overview show`, and closes on `overview hide`", () => {
    const shown = reduce(
      NO_WINDOWS,
      WindowAction.LauncherToggled(),
      WindowAction.OverviewShown(),
    );

    expect(shown.overviewOpen).toBe(true);
    expect(shown.launcherOpen).toBe(false);
    expect(reduceWindows(shown, WindowAction.OverviewShown())).toBe(shown);
    expect(reduce(shown, WindowAction.OverviewDismissed()).overviewOpen).toBe(
      false,
    );
  });

  it.each([
    ["launcher", WindowAction.LauncherToggled(), "launcherOpen"],
    ["clipboard", WindowAction.ClipboardToggled(), "clipboardOpen"],
  ] as const)("gives way to the %s", (_, toggled, open) => {
    // One panel at a time, as opening the overview closes the others.
    const state = reduce(NO_WINDOWS, WindowAction.OverviewToggled(), toggled);

    expect(state.overviewOpen).toBe(false);
    expect(state[open]).toBe(true);
  });

  it("drops a window drag in progress as it opens", () => {
    // The drag's handles go away under the overview, so its drop never comes.
    const state = reduce(
      desktop("kitty"),
      WindowAction.WindowGrabbed(appWindowId("kitty")),
      WindowAction.OverviewToggled(),
    );

    expect(state.draggingId).toBeUndefined();
  });

  it("shuts on the workspace picked, even the one already shown", () => {
    // Picking the shown workspace must not go back and forth, as its key does.
    const elsewhere = reduce(
      onOneAndThree(),
      WindowAction.OverviewToggled(),
      WindowAction.OverviewPicked("1"),
    );
    const here = reduce(
      onOneAndThree(),
      WindowAction.OverviewToggled(),
      WindowAction.OverviewPicked("3"),
    );

    expect(currentHere(elsewhere)).toBe("1");
    expect(elsewhere.overviewOpen).toBe(false);
    expect(currentHere(here)).toBe("3");
    expect(here.overviewOpen).toBe(false);
  });

  it("shuts on the window picked, focusing it and moving the pointer there", () => {
    const before = reduce(onOneAndThree(), WindowAction.OverviewToggled());
    const state = reduce(
      before,
      WindowAction.OverviewWindowPicked(APP("kitty")),
    );

    expect(currentHere(state)).toBe("1");
    expect(activeIdOf(state)).toBe(APP("kitty"));
    expect(state.overviewOpen).toBe(false);
    expect(state.pressed).toBe(before.pressed + 1);
  });

  it("shuts when dismissed", () => {
    const state = reduce(
      NO_WINDOWS,
      WindowAction.OverviewToggled(),
      WindowAction.OverviewDismissed(),
    );

    expect(state.overviewOpen).toBe(false);
  });

  it("moves a window dropped on another workspace, leaving the screen where it was", () => {
    const state = reduce(
      onOneAndThree(),
      WindowAction.OverviewToggled(),
      WindowAction.WindowMovedToWorkspace(APP("kitty"), "3"),
    );

    expect(windowsOn(workspaceNamed(state, "1"))).toStrictEqual([]);
    expect(windowsOn(workspaceNamed(state, "3")).toSorted()).toStrictEqual(
      [APP("foot"), APP("kitty")].toSorted(),
    );
    expect(currentHere(state)).toBe("3");
    expect(state.overviewOpen).toBe(true);
  });

  it("aims at a workspace, forgetting the aim once it closes", () => {
    const aimed = reduce(
      onOneAndThree(),
      WindowAction.OverviewToggled(),
      WindowAction.OverviewAimed("1"),
    );

    expect(aimed.overviewAim).toBe("1");
    expect(
      reduce(aimed, WindowAction.OverviewDismissed()).overviewAim,
    ).toBeUndefined();
  });

  it("forgets the aim once its workspace has no tile", () => {
    // Its last window dragged away, workspace 1 leaves the bar and the
    // overview; the keys go back to the shown workspace.
    const state = reduce(
      onOneAndThree(),
      WindowAction.OverviewToggled(),
      WindowAction.OverviewAimed("1"),
      WindowAction.WindowMovedToWorkspace(APP("kitty"), "3"),
    );

    expect(state.overviewAim).toBeUndefined();
  });

  it("trades the two tiles' cards on each swap, so each follows its windows", () => {
    const once = reduce(
      onOneAndThree(),
      WindowAction.OverviewToggled(),
      WindowAction.WorkspacesSwapped("3", "1"),
    );
    const twice = reduce(once, WindowAction.WorkspacesSwapped("1", "2"));

    expect(once.overviewCards).toStrictEqual({ "1": "3", "3": "1" });
    expect(twice.overviewCards).toStrictEqual({ "1": "2", "2": "3", "3": "1" });
    // Kept as it closes and opens again: every card looks alike, and
    // dealing them afresh would slide cards still drawn as it reopens.
    const reopened = reduce(
      twice,
      WindowAction.OverviewDismissed(),
      WindowAction.OverviewToggled(),
    );
    expect(reopened.overviewCards).toStrictEqual(twice.overviewCards);
  });

  it("swaps two workspaces' windows, the screen and the aim following the one aimed at", () => {
    // Workspace 3, shown, moves to slot 1: it is still what the screen
    // shows, now as 1.
    const state = reduce(
      onOneAndThree(),
      WindowAction.OverviewToggled(),
      WindowAction.WorkspacesSwapped("3", "1"),
    );

    expect(windowsOn(workspaceNamed(state, "1"))).toStrictEqual([APP("foot")]);
    expect(windowsOn(workspaceNamed(state, "3"))).toStrictEqual([APP("kitty")]);
    expect(currentHere(state)).toBe("1");
    expect(state.overviewAim).toBe("1");
  });

  it("opens an agent's next window with the ones it has, wherever a swap put them", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.AgentWorkspaceChosen("agent-3", "7"),
      WindowAction.AppAppeared("browser", "browser", undefined, "agent-3"),
      WindowAction.OverviewToggled(),
      WindowAction.WorkspacesSwapped("7", "3"),
      WindowAction.OverviewToggled(),
      WindowAction.AppAppeared("editor", "editor", undefined, "agent-3"),
    );

    expect(windowsOn(workspaceNamed(state, "3"))).toStrictEqual([
      APP("browser"),
      APP("editor"),
    ]);
  });

  it("swaps with a workspace on another monitor, each monitor keeping its places", () => {
    // 1 on the left, 2 on the right. The names stay where they are: the
    // windows cross, and each screen shows what is in its own place now.
    const state = reduce(
      desktop("kitty"),
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.ScreenHovered("right"),
      WindowAction.AppAppeared("foot", "foot"),
      WindowAction.OverviewToggled(),
      WindowAction.WorkspacesSwapped("1", "2"),
    );

    expect(windowsOn(workspaceNamed(state, "1"))).toStrictEqual([APP("foot")]);
    expect(windowsOn(workspaceNamed(state, "2"))).toStrictEqual([APP("kitty")]);
    expect(currentOn(state, "left")).toBe("1");
    expect(currentOn(state, "right")).toBe("2");
    expect(state.homes["1"]).toBe("left");
    expect(state.homes["2"]).toBe("right");
    expect(state.overviewAim).toBe("2");
  });

  it("keeps a float in view when a swap puts it on a smaller monitor", () => {
    const state = reduce(
      NO_WINDOWS,
      WindowAction.ScreensDescribed([
        { box: { height: 1080, width: 1920, x: 0, y: 0 }, name: "left" },
        { box: { height: 768, width: 1024, x: 1920, y: 0 }, name: "right" },
      ]),
      WindowAction.AppAppearedFloating("mixer", "mixer", [300, 300], false),
      WindowAction.WindowResized(APP("mixer"), {
        height: 330,
        width: 302,
        x: 1500,
        y: 900,
      }),
      WindowAction.OverviewToggled(),
      WindowAction.WorkspacesSwapped("1", "2"),
    );

    expect(workspaceOn(state, "right").floats).toMatchObject([
      { height: 330, width: 302, x: 1024 - 302, y: 768 - 330 },
    ]);
  });

  it("brings a float a swap leaves only a sliver of back into view", () => {
    const swapped = (x: number, y: number) =>
      reduce(
        NO_WINDOWS,
        WindowAction.ScreensDescribed([
          { box: { height: 900, width: 1280, x: 0, y: 0 }, name: "left" },
          { box: { height: 640, width: 900, x: 1280, y: 0 }, name: "right" },
        ]),
        WindowAction.AppAppearedFloating("mixer", "mixer", [300, 300], false),
        WindowAction.WindowResized(APP("mixer"), {
          height: 380,
          width: 302,
          x,
          y,
        }),
        WindowAction.OverviewToggled(),
        WindowAction.WorkspacesSwapped("1", "2"),
      );

    expect(workspaceOn(swapped(879, 100), "right").floats).toMatchObject([
      { x: 900 - 302, y: 100 },
    ]);
    expect(workspaceOn(swapped(100, 635), "right").floats).toMatchObject([
      { x: 100, y: 640 - 380 },
    ]);
    // Enough of it shows to drag, so it stays where it was put.
    expect(workspaceOn(swapped(700, 400), "right").floats).toMatchObject([
      { x: 700, y: 400 },
    ]);
  });

  it("keeps the aim on its own monitor, and back-and-forth as it was, when a swap across empties what it followed", () => {
    // The left screen shows 1, empty; 4 is hidden on the right with a
    // window. Swapped, 4 is empty and hidden, so it leaves the overview: the
    // aim stays on 1, where the window landed.
    const state = reduce(
      NO_WINDOWS,
      WindowAction.ScreensDescribed(sideBySide("left", "right")),
      WindowAction.ScreenHovered("right"),
      WindowAction.WorkspaceSelected("4"),
      WindowAction.AppAppeared("foot", "foot"),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.ScreenHovered("left"),
      WindowAction.OverviewToggled(),
      WindowAction.WorkspacesSwapped("1", "4"),
    );

    expect(windowsOn(workspaceNamed(state, "1"))).toStrictEqual([APP("foot")]);
    expect(state.overviewAim).toBe("1");
    // Back-and-forth goes where it went: the places stayed.
    expect(state.previous).toBe("2");
  });

  it.each([
    ["focus", WindowAction.FocusStepped(Direction.Left)],
    ["move", WindowAction.WindowStepped(Direction.Left)],
    ["workspace", WindowAction.WorkspaceSelected("1")],
    ["layout", WindowAction.LayoutSet(Layout.Tabbed)],
    ["kill", WindowAction.WindowKilled()],
    ["scratchpad", WindowAction.ScratchpadShown()],
  ] as const)("ignores `%s` while open", (_, action) => {
    // Its keys steer the overview instead; see `steeredInOverview`.
    const before = reduce(onOneAndThree(), WindowAction.OverviewToggled());

    expect(reduce(before, action)).toBe(before);
  });

  it("moves a window beside the focused one without moving the focus", () => {
    // An agent's window, sent off while the user works in theirs.
    const state = reduce(
      desktop("editor", "kitty", "notes"),
      WindowAction.WindowSelected(APP("editor")),
      WindowAction.WindowMovedToWorkspace(APP("kitty"), "3"),
    );

    expect(windowsOn(workspaceNamed(state, "3"))).toStrictEqual([APP("kitty")]);
    expect(activeIdOf(state)).toBe(APP("editor"));
    expect(currentHere(state)).toBe("1");
  });

  it("finds a window on a workspace by the name seats give it", () => {
    const state = reduce(
      desktop("app-3"),
      WindowAction.BrowserWindowsListed([listed("7", "https://example.com")]),
    );

    expect(windowNamed(state, "app-3")).toBe(APP("app-3"));
    expect(windowNamed(state, "7")).toBe(BROWSER("7"));
    expect(windowNamed(state, "app-9")).toBeUndefined();
  });

  it("leaves a window dropped back on its own workspace", () => {
    const before = reduce(onOneAndThree(), WindowAction.OverviewToggled());

    expect(
      reduce(before, WindowAction.WindowMovedToWorkspace(APP("kitty"), "1")),
    ).toBe(before);
  });
});

describe("a floating window sent to another workspace", () => {
  it("goes alone, leaving the tiled windows and the keyboard behind", () => {
    const state = reduce(
      desktop("editor", "kitty"),
      WindowAction.FloatToggled(),
      WindowAction.WindowSentToWorkspace("2"),
    );

    expect(windowsOn(workspaceNamed(state, "1"))).toStrictEqual([
      APP("editor"),
    ]);
    expect(windowsOn(workspaceNamed(state, "2"))).toStrictEqual([APP("kitty")]);
    expect(activeIdOf(state)).toBe(APP("editor"));
  });

  it("leaves the rest of its group floating", () => {
    const state = reduce(
      desktop("editor"),
      WindowAction.FloatToggled(),
      WindowAction.AppAppeared("kitty", "kitty"),
      WindowAction.WindowSentToWorkspace("2"),
    );

    expect(
      workspaceHere(state).floats.map(({ root }) => windowsIn(root)),
    ).toStrictEqual([[APP("editor")]]);
    expect(windowsOn(workspaceNamed(state, "2"))).toStrictEqual([APP("kitty")]);
    expect(activeIdOf(state)).toBe(APP("editor"));
  });
});

describe("a command on a named window", () => {
  it("floats the window it names, keeping the user's focus", () => {
    const state = reduce(
      desktop("editor", "kitty"),
      WindowAction.WindowSelected(APP("editor")),
      windowActedOn(APP("kitty"), WindowAction.FloatToggled()),
    );

    expect(
      workspaceHere(state).floats.flatMap(({ root }) => windowsIn(root)),
    ).toStrictEqual([APP("kitty")]);
    expect(activeIdOf(state)).toBe(APP("editor"));
  });

  it("runs behind the overview, which stays open", () => {
    const state = reduce(
      desktop("editor", "kitty"),
      WindowAction.OverviewToggled(),
      windowActedOn(APP("kitty"), WindowAction.FloatToggled()),
    );

    expect(
      workspaceHere(state).floats.flatMap(({ root }) => windowsIn(root)),
    ).toStrictEqual([APP("kitty")]);
    expect(state.overviewOpen).toBe(true);
  });

  it("shows or hides the bar of the browser window it names, keeping the user's focus", () => {
    const state = reduce(
      desktop("kitty"),
      WindowAction.BrowserWindowsListed([
        listed("1", "https://docs.rs/"),
        listed("2", "https://example.com/"),
      ]),
      WindowAction.WindowSelected(BROWSER("1")),
      windowActedOn(
        BROWSER("2"),
        WindowAction.AddressBarSwitched(AddressBarChange.Hide),
      ),
    );

    expect(state.windows.slice(1)).toMatchObject([
      { barHiddenAt: undefined, id: BROWSER("1") },
      { barHiddenAt: "https://example.com/", id: BROWSER("2") },
    ]);
    expect(activeIdOf(state)).toBe(BROWSER("1"));
  });

  it("acts on a window on a hidden workspace without showing it", () => {
    // kitty on 1, foot on 3, which the user is on.
    const state = reduce(
      desktop("kitty"),
      WindowAction.WorkspaceSelected("3"),
      WindowAction.AppAppeared("foot", "foot"),
      windowActedOn(APP("kitty"), WindowAction.WindowSentToWorkspace("5")),
    );

    expect(windowsOn(workspaceNamed(state, "5"))).toStrictEqual([APP("kitty")]);
    expect(currentHere(state)).toBe("3");
    expect(activeIdOf(state)).toBe(APP("foot"));
  });

  it("leaves the previous workspace as it was", () => {
    const before = reduce(
      desktop("kitty"),
      WindowAction.WorkspaceSelected("2"),
      WindowAction.AppAppeared("notes", "notes"),
      WindowAction.WorkspaceSelected("3"),
      WindowAction.AppAppeared("foot", "foot"),
    );

    const state = reduce(
      before,
      windowActedOn(APP("kitty"), WindowAction.FloatToggled()),
    );

    expect(before.previous).toBe("2");
    expect(state.previous).toBe("2");
  });

  it("leaves another group's front tab in front of the one it names", () => {
    // kitty behind editor in one group, and foot focused in the next.
    const before = reduce(
      desktop("kitty", "editor", "foot"),
      WindowAction.ContainerSplit(Axis.Horizontal),
    );

    const state = reduce(
      before,
      windowActedOn(APP("kitty"), WindowAction.WindowGrown(Direction.Right)),
    );

    expect(pointedOn(workspaceHere(before), APP("kitty"))).toBe(APP("editor"));
    expect(pointedOn(workspaceHere(state), APP("kitty"))).toBe(APP("editor"));
    expect(activeIdOf(state)).toBe(APP("foot"));
  });

  it("keeps what the user selected with `focus parent`", () => {
    // kitty beside a group of editor and foot, which is selected.
    const before = reduce(
      desktop("kitty", "editor"),
      WindowAction.ContainerSplit(Axis.Horizontal),
      WindowAction.AppAppeared("foot", "foot"),
      WindowAction.ParentFocused(),
    );

    const state = reduce(
      before,
      windowActedOn(APP("kitty"), WindowAction.WindowGrown(Direction.Right)),
    );

    expect([...commandedWindowsOn(workspaceHere(before))].sort()).toStrictEqual(
      [APP("editor"), APP("foot")],
    );
    expect(state).not.toBe(before);
    expect([...commandedWindowsOn(workspaceHere(state))].sort()).toStrictEqual([
      APP("editor"),
      APP("foot"),
    ]);
  });

  it("does nothing for a window on no workspace", () => {
    const before = desktop("editor");

    expect(
      reduce(before, windowActedOn(APP("gone"), WindowAction.FloatToggled())),
    ).toBe(before);
  });

  it("runs only a command on the focused window", () => {
    const before = desktop("editor", "kitty");

    expect(
      reduce(
        before,
        windowActedOn(APP("kitty"), WindowAction.WorkspaceSelected("2")),
      ),
    ).toBe(before);
  });
});

describe("`browser pick`", () => {
  const pages = reduce(
    NO_WINDOWS,
    WindowAction.BrowserWindowsListed([
      listed("1", "https://example.com/"),
      listed("2", "https://example.org/"),
    ]),
    WindowAction.WindowSelected(BROWSER("1")),
  );

  it("asks the focused browser window, anew each time", () => {
    const once = reduce(pages, WindowAction.PagePickToggled());
    const twice = reduce(once, WindowAction.PagePickToggled());

    expect(once.pickAsk?.id).toBe(BROWSER("1"));
    expect(twice.pickAsk?.id).toBe(BROWSER("1"));
    expect(twice.pickAsk?.count).not.toBe(once.pickAsk?.count);
  });

  it("asks the window it names", () => {
    expect(
      reduce(pages, windowActedOn(BROWSER("2"), WindowAction.PagePickToggled()))
        .pickAsk?.id,
    ).toBe(BROWSER("2"));
  });

  it("does nothing on a native window", () => {
    expect(
      reduce(desktop("kitty"), WindowAction.PagePickToggled()).pickAsk,
    ).toBeUndefined();
  });
});

describe("the windows closed lately", () => {
  const PAGE = "https://example.com/";

  /** The window `reopen` takes next. */
  const nextReopenedOf = (state: WindowState): Closed | undefined =>
    state.closed[0];

  /** Browser windows 1, 2 and 3, tabbed in one group on workspace 1. */
  const three = () =>
    reduce(
      NO_WINDOWS,
      WindowAction.BrowserWindowsListed([
        listed("1", PAGE),
        listed("2", PAGE),
        listed("3", PAGE),
      ]),
    );

  /** `three` with 2 closed, from workspace 1, and workspace 4 shown. */
  const closedTwo = () =>
    reduce(
      three(),
      WindowAction.BrowserWindowsListed([listed("1", PAGE), listed("3", PAGE)]),
      WindowAction.WorkspaceSelected("4"),
    );

  it("remembers a closed window, newest first", () => {
    const state = reduce(
      closedTwo(),
      WindowAction.BrowserWindowsListed([listed("3", PAGE)]),
    );

    expect(nextReopenedOf(state)).toMatchObject({ windowId: "1" });
    expect(state.closed.map((closed) => closed.kind)).toEqual([
      ClosedKind.Browser,
      ClosedKind.Browser,
    ]);
  });

  it("remembers a client's window by its desktop id", () => {
    const state = reduce(
      desktop("1"),
      WindowAction.AppDesktopIdChanged("1", "foot"),
      WindowAction.AppClosed("1"),
    );

    expect(nextReopenedOf(state)).toEqual(
      ClosedWindow.App("foot", { neighbor: undefined, workspace: "1" }),
    );
  });

  it("forgets nothing of a background app's window, which only hides", () => {
    const state = reduce(
      NO_WINDOWS,
      WindowAction.BrowserWindowsListed(
        [{ ...listed("1", PAGE), appId: "messages", isApp: true }],
        ["messages"],
      ),
      WindowAction.BrowserWindowsListed([], ["messages"]),
    );

    expect(state.closed).toEqual([]);
  });

  it("forgets the one `reopen` takes", () => {
    const closed = reduce(
      closedTwo(),
      WindowAction.BrowserWindowsListed([listed("3", PAGE)]),
    );
    const taken = nextReopenedOf(closed);
    if (taken === undefined) {
      throw new Error("nothing closed");
    }

    const state = reduce(closed, WindowAction.ReopenTaken(taken));

    expect(state.closed).toEqual(closedTwo().closed);
  });

  it("puts a reopened browser window back in its slot, on its workspace", () => {
    const slot = nextReopenedOf(closedTwo())?.slot;
    if (slot === undefined) {
      throw new Error("nothing closed");
    }

    const state = reduce(
      closedTwo(),
      WindowAction.ReopenStarted(Reopening.Browser(BROWSER("9"), slot)),
      WindowAction.BrowserWindowsListed([
        listed("1", PAGE),
        listed("3", PAGE),
        listed("9", PAGE),
      ]),
    );

    expect(currentHere(state)).toBe("1");
    expect(activeIdOf(state)).toBe(BROWSER("9"));
    expect(windowsOn(workspaceNamed(state, "1"))).toEqual([
      BROWSER("1"),
      BROWSER("9"),
      BROWSER("3"),
    ]);
    expect(state.reopening).toEqual([]);
  });

  it("gives a reopened browser window its address bar as it was", () => {
    const closed = reduce(
      three(),
      windowActedOn(
        BROWSER("2"),
        WindowAction.AddressBarSwitched(AddressBarChange.Hide),
      ),
      WindowAction.BrowserWindowsListed([listed("1", PAGE), listed("3", PAGE)]),
      WindowAction.WorkspaceSelected("4"),
    );
    const slot = nextReopenedOf(closed)?.slot;
    if (slot === undefined) {
      throw new Error("nothing closed");
    }

    const state = reduce(
      closed,
      WindowAction.ReopenStarted(
        Reopening.Browser(BROWSER("9"), slot, {
          appStart: undefined,
          barHiddenAt: "https://docs.rs/",
        }),
      ),
      WindowAction.BrowserWindowsListed([
        listed("1", PAGE),
        listed("3", PAGE),
        listed("9", PAGE),
      ]),
    );

    expect(nextReopenedOf(closed)).toMatchObject({
      bar: { barHiddenAt: PAGE },
      windowId: "2",
    });
    expect(state.windows.find(({ id }) => id === BROWSER("9"))).toMatchObject({
      // Where the bar was hidden, not the page's address: a page off that
      // origin keeps its read-only address.
      barHiddenAt: "https://docs.rs/",
      url: PAGE,
    });
  });

  it("gives a reopened app window the address bar the user showed", () => {
    const slot = nextReopenedOf(closedTwo())?.slot;
    if (slot === undefined) {
      throw new Error("nothing closed");
    }

    const state = reduce(
      closedTwo(),
      WindowAction.ReopenStarted(
        Reopening.Browser(BROWSER("9"), slot, {
          appStart: "https://music.example/",
          barHiddenAt: undefined,
        }),
      ),
      WindowAction.BrowserWindowsListed([
        listed("1", PAGE),
        listed("3", PAGE),
        { ...listed("9", PAGE), isApp: true },
      ]),
    );

    expect(state.windows.find(({ id }) => id === BROWSER("9"))).toMatchObject({
      appStart: "https://music.example/",
      barHiddenAt: undefined,
    });
  });

  it("puts back a window listed before the engine said which it was", () => {
    const slot = nextReopenedOf(closedTwo())?.slot;
    if (slot === undefined) {
      throw new Error("nothing closed");
    }

    const state = reduce(
      closedTwo(),
      WindowAction.WindowReopened(),
      WindowAction.BrowserWindowsListed([
        listed("1", PAGE),
        listed("3", PAGE),
        listed("9", PAGE),
      ]),
      WindowAction.ReopenStarted(Reopening.Browser(BROWSER("9"), slot)),
    );

    expect(windowsOn(workspaceNamed(state, "1"))).toEqual([
      BROWSER("1"),
      BROWSER("9"),
      BROWSER("3"),
    ]);
  });

  it("puts a client's window back once it names its app", () => {
    const closed = reduce(
      desktop("1", "2"),
      WindowAction.AppDesktopIdChanged("1", "foot"),
      WindowAction.AppDesktopIdChanged("2", "editor"),
      WindowAction.AppClosed("1"),
      WindowAction.WorkspaceSelected("4"),
    );
    const slot = nextReopenedOf(closed)?.slot;
    if (slot === undefined) {
      throw new Error("nothing closed");
    }

    const state = reduce(
      closed,
      WindowAction.ReopenStarted(Reopening.App("foot", slot, [])),
      WindowAction.AppAppeared("3", "foot"),
      WindowAction.AppDesktopIdChanged("3", "foot"),
    );

    expect(currentHere(state)).toBe("1");
    expect(windowsOn(workspaceNamed(state, "1"))).toEqual([APP("3"), APP("2")]);
  });

  it("keeps a window that opens floating afloat on its workspace", () => {
    const calculator = (id: string) =>
      WindowAction.AppAppearedFloating(id, "calculator", [400, 300], false);
    const closed = reduce(
      desktop("1"),
      calculator("2"),
      WindowAction.AppDesktopIdChanged("2", "calculator"),
      WindowAction.AppClosed("2"),
      WindowAction.WorkspaceSelected("4"),
    );
    const slot = nextReopenedOf(closed)?.slot;
    if (slot === undefined) {
      throw new Error("nothing closed");
    }

    const state = reduce(
      closed,
      WindowAction.ReopenStarted(Reopening.App("calculator", slot, [])),
      calculator("3"),
      WindowAction.AppDesktopIdChanged("3", "calculator"),
    );

    expect(currentHere(state)).toBe("1");
    expect(windowsOf(workspaceHere(state).tiling)).toEqual([APP("1")]);
    expect(workspaceHere(state).floats).toMatchObject([
      { width: 400 + 2 * EDGE },
    ]);
    expect(activeIdOf(state)).toBe(APP("3"));
  });

  it.each([
    ["another workspace", "4"],
    ["its workspace", "1"],
  ])("puts a window that opens floating back in its tile, from %s", (_, on) => {
    const calculator = (id: string) =>
      WindowAction.AppAppearedFloating(id, "calculator", [400, 300], false);
    const closed = reduce(
      desktop("1"),
      calculator("2"),
      WindowAction.AppDesktopIdChanged("2", "calculator"),
      WindowAction.FloatToggled(),
      WindowAction.AppClosed("2"),
    );
    const slot = nextReopenedOf(closed)?.slot;
    if (slot === undefined) {
      throw new Error("nothing closed");
    }

    const state = reduce(
      closed,
      ...(on === "1" ? [] : [WindowAction.WorkspaceSelected(on)]),
      WindowAction.ReopenStarted(Reopening.App("calculator", slot, [])),
      calculator("3"),
      WindowAction.AppDesktopIdChanged("3", "calculator"),
    );

    expect(currentHere(state)).toBe("1");
    expect(windowsOf(workspaceHere(state).tiling)).toEqual([
      APP("1"),
      APP("3"),
    ]);
    expect(workspaceHere(state).floats).toEqual([]);
    expect(activeIdOf(state)).toBe(APP("3"));
  });

  it("leaves the floating group a reopened window opens in where it is", () => {
    const closed = reduce(
      desktop("1", "2"),
      WindowAction.AppDesktopIdChanged("2", "firefox"),
      WindowAction.AppClosed("2"),
      WindowAction.WorkspaceSelected("4"),
      WindowAction.AppAppeared("3", "3"),
      WindowAction.FloatToggled(),
    );
    const slot = nextReopenedOf(closed)?.slot;
    if (slot === undefined) {
      throw new Error("nothing closed");
    }

    const state = reduce(
      closed,
      WindowAction.ReopenStarted(Reopening.App("firefox", slot, [])),
      WindowAction.AppAppeared("4", "4"),
      WindowAction.AppDesktopIdChanged("4", "firefox"),
    );

    expect(currentHere(state)).toBe("1");
    expect(windowsOf(workspaceHere(state).tiling)).toEqual([
      APP("1"),
      APP("4"),
    ]);
    expect(windowsOn(workspaceNamed(state, "4"))).toEqual([APP("3")]);
  });

  it("puts two windows of one app back one each, as they open", () => {
    const closed = reduce(
      desktop("1", "2"),
      WindowAction.AppDesktopIdChanged("1", "foot"),
      WindowAction.AppDesktopIdChanged("2", "foot"),
      WindowAction.WindowMovedToWorkspace(APP("2"), "2"),
      WindowAction.AppClosed("1"),
      WindowAction.AppClosed("2"),
      WindowAction.WorkspaceSelected("4"),
    );
    const [second, first] = closed.closed;
    if (first === undefined || second === undefined) {
      throw new Error("nothing closed");
    }

    const state = reduce(
      closed,
      WindowAction.ReopenStarted(Reopening.App("foot", second.slot, [])),
      WindowAction.ReopenStarted(Reopening.App("foot", first.slot, [])),
      WindowAction.AppAppeared("3", "foot"),
      WindowAction.AppDesktopIdChanged("3", "foot"),
      WindowAction.AppAppeared("4", "foot"),
      WindowAction.AppDesktopIdChanged("4", "foot"),
    );

    expect(state.reopening).toEqual([]);
    expect(windowsOn(workspaceNamed(state, "2"))).toEqual([APP("3")]);
    expect(windowsOn(workspaceNamed(state, "1"))).toEqual([APP("4")]);
  });

  it("stops waiting on time after another wait took a window", () => {
    const closed = reduce(
      desktop("1", "2"),
      WindowAction.AppDesktopIdChanged("1", "foot"),
      WindowAction.AppDesktopIdChanged("2", "foot"),
      WindowAction.WindowMovedToWorkspace(APP("2"), "2"),
      WindowAction.AppClosed("1"),
      WindowAction.AppClosed("2"),
    );
    const [second, first] = closed.closed;
    if (first === undefined || second === undefined) {
      throw new Error("nothing closed");
    }
    const one = Reopening.App("foot", second.slot, []);
    const other = Reopening.App("foot", first.slot, []);

    const state = reduce(
      closed,
      WindowAction.ReopenStarted(one),
      WindowAction.ReopenStarted(other),
      WindowAction.AppAppeared("3", "foot"),
      WindowAction.AppDesktopIdChanged("3", "foot"),
      WindowAction.ReopenExpired(other),
    );

    expect(state.reopening).toEqual([]);
  });

  it("stops waiting on time after a swap moved where it goes", () => {
    const slot = nextReopenedOf(closedTwo())?.slot;
    if (slot === undefined) {
      throw new Error("nothing closed");
    }
    const reopening = Reopening.Browser(BROWSER("9"), slot);

    const state = reduce(
      closedTwo(),
      WindowAction.ReopenStarted(reopening),
      WindowAction.OverviewToggled(),
      WindowAction.WorkspacesSwapped("1", "4"),
      WindowAction.ReopenExpired(reopening),
    );

    expect(state.reopening).toEqual([]);
  });

  it("leaves a client's later window alone once its wait ran out", () => {
    const closed = reduce(
      desktop("1", "2"),
      WindowAction.AppDesktopIdChanged("1", "foot"),
      WindowAction.AppDesktopIdChanged("2", "editor"),
      WindowAction.AppClosed("1"),
      WindowAction.WorkspaceSelected("4"),
    );
    const slot = nextReopenedOf(closed)?.slot;
    if (slot === undefined) {
      throw new Error("nothing closed");
    }
    const reopening = Reopening.App("foot", slot, []);

    const state = reduce(
      closed,
      WindowAction.ReopenStarted(reopening),
      WindowAction.ReopenExpired(reopening),
      WindowAction.AppAppeared("3", "foot"),
      WindowAction.AppDesktopIdChanged("3", "foot"),
    );

    expect(state.reopening).toEqual([]);
    expect(currentHere(state)).toBe("4");
    expect(windowsOn(workspaceNamed(state, "4"))).toEqual([APP("3")]);
  });

  it("goes to its workspace when what it sat beside has closed too", () => {
    const slot = nextReopenedOf(closedTwo())?.slot;
    if (slot === undefined) {
      throw new Error("nothing closed");
    }

    const state = reduce(
      closedTwo(),
      WindowAction.BrowserWindowsListed([listed("3", PAGE)]),
      WindowAction.ReopenStarted(Reopening.Browser(BROWSER("9"), slot)),
      WindowAction.BrowserWindowsListed([listed("3", PAGE), listed("9", PAGE)]),
    );

    expect(windowsOn(workspaceNamed(state, "1"))).toEqual([
      BROWSER("3"),
      BROWSER("9"),
    ]);
  });

  it("goes back beside its neighbors once a swap moved them", () => {
    const swapped = reduce(
      closedTwo(),
      WindowAction.OverviewToggled(),
      WindowAction.WorkspacesSwapped("1", "4"),
      WindowAction.OverviewToggled(),
    );
    const slot = nextReopenedOf(swapped)?.slot;
    if (slot === undefined) {
      throw new Error("nothing closed");
    }

    const state = reduce(
      swapped,
      WindowAction.ReopenStarted(Reopening.Browser(BROWSER("9"), slot)),
      WindowAction.BrowserWindowsListed([
        listed("1", PAGE),
        listed("3", PAGE),
        listed("9", PAGE),
      ]),
    );

    expect(windowsOn(workspaceNamed(state, "4"))).toEqual([
      BROWSER("1"),
      BROWSER("9"),
      BROWSER("3"),
    ]);
  });

  it("goes back beside its neighbors when a swap moves them as it reopens", () => {
    const slot = nextReopenedOf(closedTwo())?.slot;
    if (slot === undefined) {
      throw new Error("nothing closed");
    }

    const state = reduce(
      closedTwo(),
      WindowAction.ReopenStarted(Reopening.Browser(BROWSER("9"), slot)),
      WindowAction.OverviewToggled(),
      WindowAction.WorkspacesSwapped("1", "4"),
      WindowAction.OverviewToggled(),
      WindowAction.BrowserWindowsListed([
        listed("1", PAGE),
        listed("3", PAGE),
        listed("9", PAGE),
      ]),
    );

    expect(windowsOn(workspaceNamed(state, "4"))).toEqual([
      BROWSER("1"),
      BROWSER("9"),
      BROWSER("3"),
    ]);
  });

  it("does nothing on `reopen` while the overview is open", () => {
    expect(
      isShutInOverview({ overviewOpen: true }, WindowAction.WindowReopened()),
    ).toBe(true);
  });
});
