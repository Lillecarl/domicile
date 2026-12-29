/// <reference types="@domicile-desktop/sdk-react/elements" />

// The windows on the desk and which has the keyboard, for a shell to draw.

import type { AppFocusReleaseRequest } from "@domicile-desktop/sdk/app-element";
import { APP_FOCUS_RELEASE_REQUESTED_EVENT } from "@domicile-desktop/sdk/app-element";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import {
  WEBVIEW_FOCUS_REQUEST_EVENT,
  WEBVIEW_GUEST_FOCUS_EVENT,
} from "@domicile-desktop/sdk/webview-element";
import { useAppNames } from "@domicile-desktop/sdk-component-library/useAppNames";
import { useDomicile } from "@domicile-desktop/sdk-react/domicile-provider";
import { useLocked } from "@domicile-desktop/sdk-react/session";
import { useWindows } from "@domicile-desktop/sdk-react/windows";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";

import { useBrowserWindows } from "./browser-lists";
import type { OpenWindow } from "./open-window";
import {
  appWindowId,
  openWindows,
  pageWindowId,
  WindowKind,
} from "./open-window";
import { used, withListed } from "./recent";

export type Desk = {
  /** Every window, in the order they opened. */
  windows: readonly OpenWindow[];
  /** The window the user is in. It stays while a panel has the keyboard. */
  active: OpenWindow | undefined;
  /** Every window's id, the last used first. */
  recent: readonly string[];
  /** Give window `id` the keyboard. */
  activate: (id: string) => void;
  close: (id: string) => void;
  /** Take the keyboard for a panel, until the returned function is called. */
  borrowKeyboard: () => () => void;
};

type Policy = {
  /** Whether a window that just opened takes the keyboard. */
  takes?: ((window: OpenWindow) => boolean) | undefined;
  /** Which of the windows left takes it when the active one closes. */
  next?:
    | ((recent: readonly OpenWindow[]) => OpenWindow | undefined)
    | undefined;
  /** A window asked for the keyboard, such as from a notification. */
  onAsked?: ((id: string) => void) | undefined;
};

const DeskContext = createContext<Desk | undefined>(undefined);

export const DeskProvider = DeskContext.Provider;

/** The {@link Desk} the shell provides. */
export const useDesk = (): Desk => {
  const desk = useContext(DeskContext);
  if (desk === undefined) {
    throw new Error("useDesk: no DeskProvider above");
  } else {
    return desk;
  }
};

/**
 * The desk's windows and keyboard, for the shell's root to provide. Each
 * window's frame carries its id as `data-window`.
 */
export const useDeskState = ({
  next = firstOf,
  onAsked,
  takes = isTheUsers,
}: Policy = {}): Desk => {
  const domicile = useDomicile();
  const listed = useListedWindows(domicile);
  const ids = listed.map(({ id }) => id);

  const [order, setOrder] = useState<readonly string[]>([]);
  const ordered = withListed(order, ids);
  if (ordered !== order) {
    setOrder(ordered);
  }
  const [recent, setRecent] = useState<readonly string[]>([]);
  const recentNow = withListed(recent, ids);
  if (recentNow !== recent) {
    setRecent(recentNow);
  }
  const [activeId, setActiveId] = useState<string | undefined>(undefined);

  const windows = useMemo(
    () =>
      listed.toSorted((a, b) => ordered.indexOf(a.id) - ordered.indexOf(b.id)),
    [listed, ordered],
  );
  const active = windows.find(({ id }) => id === activeId);

  const entered = useCallback((id: string) => {
    setActiveId(id);
    setRecent((was) => used(was, id));
  }, []);

  // The page or view that last had the keyboard in each browser window.
  const lastPages = useRef<ReadonlyMap<string, string>>(new Map());
  const pageReached = useCallback(({ id, ref }: PageElement) => {
    lastPages.current = new Map([...lastPages.current, [id, ref]]);
  }, []);

  const current = useRef(windows);
  current.current = windows;
  const activate = useCallback(
    (id: string) => {
      const window = current.current.find((each) => each.id === id);
      if (window !== undefined) {
        entered(id);
        giveKeyboard(domicile, window, lastPages.current.get(id));
      }
    },
    [domicile, entered],
  );
  const close = useCallback(
    (id: string) => {
      const window = current.current.find((each) => each.id === id);
      if (window?.kind === WindowKind.App) {
        domicile.windows.close(window.ref);
      } else if (window !== undefined) {
        domicile.browser.close(window.ref);
      }
    },
    [domicile],
  );

  const activeNow = useRef(activeId);
  activeNow.current = activeId;
  const borrowKeyboard = useCallback(() => {
    leavePage();
    domicile.windows.focusShell();
    return () => {
      if (activeNow.current !== undefined) {
        activate(activeNow.current);
      }
    };
  }, [activate, domicile]);

  /** A panel being typed in keeps the keyboard, and gives it to `id` after. */
  const goOnTo = (id: string) => {
    if (isTypingInPanel()) {
      entered(id);
    } else {
      activate(id);
    }
  };
  const opened = useEffectEvent((window: OpenWindow) => {
    if (takes(window)) {
      goOnTo(window.id);
    }
  });
  const left = useEffectEvent(() => {
    const following = next(
      recentNow.flatMap((id) => windows.filter((window) => window.id === id)),
    );
    if (following === undefined) {
      setActiveId(undefined);
      domicile.windows.focusShell();
    } else {
      goOnTo(following.id);
    }
  });
  useOpenings(domicile, windows, opened);
  useEffect(() => {
    if (activeId !== undefined && !windows.some(({ id }) => id === activeId)) {
      left();
    }
  }, [activeId, windows]);

  const asked = useEffectEvent((id: string) => {
    (onAsked ?? activate)(id);
  });
  const viewAsked = useEffectEvent((view: PageElement) => {
    pageReached(view);
    // Its window may have just been left, so it is not raised.
    if (view.id === activeId && !isTypingInPanel()) {
      view.element.focus();
    }
  });
  useKeyboardMoves(domicile, {
    onAsked: asked,
    onEntered: entered,
    onPageReached: pageReached,
    onViewAsked: viewAsked,
  });

  // The lock screen had the keyboard.
  const locked = useLocked() === true;
  const unlocked = useEffectEvent(() => {
    if (activeId !== undefined) {
      activate(activeId);
    }
  });
  useEffect(() => {
    if (!locked) {
      unlocked();
    }
  }, [locked]);

  return useMemo(
    () => ({
      activate,
      active,
      borrowKeyboard,
      close,
      recent: recentNow,
      windows,
    }),
    [activate, active, borrowKeyboard, close, recentNow, windows],
  );
};

