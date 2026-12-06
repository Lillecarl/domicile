import { typedAddress } from "@domicile-desktop/manganese-address/typed-address";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import type { ClientWindow } from "@domicile-desktop/sdk/desktop/windows";
import { logger } from "@domicile-desktop/sdk/logger";
import { SystemErrorKind } from "@domicile-desktop/sdk/system";
import type { WindowRequest } from "@domicile-desktop/sdk/window-state";
import { WindowRequestKind } from "@domicile-desktop/sdk/window-state";
import type { Display } from "@domicile-desktop/sdk-component-library/display-source";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type { FloatingRules } from "./floating/floating-rules";
import type { HandedDrag } from "./handed-drag";
import { followPresses } from "./handed-drag";
import { heldByAnAgent, openedForAnAgent } from "./held-by-an-agent";
import { pathArgument } from "./open-command";
import type { ClosedWindow } from "./recently-closed";
import { ClosedKind, REOPEN_WAIT_MS } from "./recently-closed";
import { reopened } from "./reopen";
import type { PlacedScreen } from "./screens/screen-toward";
import { tellUser } from "./tell-user";
import { useHeldTabs } from "./useHeldTabs";
import {
  appIdOf,
  appWindowId,
  BLANK_PAGE,
  browserIdOf,
  browserWindowId,
} from "./window";
import { windowChanges } from "./window-changes";
import { describedAction, describedChange } from "./window-log";
import { hearWindowRequests } from "./window-requests";
import type { WindowAction, WindowState } from "./window-state";
import {
  WindowAction as Action,
  activeIdOf,
  activeIsPrivate,
  closedIdsOf,
  isShutInOverview,
  killedIdsOf,
  NO_WINDOWS,
  reduceWindows,
  WindowActionKind,
  windowsInGroup,
} from "./window-state";

export type Windows = WindowState & {
  /**
   * Dispatches a desktop action from a key binding or the chrome.
   *
   * A single entry point keeps the key bindings a table of actions. It also
   * runs the side effects the reducer cannot, such as `exec` and `kill`.
   */
  act: (action: WindowAction) => void;
  /** The active window, floating or tiled. */
  activeId: string | undefined;
  /**
   * A client's move or resize of its window, from the press still held on
   * it, for the window's grab to run. Cleared when that press ends.
   */
  handed: HandedDrag | undefined;
};

const log = logger("windows");

/** No app runs in the background. One array, so the default never changes. */
const NO_BACKGROUND_APPS: readonly string[] = [];

/**
 * The desktop's windows and the actions that change them.
 *
 * Host events (clients appearing, closing, setting a cursor) and user commands
 * share one reducer. Client pixels never pass through the page: the `<app>`
 * element embeds the compositor's surface.
 *
 * @param displays - the desk the host described. `undefined` until it has
 *   described one.
 * @param floating - which client windows open floating, besides dialogs.
 * @param backgroundApps - the app ids whose app windows run in the
 *   background: they open hidden and hide when closed. See
 *   `WindowState.background`.
 */
