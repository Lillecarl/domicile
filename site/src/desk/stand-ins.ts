// In a plain browser, manganese's `<webview>` and `<app>` are unknown
// elements that show nothing. On the homepage's desk each one gets a frame
// with a page of this site in it, and a webview answers what a browser window
// asks of it as a page that never fails, never zooms and has no history.

import {
  WEBVIEW_PAGE_CHANGE_EVENT,
  WEBVIEW_ZOOM_CHANGE_EVENT,
} from "@domicile-desktop/sdk/webview-element";

/** The page standing in for a terminal. */
export const TERMINAL = "/desk/app/terminal";

type Options = {
  /** The page standing in for each native app, by app id. */
  apps: Readonly<Record<string, string>>;
  /** The page a browser window shows, by its id: a webview's `window`. */
  pageOf: (window: string) => string | undefined;
};

/**
 * Stands in for every `<webview>` and `<app>` in `root`, now and as they
 * come; returns how to stop, and a promise of the moment no frame is still
 * loading its page.
 */
export const standInForWindows = (
  root: HTMLElement,
  { apps, pageOf }: Options,
): { stop: () => void; framesLoaded: () => Promise<void> } => {
  const loading = new Set<Element>();
  let waiting: (() => void)[] = [];
  const loaded = (frame: Element) => {
    loading.delete(frame);
    if (loading.size === 0) {
      for (const done of waiting) {
        done();
      }
      waiting = [];
    }
  };
  const loadingIn = (frame: Element) => {
    loading.add(frame);
    frame.addEventListener("load", () => loaded(frame), { once: true });
  };
  const showIn = (element: Element, asked: string | undefined) => {
    const shown = element.querySelector(":scope > iframe");
    if (asked === undefined) {
      if (shown !== null) {
        // A frame out of the document never loads.
        shown.remove();
        loaded(shown);
      }
    } else {
      const url = shownFor(asked);
      if (shown?.getAttribute("src") !== url) {
        const frame = shown ?? document.createElement("iframe");
        loadingIn(frame);
        frame.setAttribute("data-asked", asked);
        frame.setAttribute("src", url);
        // A chapter's video can go full screen.
        frame.setAttribute("allow", "fullscreen");
        frame.setAttribute("title", element.getAttribute("title") ?? "Window");
        frame.setAttribute(
          "style",
          "border:0;display:block;inline-size:100%;block-size:100%;background:transparent",
        );
        if (shown === null) {
          element.setAttribute(
            "style",
            `${element.getAttribute("style") ?? ""};display:block`,
          );
          element.append(frame);
        }
      }
    }
  };

  const frameFor = (element: Element) => {
    if (element.localName === "webview") {
      answerAsAView(element);
      showIn(
        element,
        element.getAttribute("src") ??
          pageOf(element.getAttribute("window") ?? ""),
      );
      // The window read its address before there was a page.
      element.dispatchEvent(new Event(WEBVIEW_PAGE_CHANGE_EVENT));
    } else if (element.localName === "app") {
      showIn(element, apps[element.getAttribute("app-id") ?? ""]);
    }
  };
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.removedNodes.length > 0) {
        // A window closed before its page loaded; one only moved keeps its.
        for (const frame of loading) {
          if (!root.contains(frame)) {
            loaded(frame);
          }
        }
      }
      if (record.type === "attributes" && record.target instanceof Element) {
        frameFor(record.target);
      }
      for (const added of record.addedNodes) {
        if (added instanceof Element) {
          frameFor(added);
          for (const inside of added.querySelectorAll("webview, app")) {
            frameFor(inside);
          }
        }
      }
    }
  });
  observer.observe(root, {
    attributeFilter: ["src", "app-id", "window"],
    childList: true,
    subtree: true,
  });
  for (const element of root.querySelectorAll("webview, app")) {
    frameFor(element);
  }
  return {
    framesLoaded: () =>
      loading.size === 0
        ? Promise.resolve()
        : new Promise((resolve) => {
            waiting = [...waiting, resolve];
          }),
    stop: () => {
      observer.disconnect();
    },
  };
};