/** Keeps the keyboard with the shell while `open`. */
export const useKeyboardWhile = (open: boolean): void => {
  const { borrowKeyboard } = useDesk();
  useEffect(
    () => (open ? borrowKeyboard() : undefined),
    [borrowKeyboard, open],
  );
};

const firstOf = (recent: readonly OpenWindow[]): OpenWindow | undefined =>
  recent[0];

const isTheUsers = ({ agent }: OpenWindow): boolean => !agent;

const useListedWindows = (domicile: Domicile): readonly OpenWindow[] => {
  const apps = useWindows();
  const pages = useBrowserWindows();
  const named = useAppNames(domicile, [
    ...apps.map(({ desktopId }) => desktopId),
    ...(pages ?? []).map(({ appId }) => appId),
  ]);
  return useMemo(
    () => openWindows(apps, pages ?? [], named),
    [apps, named, pages],
  );
};

/** How long the compositor takes to tell a page of the running windows. */
const LISTED_WITHIN_MS = 1000;

/**
 * Calls `onOpened` for each window that opens. A page that just loaded is told
 * of the running windows first, and those did not open just now: applications
 * until the compositor says who has the keyboard, and browser windows in their
 * first list.
 */
const useOpenings = (
  domicile: Domicile,
  windows: readonly OpenWindow[],
  onOpened: (window: OpenWindow) => void,
): void => {
  const known = useRef<ReadonlySet<string>>(new Set());
  // The applications that were running, once the compositor has told of all.
  const [running, setRunning] = useState<ReadonlySet<string> | undefined>(
    undefined,
  );
  const pagesListed = useRef(false);
  const opened = useEffectEvent(onOpened);
  useEffect(() => {
    const listed = () => {
      setRunning(
        (was) =>
          was ??
          new Set(domicile.windows.list.map(({ appId }) => appWindowId(appId))),
      );
    };
    // An empty desk, where nothing has the keyboard, may never say so.
    const late = setTimeout(() => {
      listed();
    }, LISTED_WITHIN_MS);
    const stop = domicile.windows.on("focuschange", listed);
    return () => {
      clearTimeout(late);
      stop();
    };
  }, [domicile]);
  useEffect(() => {
    const was = known.current;
    known.current = new Set(windows.map(({ id }) => id));
    const pagesWereListed = pagesListed.current;
    pagesListed.current = domicile.browser.windows !== undefined;
    for (const window of windows) {
      const old =
        window.kind === WindowKind.App
          ? (running?.has(window.id) ?? true)
          : !pagesWereListed;
      if (!was.has(window.id) && !old) {
        opened(window);
      }
    }
  }, [domicile, running, windows]);
};

type KeyboardMoves = {
  onEntered: (id: string) => void;
  /** A page or view has the keyboard. */
  onPageReached: (page: PageElement) => void;
  onAsked: (id: string) => void;
  onViewAsked: (view: PageElement) => void;
};