export const useWindows = (
  domicile: Domicile,
  displays: readonly Display[] | undefined,
  floating: FloatingRules,
  backgroundApps: readonly string[] = NO_BACKGROUND_APPS,
): Windows => {
  const [state, dispatchUnlogged] = useReducer(reduceWindows, NO_WINDOWS);
  // Every action, so `domicile set-log-level debug shell` says what the desk
  // was asked to do and what it did. See `window-log.ts`.
  //
  // A window asking for the keyboard is asked as held when an agent's seat
  // holds it, whoever passed the request on: a client's, or a browser
  // window's page. That is every window the agent used, not only the one it
  // drives now, as its acts there may ask late.
  const dispatch = useCallback(
    (action: WindowAction) => {
      const asked =
        action.kind === WindowActionKind.FocusRequested
          ? Action.FocusRequested(
              action.id,
              heldByAnAgent(domicile.seats.list, action.id),
            )
          : action;
      log.debug(describedAction(asked));
      dispatchUnlogged(asked);
    },
    [domicile],
  );
  // The state as last drawn, for `act` to read without depending on it. A new
  // `act` would re-add every listener that runs commands.
  const drawn = useRef(state);
  // The closed windows `reopen` took, which `drawn` may still list.
  const taken = useRef(new WeakSet<ClosedWindow>());
  useLayoutEffect(() => {
    const changed = describedChange(drawn.current, state);
    if (changed !== undefined) {
      log.debug(changed);
    }
    drawn.current = state;
  }, [state]);

  // Side effects the reducer cannot perform: spawning processes, locking,
  // asking a client to close, and opening or closing browser windows. A client
  // window is removed when the host reports it closed, and a browser window
  // when the engine's list drops it. Keeping these as actions keeps the
  // reducer pure and the bindings one table.
  const act = useCallback(
    (action: WindowAction) => {
      dispatch(action);
      if (action.kind === WindowActionKind.DeskLocked) {
        domicile.session.lock();
      }
      if (action.kind === WindowActionKind.ScreenshotTaken) {
        takeScreenshot(domicile).catch((error: unknown) => {
          log.error("The screenshot was not taken", error);
        });
      }
      if (action.kind === WindowActionKind.TerminalOpened) {
        openTerminal(domicile);
      }
      if (action.kind === WindowActionKind.FileOpened) {
        // `xdg-open` picks the application from the user's MIME
        // associations; in a desktop it is `domicile open`.
        domicile.processes.launch(["xdg-open", pathArgument(action.path)]);
      }
      if (action.kind === WindowActionKind.AppLaunched) {
        launchApp(domicile, action.command);
      }
      if (action.kind === WindowActionKind.NewTabRun) {
        launchApp(domicile, ["domicile", ...action.args]);
      }
      if (action.kind === WindowActionKind.ClipboardSearched) {
        const url = clipboardUrl(domicile);
        if (url !== undefined) {
          openAsActive(domicile, drawn.current, url);
        }
      }
      if (action.kind === WindowActionKind.TabDropped) {
        // Dragged from the active window, since pressing a link focuses its
        // window.
        openAsActive(domicile, drawn.current, action.url);
      }
      if (action.kind === WindowActionKind.TabDuplicated) {
        openAgain(domicile, action.id);
      }
      if (action.kind === WindowActionKind.BrowserOpened) {
        openPage(domicile, action.src, action);
      }
      // A background app's window hides instead; the reducer hides it.
      if (action.kind === WindowActionKind.WindowClosed) {
        closeWindows(domicile, closedIdsOf(drawn.current, [action.id]));
      }
      // A `focus parent` selection closes whole, as in sway.
      if (
        action.kind === WindowActionKind.WindowKilled &&
        !isShutInOverview(drawn.current, action)
      ) {
        closeWindows(
          domicile,
          closedIdsOf(drawn.current, killedIdsOf(drawn.current)),
        );
      }
      // A kill on a named window closes it, not the focus.
      if (
        action.kind === WindowActionKind.WindowActedOn &&
        action.action.kind === WindowActionKind.WindowKilled
      ) {
        closeWindows(domicile, closedIdsOf(drawn.current, [action.id]));
      }
      if (
        action.kind === WindowActionKind.WindowReopened &&
        !isShutInOverview(drawn.current, action)
      ) {
        reopenFrom(domicile, dispatch, () => drawn.current, taken.current);
      }
      if (action.kind === WindowActionKind.GroupClosed) {
        closeWindows(
          domicile,
          closedIdsOf(
            drawn.current,
            windowsInGroup(drawn.current, action.group),
          ),
        );
      }
    },
    [domicile, dispatch],
  );

  // A tab strip a close held lets go once the pointer leaves it.
  useHeldTabs({ act: dispatch, workspaces: state.workspaces });

  // The host's last window list, diffed against the next. A ref, not
  // effect-local, so a re-run effect does not announce every window again.
  const listed = useRef<readonly ClientWindow[]>([]);

  useEffect(() => {
    const { browser, seats, windows } = domicile;
    // A client's size places only a window that opens floating; the engine's
    // pointer scaling uses it too.
    const windowsChanged = () => {
      const now = windows.list;
      for (const action of windowChanges(floating, listed.current, now)) {
        dispatch(action);
      }
      listed.current = now;
    };
    const focusChanged = () => {
      dispatch(Action.FocusChanged(windows.focused));
    };
    // Before the compositor's first word, `focused` says the chrome has the
    // keyboard, so a read is not that word. The word can come before this
    // listens, and is not repeated. The compositor lists the seats right after
    // it, and that list stays readable, so a list means the word was said.
    const focusRead = () => {
      dispatch(Action.FocusChanged(windows.focused, seats.list !== undefined));
    };
    // The compositor forwards the request without granting it;
    // `reduceWindows` decides.
    const focusRequested = (appId: string) => {
      dispatch(Action.FocusRequested(appWindowId(appId)));
    };
    // Every browser window, from the engine. After `domicile load-shell` it
    // holds the previous shell's windows. One a page opened is the agent's
    // whose seat holds that page's window.
    const browserWindowsChanged = () => {
      const listedBrowsers = browser.windows;
      if (listedBrowsers !== undefined) {
        dispatch(
          Action.BrowserWindowsListed(
            listedBrowsers.map((opened) =>
              openedForAnAgent(domicile.seats.list, opened),
            ),
            backgroundApps,
          ),
        );
      }
    };
    windowsChanged();
    focusRead();
    browserWindowsChanged();
    // `AppWindow` and `AppPopup` render each window's `frame`.
    windows.syncFrames();
    const stops = [
      // Rendered before the event returns, so the focus a window that opened
      // or closed moves is asked for before the engine lets the keys go.
      windows.on("change", () => {
        flushSync(windowsChanged);
      }),
      windows.on("focuschange", focusChanged),
      windows.on("focusrequest", focusRequested),
      browser.on("change", browserWindowsChanged),
    ];
    if (seats.list === undefined) {
      // Once: a later read could undo a newer choice of the shell's own.
      const stopSeats = seats.on("change", () => {
        stopSeats();
        focusRead();
      });
      stops.push(stopSeats);
    }
    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  }, [backgroundApps, domicile, floating, dispatch]);

  const [handed, setHanded] = useState<HandedDrag | undefined>(undefined);
  // Clients' requests, which the compositor reports without granting.
  useEffect(() => {
    const presses = followPresses(() => {
      setHanded(undefined);
    });
    const hearing = hearWindowRequests(domicile, (request) => {
      const action = actionFor(request);
      if (action !== undefined) {
        dispatch(action);
      }
      const press = presses.held();
      // A move asked for after the press ended has nothing left to drag.
      if (isADrag(request) && press !== undefined) {
        setHanded({
          press,
          resizes: request.kind === WindowRequestKind.Resize,
          window: appWindowId(request.appId),
        });
      }
    });
    return () => {
      hearing.stop();
      presses.stop();
    };
  }, [domicile, dispatch]);

  // A screen with no window to focus, such as an empty workspace, takes the
  // keyboard back for the page. No window asks for it there, and the window
  // the switch left would hear the keys typed after it.
  const active = activeIdOf(state);
  const windowHasKeyboard = state.focusedId !== undefined;
  useEffect(() => {
    if (active === undefined && windowHasKeyboard) {
      domicile.windows.focusShell();
    }
  }, [active, domicile, windowHasKeyboard]);

  // The desk the host described, which bounds where windows can go.
  useEffect(() => {
    if (displays !== undefined) {
      dispatch(Action.ScreensDescribed(placedOf(displays)));
    }
  }, [displays, dispatch]);

  return useMemo(
    () => ({
      ...state,
      act,
      activeId: activeIdOf(state),
      handed,
    }),
    [act, handed, state],
  );
};