/** Where another site's page is explained: it won't load in a frame. */
const ELSEWHERE = "/desk/elsewhere";

/**
 * What a frame shows for `url`: the page itself on this site, else why
 * another site's page won't open in here.
 */
const shownFor = (url: string): string => {
  const parsed = URL.parse(url, window.location.href);
  return parsed === null || parsed.origin === window.location.origin
    ? url
    : `${ELSEWHERE}?url=${encodeURIComponent(parsed.href)}`;
};

const ANSWERED = Symbol("answered");

/**
 * What a browser window reads of, and asks of, its webview (`HTMLWebViewElement`
 * in `@domicile-desktop/sdk`): a page that has loaded, never fails, never
 * zooms and has no history.
 */
const answerAsAView = (element: Element) => {
  const view = element as Element & Record<PropertyKey, unknown>;
  if (view[ANSWERED] === true) {
    return;
  }
  const quiet = () => undefined;
  const none = () => ({});
  const later =
    <T>(value: T) =>
    () =>
      Promise.resolve(value);
  Object.assign(view, {
    [ANSWERED]: true,
    askForLogin: later(null),
    blockAdsAndTrackers: "",
    blockAdsAndTrackersSetFor: "",
    blockedCount: 0,
    blockedPopups: () => [],
    canGoBack: false,
    canGoForward: false,
    clickMatch: later(false),
    contentHeight: 0,
    contentWidth: 0,
    countMatches: later(0),
    description: "",
    elementAt: later(null),
    elementFor: later(null),
    exitPageFullscreen: quiet,
    favicon: "",
    fillLogin: later(false),
    find: quiet,
    findActiveMatch: 0,
    findMatches: 0,
    frozen: false,
    goBack: quiet,
    goBackInNewWindow: quiet,
    goForward: quiet,
    goForwardInNewWindow: quiet,
    goToHistoryEntry: quiet,
    goToHistoryEntryInNewWindow: quiet,
    hiddenElements: none,
    hideElement: quiet,
    history: later({ back: [], forward: [] }),
    inspect: quiet,
    loading: false,
    loadProgress: 1,
    loginForm: later(null),
    mediaDevices: later({ cameras: [], microphones: [] }),
    nextMatchCount: later(0),
    openBlockedPopup: quiet,
    outline: quiet,
    outlines: () => ({ elements: [], matches: [], total: 0 }),
    pageFailure: "",
    pageFailureCanProceed: false,
    pageFailureError: "",
    pageFailureHttpStatus: 0,
    pageFailureUrl: "",
    pageFullscreen: false,
    pickHover: () => null,
    print: quiet,
    privacyProtections: none,
    privacyProtectionsSetFor: none,
    privacySite: "",
    proceedPastWarning: quiet,
    reload: () => {
      const frame = view.querySelector("iframe");
      frame?.setAttribute("src", frame.getAttribute("src") ?? "");
    },
    renderProcessExitCode: 0,
    renderProcessGone: "",
    rerender: quiet,
    security: "secure",
    setBlockAdsAndTrackers: quiet,
    setMediaDevice: later(undefined),
    setPrivacyProtection: quiet,
    setSitePermission: quiet,
    setZoom: quiet,
    showElement: quiet,
    sitePermissions: none,
    startPicking: quiet,
    stop: quiet,
    stopFinding: quiet,
    stopPicking: quiet,
    targetUrl: "",
    tooltip: "",
    tooltipX: 0,
    tooltipY: 0,
    wakeLock: false,
    zoom: 1,
  });
  Object.defineProperty(view, "url", {
    get: () => view.querySelector("iframe")?.getAttribute("data-asked") ?? "",
  });
  // The window read the zoom before this answered it.
  view.dispatchEvent(new Event(WEBVIEW_ZOOM_CHANGE_EVENT));
};
