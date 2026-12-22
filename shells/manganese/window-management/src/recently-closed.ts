// The windows closed lately, newest first, for `reopen` to bring back: a
// browser window with its history, which the engine keeps, and a client's
// window by starting its app again. Each goes back to the workspace and the
// slot it closed from, a browser window with its address bar shown or hidden
// as it was.

import type { Neighbor } from "./tree/neighbor";
import { neighborOf } from "./tree/neighbor";
import { windowsOf } from "./tree/tiling";
import type { ShellWindow } from "./window";
import { browserIdOf, WindowKind } from "./window";
import type { Workspace } from "./workspace";

/** How many closed windows `reopen` can bring back. */
export const MOST_REMEMBERED = 25;

/**
 * How long a reopened window is waited for before `reopen` stops: an app
 * that only raises the window it has, or fails to start, opens none.
 */
export const REOPEN_WAIT_MS = 30_000;

/** Where a closed window was. */
export type Slot = {
  /** Its workspace, or `undefined` for one on none, as in the scratchpad. */
  workspace: string | undefined;
  /** The tiled node it sat beside, or `undefined` for none or a float. */
  neighbor: Neighbor | undefined;
};

/**
 * A closed browser window's address bar, for the reopened one: its record's
 * `appStart` and `barHiddenAt`. The engine lists only the address the page is
 * restored at, which can be off the origin the bar was hidden at.
 */
export type BarAsClosed = {
  appStart: string | undefined;
  barHiddenAt: string | undefined;
};

/** A browser window's bar, shown. */
const SHOWN: BarAsClosed = { appStart: undefined, barHiddenAt: undefined };

/** Which kind of window a {@link ClosedWindow} or {@link Reopening} is. */
export enum ClosedKind {
  App,
  Browser,
}

export const ClosedWindow = {
  /** A client's window, which its app's desktop entry starts again. */
  App: (desktopId: string, slot: Slot) => ({
    desktopId,
    kind: ClosedKind.App as const,
    slot,
  }),
  /**
   * A browser window, by the engine's id, which the engine restores, and
   * its address bar.
   */
  Browser: (windowId: string, slot: Slot, bar: BarAsClosed = SHOWN) => ({
    bar,
    kind: ClosedKind.Browser as const,
    slot,
    windowId,
  }),
};

export type ClosedWindow = ReturnType<
  (typeof ClosedWindow)[keyof typeof ClosedWindow]
>;

/**
 * A window on its way back. `began` is its slot when the wait began, by
 * which `ReopenExpired` finds the wait: `slot` changes when a swap moves its
 * workspace's windows, and `open` as other waits end.
 */
export const Reopening = {
  /**
   * A client's window on its way: the next window with `desktopId` that is
   * not one of `open`, the windows of that app already open.
   */
  App: (desktopId: string, slot: Slot, open: readonly string[]) => ({
    began: slot,
    desktopId,
    kind: ClosedKind.App as const,
    open,
    slot,
  }),
  /**
   * A restored browser window, by the shell's id, once it is listed. `bar`
   * is its address bar as it was when it closed.
   */
  Browser: (id: string, slot: Slot, bar: BarAsClosed = SHOWN) => ({
    bar,
    began: slot,
    id,
    kind: ClosedKind.Browser as const,
    slot,
  }),
};

export type Reopening = ReturnType<(typeof Reopening)[keyof typeof Reopening]>;

/**
 * `window` as `reopen` would bring it back from `workspace`, the one it
 * closed from, or `undefined` for one it can't: a private window, which
 * leaves nothing behind; an extension's popup window, which closes with its
 * one tab; a dialog, which its app opens; and a client with no desktop id,
 * which nothing can start again.
 */
export const closedWindowOf = (
  window: ShellWindow,
  workspace: Workspace | undefined,
): ClosedWindow | undefined => {
  switch (window.kind) {
    case WindowKind.App: {
      return window.desktopId === "" || window.opener !== undefined
        ? undefined
        : ClosedWindow.App(window.desktopId, slotOn(workspace, window.id));
    }
    case WindowKind.Browser: {
      return window.isPrivate || window.popupWindow !== undefined
        ? undefined
        : ClosedWindow.Browser(
            engineIdOf(window.id),
            slotOn(workspace, window.id),
            { appStart: window.appStart, barHiddenAt: window.barHiddenAt },
          );
    }
  }
};

/** `closed`, newest first, with `window` added, up to the most it keeps. */
export const remembered = (
  closed: readonly ClosedWindow[],
  window: ClosedWindow,
): readonly ClosedWindow[] => [window, ...closed].slice(0, MOST_REMEMBERED);

/** The id of the window `reopening` waits for, once it is among `windows`. */
export const reopenedIn = (
  reopening: Reopening,
  windows: readonly ShellWindow[],
): string | undefined => {
  switch (reopening.kind) {
    case ClosedKind.App: {
      return windows.find(
        (window) =>
          window.kind === WindowKind.App &&
          window.desktopId === reopening.desktopId &&
          !reopening.open.includes(window.id),
      )?.id;
    }
    case ClosedKind.Browser: {
      return windows.find(({ id }) => id === reopening.id)?.id;
    }
  }
};

/**
 * `reopening`, waiting on, now that window `id` came back for another wait:
 * a client's wait counts it among the app's windows already open.
 */
export const passedOver = (reopening: Reopening, id: string): Reopening => {
  switch (reopening.kind) {
    case ClosedKind.App: {
      return { ...reopening, open: [...reopening.open, id] };
    }
    case ClosedKind.Browser: {
      return reopening;
    }
  }
};

/** The engine's id behind browser window `id`. */
const engineIdOf = (id: string): string => {
  const engineId = browserIdOf(id);
  if (engineId === undefined) {
    throw new Error(`recently closed: ${id} is no browser window`);
  } else {
    return engineId;
  }
};

/** Where window `id` is on `workspace`. */
const slotOn = (workspace: Workspace | undefined, id: string): Slot => {
  const tiling = workspace?.tiling;
  return {
    neighbor:
      tiling?.root === undefined || !windowsOf(tiling).includes(id)
        ? undefined
        : neighborOf(tiling.root, id),
    workspace: workspace?.name,
  };
};