/** Opens `url` in a new window, a private one when the active window is. */
const openAsActive = (
  domicile: Domicile,
  state: WindowState,
  url: string,
): void => {
  openPage(domicile, url, { isPrivate: activeIsPrivate(state) });
};

/**
 * Opens `url` in a new window: in `profile`, else a private one when
 * `isPrivate`, else in the profile its site opens in. A `partition` other than
 * `""` is storage of its own in `profile`.
 */
const openPage = (
  domicile: Domicile,
  url: string,
  {
    isPrivate,
    partition = "",
    profile,
  }: {
    isPrivate: boolean;
    partition?: string;
    profile?: string | undefined;
  },
): void => {
  if (profile !== undefined) {
    domicile.browser.open(url, {
      profile,
      ...(partition === "" ? {} : { partition }),
    });
  } else if (isPrivate) {
    domicile.browser.openPrivate(url);
  } else {
    domicile.browser.open(url);
  }
};

/** Opens browser window `id`'s page in a new window with the same storage. */
const openAgain = (domicile: Domicile, id: string): void => {
  const page = domicile.browser.windows?.find(
    (listed) => browserWindowId(listed.id) === id,
  );
  if (page?.profile === undefined) {
    throw new Error(`desktop: ${id} has no page in a profile to duplicate`);
  } else {
    openPage(domicile, page.url === "" ? BLANK_PAGE : page.url, page);
  }
};

/**
 * What a client's request does. Fullscreen uses the requested display when
 * named. Windows tile, so maximizing changes nothing, and nothing is ever
 * minimized. A move or resize is the window's grab's to run; see `handed`.
 */
const actionFor = (request: WindowRequest): WindowAction | undefined => {
  switch (request.kind) {
    case WindowRequestKind.Fullscreen:
      return Action.PageFullscreened(
        appWindowId(request.appId),
        true,
        request.display,
      );
    case WindowRequestKind.Unfullscreen:
      return Action.PageFullscreened(appWindowId(request.appId), false);
    case WindowRequestKind.Maximize:
    case WindowRequestKind.Unmaximize:
    case WindowRequestKind.Minimize:
    case WindowRequestKind.Move:
    case WindowRequestKind.Resize:
      return undefined;
  }
};

/** Whether a client asked the shell to drag its window from its press. */
const isADrag = (request: WindowRequest): boolean =>
  request.kind === WindowRequestKind.Move ||
  request.kind === WindowRequestKind.Resize;