/** Hears the keyboard move by a click, and windows ask for it. */
const useKeyboardMoves = (
  domicile: Domicile,
  { onAsked, onEntered, onPageReached, onViewAsked }: KeyboardMoves,
): void => {
  const asked = useEffectEvent(onAsked);
  const viewAsked = useEffectEvent(onViewAsked);
  useEffect(() => {
    const moved = () => {
      const { focused } = domicile.windows;
      const page = pageIn(domicile, document.activeElement);
      if (focused !== undefined) {
        onEntered(appWindowId(focused));
      } else if (page !== undefined) {
        onEntered(page.id);
      }
    };
    const pageEntered = (event: Event) => {
      const page = pageIn(domicile, event.target);
      if (page !== undefined) {
        onPageReached(page);
        onEntered(page.id);
      }
    };
    const pageAsked = (event: Event) => {
      const page = pageIn(domicile, event.target);
      if (page?.isView === true) {
        viewAsked(page);
      } else if (page !== undefined) {
        asked(page.id);
      }
    };
    const stops = [
      domicile.windows.on("focuschange", moved),
      domicile.windows.on("focusrequest", (appId) => {
        asked(appWindowId(appId));
      }),
    ];
    // Captured, so a shell's own handlers can stop them.
    document.addEventListener("focusin", pageEntered, true);
    document.addEventListener(WEBVIEW_GUEST_FOCUS_EVENT, pageEntered, true);
    document.addEventListener(WEBVIEW_FOCUS_REQUEST_EVENT, pageAsked, true);
    document.addEventListener(APP_FOCUS_RELEASE_REQUESTED_EVENT, keepInFrame);
    return () => {
      for (const stop of stops) {
        stop();
      }
      document.removeEventListener("focusin", pageEntered, true);
      document.removeEventListener(
        WEBVIEW_GUEST_FOCUS_EVENT,
        pageEntered,
        true,
      );
      document.removeEventListener(
        WEBVIEW_FOCUS_REQUEST_EVENT,
        pageAsked,
        true,
      );
      document.removeEventListener(
        APP_FOCUS_RELEASE_REQUESTED_EVENT,
        keepInFrame,
      );
    };
  }, [domicile, onEntered, onPageReached]);
};

/** A press on an application's own frame leaves the keyboard in it. */
const keepInFrame = (event: CustomEvent<AppFocusReleaseRequest>): void => {
  const { pressed } = event.detail;
  if (
    pressed instanceof Element &&
    pressed.closest('[data-window^="app:"]') !== null
  ) {
    event.preventDefault();
  }
};

/** A browser window's page, or a view its app lays over it. */
type PageElement = {
  element: HTMLElement;
  /** The {@link OpenWindow.id} of the window it is in. */
  id: string;
  isView: boolean;
  /** What the engine calls it. */
  ref: string;
};

/** The page or view `target` is, if any. */
const pageIn = (
  domicile: Domicile,
  target: EventTarget | null,
): PageElement | undefined => {
  if (target instanceof HTMLElement && target.localName === "webview") {
    const ref = target.getAttribute("window");
    const parent = domicile.browser.views?.find(({ id }) => id === ref)?.parent;
    return ref === null
      ? undefined
      : {
          element: target,
          id: pageWindowId(parent ?? ref),
          isView: parent !== undefined,
          ref,
        };
  } else {
    return undefined;
  }
};

/** What the user types in, outside a window. A bar's buttons are not. */
const TYPED_IN =
  'input:not([type="range"]), textarea, [role="dialog"] *, [role="alertdialog"] *';

const isTypingInPanel = (): boolean =>
  document.activeElement?.matches(TYPED_IN) === true &&
  document.activeElement.closest("[data-window]") === null;

/** `lastPage` is the page or view of `window` that had the keyboard last. */
const giveKeyboard = (
  domicile: Domicile,
  window: OpenWindow,
  lastPage: string | undefined,
): void => {
  switch (window.kind) {
    case WindowKind.App: {
      leavePage();
      domicile.windows.focus(window.ref);
      break;
    }
    case WindowKind.Page: {
      domicile.windows.focusShell();
      const frame = document.querySelector(`[data-window="${window.id}"]`);
      if (frame?.contains(document.activeElement) !== true) {
        const view = domicile.browser.views?.find(
          ({ id, isHidden, parent }) =>
            id === lastPage && parent === window.ref && !isHidden,
        );
        frame
          ?.querySelector<HTMLElement>(
            `webview[window="${view?.id ?? window.ref}"]`,
          )
          ?.focus();
      }
      break;
    }
  }
};

/** A page keeps its keys until its `<webview>` is blurred. */
const leavePage = (): void => {
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
};