/** The desk's displays as the screens the desktop is told of. */
const placedOf = (displays: readonly Display[]): readonly PlacedScreen[] =>
  displays.map(({ name, position, size }) => ({
    box: { height: size[1], width: size[0], x: position[0], y: position[1] },
    name,
  }));

/**
 * Launches the terminal the desk's config names. A desk that names none has
 * no terminal to open: Domicile has no default.
 */
const openTerminal = (domicile: Domicile) => {
  domicile.apps
    .terminal()
    .then((found) => {
      found.match({
        Err: (error) => {
          log.error("The terminal could not be found", error);
        },
        Ok: (terminal) => {
          terminal.match({
            None: () => {
              // biome-ignore lint/suspicious/noConsole: a binding with nothing to do
              console.warn(
                "No terminal to open: set `terminal` in the desk's config",
              );
            },
            Some: (argv) => domicile.processes.launch(argv),
          });
        },
      });
    })
    .catch((error: unknown) => {
      log.error("The terminal could not be found", error);
    });
};

/**
 * Takes a screenshot, telling the user of any failure but a dismissed dialog:
 * the dialog has closed by then, so it would look saved.
 */
const takeScreenshot = async (
  domicile: Pick<Domicile, "capture" | "dbus">,
): Promise<void> => {
  const taken = await domicile.capture.screenshot();
  await taken.match({
    Err: async (error) => {
      if (error.kind !== SystemErrorKind.Canceled) {
        log.error("The screenshot was not saved", error);
        await tellUser(domicile, {
          what: "Your screenshot wasn't saved",
          why: error.message,
        });
      }
    },
    // The PNG is under `$XDG_PICTURES_DIR/Screenshots/`, or on the
    // clipboard after Ctrl+C. A portal screenshot says nothing either.
    Ok: () => Promise.resolve(),
  });
};

/**
 * The copy on the clipboard as a site or a search URL, or `undefined` when the
 * clipboard holds no text.
 *
 * Reads the row's preview, which cuts long text short but not an address.
 */
const clipboardUrl = (
  domicile: Pick<Domicile, "clipboard">,
): string | undefined => {
  const current = domicile.clipboard.entries?.find((entry) => entry.current);
  return current === undefined ? undefined : typedAddress(current.preview)?.url;
};

/**
 * Brings back the newest closed window that can come back, as `reopen` does:
 * takes each off the list, and says where to put the one that comes. One the
 * engine kept nothing of, or whose app no desktop entry starts, is passed
 * over for the next. `state` gives the desk as last drawn; `taken` holds the
 * windows taken since, which it may not show yet, so two quick presses, or a
 * press while another passes one over, never take the same one.
 */
const reopenFrom = (
  domicile: Domicile,
  dispatch: (action: WindowAction) => void,
  state: () => WindowState,
  taken: WeakSet<ClosedWindow>,
) => {
  const first = state().closed.find((closed) => !taken.has(closed));
  if (first !== undefined) {
    taken.add(first);
    dispatch(Action.ReopenTaken(first));
    reopened(
      domicile,
      first,
      () => state().windows,
      (command) => {
        launchApp(domicile, command);
      },
    )
      .then((reopening) => {
        if (reopening === undefined) {
          log.info(`nothing to reopen of ${describedClosed(first)}; next`);
          reopenFrom(domicile, dispatch, state, taken);
        } else {
          dispatch(Action.ReopenStarted(reopening));
          setTimeout(() => {
            dispatch(Action.ReopenExpired(reopening));
          }, REOPEN_WAIT_MS);
        }
      })
      .catch((error: unknown) => {
        log.error(`reopening ${describedClosed(first)} failed`, error);
      });
  }
};

/**
 * Starts `command`: a launcher entry's, for the launcher and for `reopen`
 * starting a closed window's app again, or a tab rail control's `domicile`
 * command.
 */
const launchApp = (
  domicile: Pick<Domicile, "processes">,
  command: readonly string[],
) => {
  domicile.processes.launch(command);
};

/** A closed window, for the log. */
const describedClosed = (closed: ClosedWindow): string => {
  switch (closed.kind) {
    case ClosedKind.App:
      return `the closed window of ${closed.desktopId}`;
    case ClosedKind.Browser:
      return `closed browser window ${closed.windowId}`;
  }
};

/** Asks the compositor or the engine to close each window in `ids`. */
const closeWindows = (
  domicile: Pick<Domicile, "browser" | "windows">,
  ids: readonly string[],
) => {
  for (const id of ids) {
    const appId = appIdOf(id);
    if (appId !== undefined) {
      domicile.windows.close(appId);
    }
    const browser = browserIdOf(id);
    if (browser !== undefined) {
      domicile.browser.close(browser);
    }
  }
};
