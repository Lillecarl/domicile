import { afterEach, describe, expect, it, mock, setSystemTime } from "bun:test";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import type { DomicilePointedElement } from "@domicile-desktop/sdk/domicile-host";
import { FakeDesktop } from "@domicile-desktop/sdk/fake-desktop";
import {
  WEBVIEW_CONTEXT_MENU_EVENT,
  WEBVIEW_DEVICE_REQUEST_EVENT,
  WEBVIEW_DEVICE_REQUEST_WITHDRAWN_EVENT,
  WEBVIEW_DIALOG_EVENT,
  WEBVIEW_DIALOG_WITHDRAWN_EVENT,
  WEBVIEW_EXTERNAL_APP_EVENT,
  WEBVIEW_EXTERNAL_APP_WITHDRAWN_EVENT,
  WEBVIEW_FILE_CHOOSER_EVENT,
  WEBVIEW_FIND_CHANGE_EVENT,
  WEBVIEW_FOCUS_REQUEST_EVENT,
  WEBVIEW_GUEST_FOCUS_EVENT,
  WEBVIEW_GUEST_KEYDOWN_EVENT,
  WEBVIEW_GUEST_KEYUP_EVENT,
  WEBVIEW_HISTORY_CHANGE_EVENT,
  WEBVIEW_IDENTITY_EVENT,
  WEBVIEW_LOAD_PROGRESS_CHANGE_EVENT,
  WEBVIEW_LOADING_CHANGE_EVENT,
  WEBVIEW_PAGE_CHANGE_EVENT,
  WEBVIEW_PAGE_FAILURE_CHANGE_EVENT,
  WEBVIEW_PAGE_FULLSCREEN_CHANGE_EVENT,
  WEBVIEW_PERMISSION_REQUEST_EVENT,
  WEBVIEW_PICKER_EVENT,
  WEBVIEW_PROMPT_EVENT,
  WEBVIEW_PROMPT_WITHDRAWN_EVENT,
  WEBVIEW_RENDER_PROCESS_CHANGE_EVENT,
  WEBVIEW_SIGN_IN_EVENT,
  WEBVIEW_SIGN_IN_WITHDRAWN_EVENT,
  WEBVIEW_SITE_PERMISSIONS_CHANGE_EVENT,
  WEBVIEW_SITE_PRIVACY_CHANGE_EVENT,
  WEBVIEW_TARGET_URL_CHANGE_EVENT,
  WEBVIEW_ZOOM_CHANGE_EVENT,
  WEBVIEW_ZOOM_OUT_REQUEST_EVENT,
} from "@domicile-desktop/sdk/webview-element";
import { PopupBoundary } from "@domicile-desktop/sdk-component-library/PopupBoundary";
import {
  fakeDesktop,
  installedApp,
} from "@domicile-desktop/system-apps/fake-desktop";
import { spyOnConsoleError } from "@domicile-desktop/test-support/console-error";
import { loadEmittedStylesheet } from "@domicile-desktop/test-support/emitted-stylesheet";
import {
  onElement,
  patchElements,
} from "@domicile-desktop/test-support/patch-elements";
import {
  drawAt,
  drawPopups,
  popupLeft,
  undrawPopups,
} from "@domicile-desktop/test-support/popup-layout";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  waitForElementToBeRemoved,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { useState } from "react";
import { css } from "../styled-system/css";
import { BrowserWindow } from "./BrowserWindow";
import { CROSSING } from "./placement";
import { recordedSettles } from "./recorded-settles.fixture";
import { SlidingScreen } from "./sliding-screen";

/** A desktop whose system calls these tests never answer. */
const fakeDesk = new FakeDesktop().domicile;

const silentDomicile: Domicile = {
  ...fakeDesk,
  windows: {
    ...fakeDesk.windows,
    focus: () => undefined,
    focusShell: () => undefined,
  },
};

/** Records the window's host calls, in order. */
const recordingDomicile = (calls: string[]): Domicile => ({
  ...silentDomicile,
  windows: {
    ...silentDomicile.windows,
    focusShell: () => {
      calls.push("focusShell");
    },
  },
});

/** Presses `answer` to a question once it could be read; see `useUnread`. */
const pressOnceRead = async (answer: HTMLElement): Promise<void> => {
  setSystemTime(Date.now() + 500);
  await userEvent.click(answer);
  setSystemTime();
};

const view = (container: HTMLElement): HTMLWebViewElement => {
  const element = container.querySelector("webview");
  if (element === null) {
    throw new Error("test: the browser window rendered no view");
  } else {
    return element;
  }
};

const address = (): HTMLInputElement =>
  screen.getByRole("combobox", { name: "Address" });

const browser = (): HTMLElement =>
  screen.getByRole("region", { name: "Browser" });

const control = (name: string): HTMLElement =>
  screen.getByRole("button", { name });

/**
 * Fires a history change with the given back/forward availability.
 *
 * Uses `defineProperties` because the properties are readonly on the real
 * element.
 */
const historyReaches = (
  element: HTMLWebViewElement,
  canGoBack: boolean,
  canGoForward: boolean,
): void => {
  Object.defineProperties(element, {
    canGoBack: { configurable: true, value: canGoBack },
    canGoForward: { configurable: true, value: canGoForward },
  });
  fireEvent(element, new Event(WEBVIEW_HISTORY_CHANGE_EVENT));
};

/** Fires a loading change with the given state. */
const loads = (element: HTMLWebViewElement, loading: boolean): void => {
  Object.defineProperty(element, "loading", {
    configurable: true,
    value: loading,
  });
  fireEvent(element, new Event(WEBVIEW_LOADING_CHANGE_EVENT));
};

/** Fires a load progress change with the given progress. */
const progresses = (element: HTMLWebViewElement, progress: number): void => {
  Object.defineProperty(element, "loadProgress", {
    configurable: true,
    value: progress,
  });
  fireEvent(element, new Event(WEBVIEW_LOAD_PROGRESS_CHANGE_EVENT));
};

/**
 * Fires a file chooser request, recording each answer in `answers`. It bubbles,
 * as the engine's does, and is cancelable
 * because taking it calls `preventDefault()`.
 */
const asksForAFile = (element: HTMLWebViewElement, answers: string[]): void => {
  fireEvent(
    element,
    Object.assign(
      new Event(WEBVIEW_FILE_CHOOSER_EVENT, {
        bubbles: true,
        cancelable: true,
      }),
      {
        accept: [],
        cancel: () => {
          answers.push("cancel");
        },
        choose: (paths: readonly string[]) => {
          answers.push(`choose ${paths.join(",")}`);
        },
        home: "/home/someone",
        mode: "open",
        suggestedName: "",
      },
    ),
  );
};

/** The file picker's input. */
const pickerBox = (): HTMLElement =>
  screen.getByRole("combobox", { name: "Filter or go to a path" });

/**
 * Fires a page change with the given URL and security state.
 *
 * Uses `defineProperties` because both are readonly on the real element.
 */
const shows = (
  element: HTMLWebViewElement,
  url: string,
  security: string,
): void => {
  Object.defineProperties(element, {
    security: { configurable: true, value: security },
    url: { configurable: true, value: url },
  });
  fireEvent(element, new Event(WEBVIEW_PAGE_CHANGE_EVENT));
};

/** Fires a change of the link under the pointer. */
const hovers = (element: HTMLWebViewElement, url: string): void => {
  Object.defineProperty(element, "targetUrl", {
    configurable: true,
    value: url,
  });
  fireEvent(element, new Event(WEBVIEW_TARGET_URL_CHANGE_EVENT));
};

/**
 * Makes `setZoom` behave like the engine's: it sets `zoom` and fires a zoom
 * change. Returns every requested factor, in order.
 */
const zoomable = (element: HTMLWebViewElement, factor: number): number[] => {
  const asked: number[] = [];
  const answer = (next: number) => {
    Object.defineProperty(element, "zoom", { configurable: true, value: next });
    fireEvent(element, new Event(WEBVIEW_ZOOM_CHANGE_EVENT));
  };
  element.setZoom = (next: number) => {
    asked.push(next);
    answer(next);
  };
  answer(factor);
  return asked;
};

/** Fires a chord the guest page did not handle, as the engine forwards it. */
const guestPresses = (
  element: HTMLWebViewElement,
  init: KeyboardEventInit,
): void => {
  fireEvent(
    element,
    new KeyboardEvent(WEBVIEW_GUEST_KEYDOWN_EVENT, { bubbles: true, ...init }),
  );
};

/**
 * Records `find` and `stopFinding` calls, in order. Starts with no matches, as
 * the engine's element does.
 */
const findable = (element: HTMLWebViewElement): string[] => {
  const calls: string[] = [];
  finds(element, 0, 0);
  element.find = (text: string, backward = false) => {
    calls.push(backward ? `find ${text} backward` : `find ${text}`);
  };
  element.stopFinding = () => {
    calls.push("stop");
  };
  return calls;
};

/**
 * Fires a find result. Uses `defineProperties` because both are readonly on
 * the real element.
 */
const finds = (
  element: HTMLWebViewElement,
  matches: number,
  activeMatch: number,
): void => {
  Object.defineProperties(element, {
    findActiveMatch: { configurable: true, value: activeMatch },
    findMatches: { configurable: true, value: matches },
  });
  fireEvent(element, new Event(WEBVIEW_FIND_CHANGE_EVENT));
};

/** The find bar's input. */
const findBox = (): HTMLElement =>
  screen.getByRole("searchbox", { name: "Find in page" });

/**
 * Fires the engine's context menu event on `element` with what was under the
 * click. Returns the actions the window runs on it, in order.
 */
const asksForAMenu = (
  element: HTMLWebViewElement,
  under: Partial<DomicileContextMenuEvent>,
  ran: string[] = [],
): string[] => {
  fireEvent(
    element,
    Object.assign(new Event(WEBVIEW_CONTEXT_MENU_EVENT), {
      canCopy: false,
      canCut: false,
      canDelete: false,
      canPaste: false,
      canPictureInPicture: false,
      canRedo: false,
      canSelectAll: false,
      canUndo: false,
      extensionItems: "[]",
      hasImageContents: false,
      inPictureInPicture: false,
      isEditable: false,
      linkText: "",
      linkUrl: "",
      mediaType: "none",
      misspelledWord: "",
      replaceMisspelling: (word: string) => {
        ran.push(`replace with ${word}`);
      },
      run: (action: string) => {
        ran.push(action);
      },
      runExtensionItem: (item: number) => {
        ran.push(`extension item ${item}`);
      },
      selectionText: "",
      spellingSuggestions: [],
      srcUrl: "",
      x: 10,
      y: 20,
      ...under,
    }),
  );
  return ran;
};

/**
 * Adds the package's stylesheet for the tests of the enclosing `describe`.
 *
 * Only tests that read a style take it. With it, role queries and `userEvent`
 * resolve each element's style against all of it, which is slow.
 */
const usesStylesheet = () => {
  loadEmittedStylesheet(
    document,
    new URL("../styled-system/styles.css", import.meta.url),
  );
};

/** An arbitrary on-screen box. */
const ON_SCREEN = { height: 800, width: 1200, x: 0, y: 32 };

/** The box spanning title bar and contents. */
const FRAME = { height: 830, width: 1200, x: 0, y: 2 };

/** Drops the page description; `usePageDescription` has its own tests. */
const noDescription = () => undefined;

/** Drops the page icon; `usePageIcon`'s cases are in `Shell.test.tsx`. */
const noIcon = () => undefined;

/** Drops the page's fullscreen; `usePageFullscreen` has its own tests. */
const noFullscreen = () => undefined;

const nothingEnded = () => {
  // No test here needs the callback.
};

describe("BrowserWindow", () => {
  // A float hanging off its screen would slide into view beside its
  // workspace.
  it("clips itself to its workspace while a switch slides it", () => {
    render(
      <SlidingScreen value={{ height: 1000, width: 1280, x: 0, y: 0 }}>
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="leaving-to-start"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />
      </SlidingScreen>,
    );

    expect(browser().style.clip).toBe("rect(-32px, 1280px, 968px, 0px)");
  });

  describe("its corners", () => {
    usesStylesheet();

    it("rounds its bottom corners, and clips the page to them", () => {
      render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      const style = globalThis.getComputedStyle(browser());

      expect(style.borderEndStartRadius).not.toBe("");
      expect(style.borderEndEndRadius).not.toBe("");
      // A radius clips the view only if overflow is hidden.
      expect(style.overflow).toBe("hidden");
    });

    it("squares its corners and drops its edge while it fills the screen", () => {
      render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      const style = globalThis.getComputedStyle(browser());

      expect(style.borderEndStartRadius).toBe("");
      expect(style.borderEndEndRadius).toBe("");
      // No edge at the screen border.
      expect(style.borderTopWidth).not.toBe("1px");
    });
  });

  it("leaves its frame the resting color even while it is focused", () => {
    // Focus is shown by a glow around the window (see `FocusGlow`), not a
    // border.
    render(
      <BrowserWindow
        behindPanel={false}
        clickThrough={false}
        covered={false}
        depth={0}
        domicile={silentDomicile}
        dragging={false}
        focused
        frame={FRAME}
        fullscreen={false}
        motion="resting"
        onDescription={noDescription}
        onFocusRequest={() => undefined}
        onIcon={noIcon}
        onMotionEnded={nothingEnded}
        onPageFullscreen={noFullscreen}
        onReach={() => undefined}
        onSearchPages={() => undefined}
        rect={ON_SCREEN}
        resizing={false}
        window="1"
      />,
    );

    expect(browser().className).toContain(css({ borderColor: "borderStrong" }));
  });

  // The view names the engine's listed browser window and sends no address:
  // the page is already loaded and outlives this shell.
  it("shows the browser window it is given", () => {
    const { container } = render(
      <BrowserWindow
        behindPanel={false}
        clickThrough={false}
        covered={false}
        depth={0}
        domicile={silentDomicile}
        dragging={false}
        focused
        frame={FRAME}
        fullscreen={false}
        motion="resting"
        onDescription={noDescription}
        onFocusRequest={() => undefined}
        onIcon={noIcon}
        onMotionEnded={nothingEnded}
        onPageFullscreen={noFullscreen}
        onReach={() => undefined}
        onSearchPages={() => undefined}
        rect={ON_SCREEN}
        resizing={false}
        window="1"
      />,
    );
    expect(view(container).getAttribute("window")).toBe("1");
    expect(view(container).hasAttribute("src")).toBe(false);
  });

  describe("the address bar", () => {
    it("sends the view to what was typed, filling in a missing scheme", async () => {
      const { container } = render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      await userEvent.clear(address());
      await userEvent.type(address(), "docs.example.com{Enter}");
      expect(view(container).getAttribute("src")).toBe(
        "https://docs.example.com",
      );
    });

    // It is most of a window, and every window's motion changes at each
    // workspace switch. Its profile menu reads the extensions as it renders.
    it("does not render as its window's motion and box change", () => {
      const read = { extensions: 0 };
      const domicile: Domicile = {
        ...silentDomicile,
        extensions: Object.defineProperty(
          { ...silentDomicile.extensions },
          "installed",
          {
            get: () => {
              read.extensions += 1;
              return undefined;
            },
          },
        ),
      };
      const window = (
        motion: "resting" | "leaving-to-end",
        covered: boolean,
      ) => (
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={covered}
          depth={0}
          domicile={domicile}
          dragging={false}
          focused={false}
          frame={FRAME}
          fullscreen={false}
          motion={motion}
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />
      );
      const { rerender } = render(window("resting", false));
      const readAtFirst = read.extensions;

      rerender(window("leaving-to-end", true));

      expect(browser()).toHaveAttribute("data-motion", "leaving-to-end");
      expect(readAtFirst).toBeGreaterThan(0);
      expect(read.extensions).toBe(readAtFirst);
    });

    // A video's fullscreen button: the page fills the window, as in Chrome.
    it("hides while its page is fullscreen, and comes back after", () => {
      const { container } = render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      const fullscreens = (fullscreen: boolean) => {
        Object.defineProperty(view(container), "pageFullscreen", {
          configurable: true,
          value: fullscreen,
        });
        fireEvent(
          view(container),
          new Event(WEBVIEW_PAGE_FULLSCREEN_CHANGE_EVENT),
        );
      };

      fullscreens(true);
      expect(
        screen.queryByRole("combobox", { name: "Address" }),
      ).not.toBeInTheDocument();

      fullscreens(false);
      expect(address()).toBeInTheDocument();
    });

    // The address bar shows the page's actual URL.
    it("shows where the page went rather than where it was sent", () => {
      const { container } = render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      shows(view(container), "https://example.com", "neutral");
      shows(view(container), "https://elsewhere.example/landing", "warning");

      expect(address()).toHaveValue("https://elsewhere.example/landing");
    });

    // Until its page arrives, the page that opened a window can write to it.
    it("claims no address the browser has not reported", () => {
      const { container } = render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      expect(address()).toHaveValue("about:blank");

      shows(view(container), "https://example.com", "");
      expect(address()).toHaveValue("https://example.com");

      shows(view(container), "", "");
      expect(address()).toHaveValue("about:blank");
    });

    // The lock reflects the browser's security state, not the URL scheme. A
    // `https` URL can still have a bad certificate or mixed content.
    it("draws the browser's verdict on the page, not a guess from its scheme", () => {
      const { container } = render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      // No page committed yet, so the security state is unknown.
      expect(control("Connection is not known")).toBeVisible();

      shows(view(container), "https://expired.example.com", "dangerous");

      expect(control("Connection is not private")).toBeVisible();
    });
  });

  // An extension's popup window, such as Bitwarden's "Unlock" from its autofill
  // menu (`chrome.windows.create`). The engine lists it with its
  // `chrome.windows` id.
  describe("an extension's popup window", () => {
    const windowProps = {
      behindPanel: false,
      clickThrough: false,
      covered: false,
      depth: 0,
      domicile: silentDomicile,
      dragging: false,
      focused: true,
      frame: FRAME,
      fullscreen: false,
      motion: "resting",
      onDescription: noDescription,
      onFocusRequest: () => undefined,
      onIcon: noIcon,
      onMotionEnded: nothingEnded,
      onPageFullscreen: noFullscreen,
      onReach: () => undefined,
      onSearchPages: () => undefined,
      rect: ON_SCREEN,
      resizing: false,
    } as const;

    // The engine reads the `window` attribute once when the view is inserted.
    // A recreated view would be refused and leave the window empty.
    it("is that window, in one view however often it is re-rendered", () => {
      const { container, rerender } = render(
        <BrowserWindow {...windowProps} popupWindow={7} window="1" />,
      );
      const first = view(container);
      rerender(
        <BrowserWindow
          {...windowProps}
          focused={false}
          popupWindow={7}
          window="1"
        />,
      );

      expect(first.getAttribute("window")).toBe("1");
      expect(view(container)).toBe(first);
    });

    // As in Chrome, an extension's window shows only its page.
    it("draws no address bar", () => {
      render(<BrowserWindow {...windowProps} popupWindow={7} window="1" />);

      expect(
        screen.queryByRole("combobox", { name: "Address" }),
      ).not.toBeInTheDocument();
    });
  });

  // A window laid out where nobody sees it, such as under the wallpaper on a
  // hidden workspace for an agent. Its popups would draw over the whole desk.
  describe("a window nobody sees", () => {
    const renderWindow = (unseen: boolean) =>
      render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused={false}
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          unseen={unseen}
          window="1"
        />,
      );

    it("marks its view unseen, so the engine draws none of its popups", () => {
      const { container } = renderWindow(true);

      expect(view(container)).toHaveAttribute("unseen");
    });

    it("leaves a seen window's view unmarked", () => {
      const { container } = renderWindow(false);

      expect(view(container)).not.toHaveAttribute("unseen");
    });
  });

  // `domicile open --app`. See docs/architecture/WEB-APPS.md.
  describe("an app window", () => {
    const renderApp = (url: string, fullscreen = false) =>
      render(
        <BrowserWindow
          barHiddenAt={url}
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={fullscreen}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );

    // With no address bar, the popup hangs from the page's corner.
    it("says what it zoomed to", async () => {
      const { container } = renderApp("https://music.example/");
      zoomable(view(container), 1);
      hovers(view(container), "");

      guestPresses(view(container), { ctrlKey: true, key: "+" });
      expect(await screen.findByRole("dialog")).toHaveTextContent("110%");
    });

    it("draws no address while its page is on the app's origin", () => {
      const { container } = renderApp("https://music.example/");

      expect(
        screen.queryByRole("status", { name: "Address" }),
      ).not.toBeInTheDocument();

      shows(view(container), "https://music.example/album/7", "secure");

      expect(
        screen.queryByRole("status", { name: "Address" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("combobox", { name: "Address" }),
      ).not.toBeInTheDocument();
    });

    // As Chrome does for an installed app, so a sign-in page elsewhere says
    // where it is.
    it("shows the site, read-only, once its page leaves the app's origin", () => {
      const { container } = renderApp("https://music.example/");

      shows(view(container), "https://login.example/sign-in", "secure");

      expect(screen.getByRole("status", { name: "Address" })).toHaveTextContent(
        "login.example",
      );
      expect(control("Connection is secure")).toBeVisible();
      expect(
        screen.queryByRole("combobox", { name: "Address" }),
      ).not.toBeInTheDocument();
    });

    it("hides the address while its page is fullscreen", () => {
      const { container } = renderApp("https://music.example/", true);
      shows(view(container), "https://video.example/watch", "secure");

      Object.defineProperty(view(container), "pageFullscreen", {
        configurable: true,
        value: true,
      });
      fireEvent(
        view(container),
        new Event(WEBVIEW_PAGE_FULLSCREEN_CHANGE_EVENT),
      );

      expect(
        screen.queryByRole("status", { name: "Address" }),
      ).not.toBeInTheDocument();
    });

    // `address-bar show`. See docs/architecture/WEB-APPS.md.
    it("draws the full address bar once its bar is shown", () => {
      const { container } = render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );

      shows(view(container), "https://music.example/album/7", "secure");

      expect(
        screen.getByRole("combobox", { name: "Address" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("status", { name: "Address" }),
      ).not.toBeInTheDocument();
    });

    // `address-bar hide` on a browser window, which then reads as an app's.
    it("shows the site, read-only, once a hidden bar's page leaves the origin it was hidden at", () => {
      const { container } = render(
        <BrowserWindow
          barHiddenAt="https://docs.rs/"
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );

      shows(view(container), "https://github.com/", "secure");

      expect(screen.getByRole("status", { name: "Address" })).toHaveTextContent(
        "github.com",
      );
      expect(
        screen.queryByRole("combobox", { name: "Address" }),
      ).not.toBeInTheDocument();
    });

    // An agent's screenshot and snapshot leave out what is marked.
    it("marks a private window's read-only address", () => {
      const { container } = render(
        <BrowserWindow
          barHiddenAt="https://docs.rs/"
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          isPrivate
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );

      shows(view(container), "https://github.com/", "secure");

      expect(
        screen
          .getByRole("status", { name: "Address" })
          .closest("[data-domicile-private]"),
      ).not.toBeNull();
    });
  });

  // The engine draws no file dialog and cancels unanswered requests, so the
  // window draws a picker over the page and gives it the keyboard.
  describe("a file its page asks for", () => {
    const windowProps = {
      behindPanel: false,
      clickThrough: false,
      covered: false,
      depth: 0,
      domicile: silentDomicile,
      dragging: false,
      // One file in the home directory is enough for these tests.
      folders: () => ({
        create: () => {
          throw new Error("unexpected create");
        },
        list: () => Promise.resolve(["notes.txt"]),
        userFolders: () => Promise.resolve([]),
        watch: () => () => undefined,
      }),
      frame: FRAME,
      fullscreen: false,
      motion: "resting",
      onDescription: noDescription,
      onFocusRequest: () => undefined,
      onIcon: noIcon,
      onMotionEnded: nothingEnded,
      onPageFullscreen: noFullscreen,
      onReach: () => undefined,
      onSearchPages: () => undefined,
      rect: ON_SCREEN,
      resizing: false,
      url: "https://example.com",
      window: "1",
    } as const;

    // While resizing, the engine shows each box without waiting for the page.
    it("marks its page while the user resizes it", () => {
      const { container, rerender } = render(
        <BrowserWindow {...windowProps} focused resizing />,
      );
      expect(view(container).hasAttribute("resizing")).toBe(true);

      rerender(<BrowserWindow {...windowProps} focused resizing={false} />);
      expect(view(container).hasAttribute("resizing")).toBe(false);
    });

    // A window on another workspace was not drawn, so a heavy page can take
    // frames to draw again as the switch slides it in. The desk must not
    // wait for it.
    it("marks its page while it slides in", () => {
      const { container } = render(
        <BrowserWindow {...windowProps} focused motion="arriving-from-start" />,
      );
      expect(view(container).hasAttribute("resizing")).toBe(true);
    });

    it("answers the page with what is picked, and puts the picker away", async () => {
      const answers: string[] = [];
      const { container } = render(<BrowserWindow {...windowProps} focused />);
      asksForAFile(view(container), answers);

      await userEvent.dblClick(
        await screen.findByRole("option", { name: "notes.txt" }),
      );

      expect(answers).toStrictEqual(["choose /home/someone/notes.txt"]);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    // A page may open a dialog while its picker is up.
    it("draws one dialog and one picker, however often the window redraws", async () => {
      const { container, rerender } = render(
        <BrowserWindow {...windowProps} focused />,
      );
      asksForAFile(view(container), []);
      await screen.findByRole("option", { name: "notes.txt" });
      fireEvent(
        view(container),
        Object.assign(new Event(WEBVIEW_DIALOG_EVENT, { cancelable: true }), {
          accept: () => undefined,
          defaultValue: "Ada",
          dialogType: "prompt",
          dismiss: () => undefined,
          message: "Your name?",
          origin: "https://example.com",
        }),
      );
      rerender(<BrowserWindow {...windowProps} focused={false} />);
      rerender(<BrowserWindow {...windowProps} focused />);

      expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
    });

    it("puts the keyboard in the picker rather than the page", async () => {
      const { container } = render(<BrowserWindow {...windowProps} focused />);

      asksForAFile(view(container), []);
      await screen.findByRole("option", { name: "notes.txt" });

      expect(pickerBox()).toHaveFocus();
    });

    // Focusing the picker is not a user reach.
    it("says nothing when it puts the keyboard in its picker", async () => {
      const reaches: string[] = [];
      const { container } = render(
        <BrowserWindow
          {...windowProps}
          focused
          onReach={() => {
            reaches.push("reach");
          }}
          onSearchPages={() => undefined}
        />,
      );

      asksForAFile(view(container), []);
      await screen.findByRole("option", { name: "notes.txt" });

      expect(reaches).toStrictEqual([]);
    });

    // While the picker is open, refocusing the window focuses the picker, not
    // the page.
    it("hands the keyboard back to the picker when the window is reached again", async () => {
      const { container, rerender } = render(
        <BrowserWindow {...windowProps} focused />,
      );
      asksForAFile(view(container), []);
      await screen.findByRole("option", { name: "notes.txt" });

      rerender(<BrowserWindow {...windowProps} focused={false} />);
      expect(pickerBox()).not.toHaveFocus();
      rerender(<BrowserWindow {...windowProps} focused />);

      expect(pickerBox()).toHaveFocus();
    });

    // The PDF viewer refocuses its own button after asking where to save, and
    // the keys would follow it into a page that is waiting.
    it("takes the keyboard back when the waiting page takes focus", async () => {
      const { container } = render(<BrowserWindow {...windowProps} focused />);
      asksForAFile(view(container), []);
      await screen.findByRole("option", { name: "notes.txt" });

      act(() => {
        pickerBox().blur();
        view(container).dispatchEvent(new Event(WEBVIEW_GUEST_FOCUS_EVENT));
      });

      expect(pickerBox()).toHaveFocus();
    });

    // The next request waits for the first (see `useFileRequest`), and starts
    // empty.
    it("starts afresh on a second question", async () => {
      const answers: string[] = [];
      const { container } = render(<BrowserWindow {...windowProps} focused />);
      asksForAFile(view(container), answers);
      asksForAFile(view(container), answers);
      await userEvent.type(pickerBox(), "notes{Escape}");

      expect(answers).toStrictEqual(["cancel"]);
      expect(pickerBox()).toHaveValue("");
      await screen.findByRole("option", { name: "notes.txt" });
    });

    it("gives the page its keyboard back once the question is answered", async () => {
      const answers: string[] = [];
      const { container } = render(<BrowserWindow {...windowProps} focused />);
      asksForAFile(view(container), answers);
      await screen.findByRole("option", { name: "notes.txt" });

      await userEvent.type(pickerBox(), "{Escape}");

      expect(answers).toStrictEqual(["cancel"]);
      expect(view(container)).toHaveFocus();
    });
  });

  describe("the page", () => {
    usesStylesheet();

    it("takes the whole window under the address bar", () => {
      const { container } = render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      // The window is a flex column, so the page fills the height below the
      // bar...
      expect(globalThis.getComputedStyle(browser()).display).toBe("flex");
      expect(globalThis.getComputedStyle(browser()).flexDirection).toBe(
        "column",
      );
      // ...and the view stretches to fill it. A `<webview>` is a replaced
      // element with a 300x150 intrinsic size.
      expect(globalThis.getComputedStyle(view(container)).flexGrow).toBe("1");
    });

    describe("the link under the pointer", () => {
      const renderWindow = () =>
        render(
          <BrowserWindow
            behindPanel={false}
            clickThrough={false}
            covered={false}
            depth={0}
            domicile={silentDomicile}
            dragging={false}
            focused
            frame={FRAME}
            fullscreen={false}
            motion="resting"
            onDescription={noDescription}
            onFocusRequest={() => undefined}
            onIcon={noIcon}
            onMotionEnded={nothingEnded}
            onPageFullscreen={noFullscreen}
            onReach={() => undefined}
            onSearchPages={() => undefined}
            rect={ON_SCREEN}
            resizing={false}
            window="1"
          />,
        );

      it("shows its address, as Chrome's status bubble does", () => {
        const { container } = renderWindow();
        hovers(view(container), "https://example.com/linked");
        expect(screen.getByRole("status", { name: "Link" })).toHaveTextContent(
          "https://example.com/linked",
        );
      });

      it("shows nothing once the pointer leaves the link", () => {
        const { container } = renderWindow();
        hovers(view(container), "https://example.com/linked");
        hovers(view(container), "");
        expect(screen.queryByRole("status", { name: "Link" })).toBeNull();
      });

      // The page's own clicks must land on whatever is under the bubble.
      it("lets the pointer through to the page", () => {
        const { container } = renderWindow();
        hovers(view(container), "https://example.com/linked");
        expect(
          globalThis.getComputedStyle(
            screen.getByRole("status", { name: "Link" }),
          ).pointerEvents,
        ).toBe("none");
      });
    });
  });

  describe("the keyboard", () => {
    // Otherwise the compositor keeps sending keys to the previous client.
    it("tells the host no client holds the keyboard when it takes focus", () => {
      const calls: string[] = [];
      render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={recordingDomicile(calls)}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      expect(calls).toStrictEqual(["focusShell"]);
    });

    // The compositor routes keys to the lock screen while locked. A focused
    // window that still took the keyboard would focus its guest, which would
    // then catch the keys meant for the passphrase field. The engine refuses a
    // locked desk's keys to a guest too (guard-locked-keys-stay-off-a-webview);
    // this is the shell half.
    it("gives up the keyboard while the desk is locked", () => {
      const calls: string[] = [];
      render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={recordingDomicile(calls)}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          locked
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      expect(calls).toStrictEqual([]);
    });

    // A guest focused before the lock would keep the keyboard the lock screen
    // needs, so the window blurs it as the desk locks.
    it("releases a focused guest when the desk locks", () => {
      const windowProps = {
        behindPanel: false,
        clickThrough: false,
        covered: false,
        depth: 0,
        domicile: silentDomicile,
        dragging: false,
        focused: true,
        frame: FRAME,
        fullscreen: false,
        motion: "resting",
        onDescription: noDescription,
        onFocusRequest: () => undefined,
        onIcon: noIcon,
        onMotionEnded: nothingEnded,
        onPageFullscreen: noFullscreen,
        onReach: () => undefined,
        onSearchPages: () => undefined,
        rect: ON_SCREEN,
        resizing: false,
        url: "https://example.com",
        window: "1",
      } as const;
      const { container, rerender } = render(
        <BrowserWindow {...windowProps} locked={false} />,
      );
      const guest = view(container);
      guest.focus();
      expect(document.activeElement).toBe(guest);

      rerender(<BrowserWindow {...windowProps} locked />);

      expect(document.activeElement).not.toBe(guest);
    });

    it("says nothing while the user is working somewhere else", () => {
      const calls: string[] = [];
      render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={recordingDomicile(calls)}
          dragging={false}
          focused={false}
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      expect(calls).toStrictEqual([]);
    });

    // Keys typed into a panel over it, or the lock screen, must not reach the
    // page when the panel drops focus, such as a dismissed card's button.
    it("leaves focus dropped on nothing alone while behind a panel", async () => {
      const { container } = render(
        <BrowserWindow
          behindPanel
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      const card = document.createElement("button");
      document.body.append(card);
      card.focus();

      card.remove();
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

      expect(view(container)).not.toHaveFocus();
    });

    // The guest page has its own browsing context, so the window must focus it.
    it("puts the keyboard in its page when it becomes the window being worked in", () => {
      const windowProps = {
        behindPanel: false,
        clickThrough: false,
        covered: false,
        depth: 0,
        domicile: silentDomicile,
        dragging: false,
        frame: FRAME,
        fullscreen: false,
        motion: "resting",
        onDescription: noDescription,
        onFocusRequest: () => undefined,
        onIcon: noIcon,
        onMotionEnded: nothingEnded,
        onPageFullscreen: noFullscreen,
        onReach: () => undefined,
        onSearchPages: () => undefined,
        rect: ON_SCREEN,
        resizing: false,
        url: "https://example.com",
        window: "1",
      } as const;
      const { container, rerender } = render(
        <BrowserWindow {...windowProps} focused={false} />,
      );

      rerender(<BrowserWindow {...windowProps} focused />);

      expect(view(container)).toHaveFocus();
    });

    // A click in the address bar also makes this the focused window. Focusing
    // the page then would pull the caret out of the address bar.
    it("leaves the focus in its address bar when the press that reached it landed there", async () => {
      const windowProps = {
        behindPanel: false,
        clickThrough: false,
        covered: false,
        depth: 0,
        domicile: silentDomicile,
        dragging: false,
        frame: FRAME,
        fullscreen: false,
        motion: "resting",
        onDescription: noDescription,
        onFocusRequest: () => undefined,
        onIcon: noIcon,
        onMotionEnded: nothingEnded,
        onPageFullscreen: noFullscreen,
        onReach: () => undefined,
        onSearchPages: () => undefined,
        rect: ON_SCREEN,
        resizing: false,
        url: "https://example.com",
        window: "1",
      } as const;
      const { rerender } = render(
        <BrowserWindow {...windowProps} focused={false} />,
      );
      await userEvent.click(address());

      // The desktop responds to the reach by focusing this window.
      rerender(<BrowserWindow {...windowProps} focused />);

      expect(address()).toHaveFocus();
    });

    // The engine forwards keys from this document to clients, but keys sent to a
    // focused guest never reach the document. A guest left focused would block
    // typing into every client, and `focusChrome` cannot fix that.
    it("gives the keyboard back when the user moves to another window", () => {
      const windowProps = {
        behindPanel: false,
        clickThrough: false,
        covered: false,
        depth: 0,
        domicile: silentDomicile,
        dragging: false,
        frame: FRAME,
        fullscreen: false,
        motion: "resting",
        onDescription: noDescription,
        onFocusRequest: () => undefined,
        onIcon: noIcon,
        onMotionEnded: nothingEnded,
        onPageFullscreen: noFullscreen,
        onReach: () => undefined,
        onSearchPages: () => undefined,
        rect: ON_SCREEN,
        resizing: false,
        url: "https://example.com",
        window: "1",
      } as const;
      const { container, rerender } = render(
        <BrowserWindow {...windowProps} focused />,
      );
      expect(view(container)).toHaveFocus();

      rerender(<BrowserWindow {...windowProps} focused={false} />);

      expect(view(container)).not.toHaveFocus();
    });

    // Keys pressed in chrome still reach the document and get forwarded, so a
    // caret left in the address bar would look active but receive nothing.
    it("gives it back from its address bar too", async () => {
      const windowProps = {
        behindPanel: false,
        clickThrough: false,
        covered: false,
        depth: 0,
        domicile: silentDomicile,
        dragging: false,
        frame: FRAME,
        fullscreen: false,
        motion: "resting",
        onDescription: noDescription,
        onFocusRequest: () => undefined,
        onIcon: noIcon,
        onMotionEnded: nothingEnded,
        onPageFullscreen: noFullscreen,
        onReach: () => undefined,
        onSearchPages: () => undefined,
        rect: ON_SCREEN,
        resizing: false,
        url: "https://example.com",
        window: "1",
      } as const;
      const { rerender } = render(<BrowserWindow {...windowProps} focused />);
      await userEvent.click(address());

      rerender(<BrowserWindow {...windowProps} focused={false} />);

      expect(address()).not.toHaveFocus();
    });
  });

  // Chrome clicks send pointer events this document sees. Guest page clicks
  // send none, so the window listens for the guest taking focus instead.
  describe("reaching the window", () => {
    // A guest takes focus as the embedder page loses it, so Blink fires no
    // `focus` or `focusin`. The engine fires `WEBVIEW_GUEST_FOCUS_EVENT`
    // instead.
    it("reports a reach when the guest in the page takes focus", async () => {
      await new Promise<void>((resolve) => {
        const { container } = render(
          <BrowserWindow
            behindPanel={false}
            clickThrough={false}
            covered={false}
            depth={0}
            domicile={silentDomicile}
            dragging={false}
            focused={false}
            frame={FRAME}
            fullscreen={false}
            motion="resting"
            onDescription={noDescription}
            onFocusRequest={() => undefined}
            onIcon={noIcon}
            onMotionEnded={nothingEnded}
            onPageFullscreen={noFullscreen}
            onReach={() => {
              resolve();
            }}
            onSearchPages={() => undefined}
            rect={ON_SCREEN}
            resizing={false}
            window="1"
          />,
        );
        view(container).dispatchEvent(new Event(WEBVIEW_GUEST_FOCUS_EVENT));
      });
    });

    it("reports a reach when focus lands in the page", async () => {
      await new Promise<void>((resolve) => {
        const { container } = render(
          <BrowserWindow
            behindPanel={false}
            clickThrough={false}
            covered={false}
            depth={0}
            domicile={silentDomicile}
            dragging={false}
            focused={false}
            frame={FRAME}
            fullscreen={false}
            motion="resting"
            onDescription={noDescription}
            onFocusRequest={() => undefined}
            onIcon={noIcon}
            onMotionEnded={nothingEnded}
            onPageFullscreen={noFullscreen}
            onReach={() => {
              resolve();
            }}
            onSearchPages={() => undefined}
            rect={ON_SCREEN}
            resizing={false}
            window="1"
          />,
        );
        fireEvent.focusIn(view(container));
      });
    });

    // When the page regains the keyboard, the engine refocuses the last guest
    // and fires both `focusin` and its own event. The window ignores both
    // while nothing can click its page.
    it.each([
      { behindPanel: false, covered: true, under: "another tab" },
      { behindPanel: true, covered: false, under: "a desktop panel" },
    ])(
      "says nothing when the page under $under takes focus",
      ({ behindPanel, covered }) => {
        const reaches: string[] = [];
        const { container } = render(
          <BrowserWindow
            behindPanel={behindPanel}
            clickThrough={false}
            covered={covered}
            depth={0}
            domicile={silentDomicile}
            dragging={false}
            focused={false}
            frame={FRAME}
            fullscreen={false}
            motion="resting"
            onDescription={noDescription}
            onFocusRequest={() => undefined}
            onIcon={noIcon}
            onMotionEnded={nothingEnded}
            onPageFullscreen={noFullscreen}
            onReach={() => {
              reaches.push("reach");
            }}
            onSearchPages={() => undefined}
            rect={ON_SCREEN}
            resizing={false}
            window="1"
          />,
        );

        fireEvent.focusIn(view(container));
        view(container).dispatchEvent(new Event(WEBVIEW_GUEST_FOCUS_EVENT));

        expect(reaches).toStrictEqual([]);
      },
    );

    it("reports a click in the page of the window it is already in", async () => {
      // Focus follows the cursor, so the window is usually focused before the
      // click. The click must still raise it.
      await new Promise<void>((resolve) => {
        const { container } = render(
          <BrowserWindow
            behindPanel={false}
            clickThrough={false}
            covered={false}
            depth={0}
            domicile={silentDomicile}
            dragging={false}
            focused
            frame={FRAME}
            fullscreen={false}
            motion="resting"
            onDescription={noDescription}
            onFocusRequest={() => undefined}
            onIcon={noIcon}
            onMotionEnded={nothingEnded}
            onPageFullscreen={noFullscreen}
            onReach={() => {
              resolve();
            }}
            onSearchPages={() => undefined}
            rect={ON_SCREEN}
            resizing={false}
            window="1"
          />,
        );
        view(container).dispatchEvent(new Event(WEBVIEW_GUEST_FOCUS_EVENT));
      });
    });

    it("reports a focus request when the page or an extension asks for the window in front", async () => {
      // A page's `window.focus()` or `client.focus()` (as from a notification
      // click), `chrome.tabs.update(id, {active: true})` and
      // `chrome.windows.update(id, {focused: true})` arrive on the view. Not a
      // reach: the pointer is elsewhere, so the shell warps it.
      await new Promise<void>((resolve) => {
        const { container } = render(
          <BrowserWindow
            behindPanel={false}
            clickThrough={false}
            covered={false}
            depth={0}
            domicile={silentDomicile}
            dragging={false}
            focused={false}
            frame={FRAME}
            fullscreen={false}
            motion="resting"
            onDescription={noDescription}
            onFocusRequest={() => {
              resolve();
            }}
            onIcon={noIcon}
            onMotionEnded={nothingEnded}
            onPageFullscreen={noFullscreen}
            onReach={() => undefined}
            onSearchPages={() => undefined}
            rect={ON_SCREEN}
            resizing={false}
            window="1"
          />,
        );
        view(container).dispatchEvent(
          new Event(WEBVIEW_FOCUS_REQUEST_EVENT, { bubbles: true }),
        );
      });
    });

    it("says nothing when the shell put the focus there itself", () => {
      // Programmatic focus of the page fires the same event as a click. If it
      // counted as a reach, moving the pointer across windows would restack
      // them.
      const reaches: string[] = [];
      const windowProps = {
        behindPanel: false,
        clickThrough: false,
        covered: false,
        depth: 0,
        domicile: silentDomicile,
        dragging: false,
        frame: FRAME,
        fullscreen: false,
        motion: "resting",
        onDescription: noDescription,
        onFocusRequest: () => undefined,
        onIcon: noIcon,
        onMotionEnded: nothingEnded,
        onPageFullscreen: noFullscreen,
        onReach: () => {
          reaches.push("reach");
        },
        onSearchPages: () => undefined,
        rect: ON_SCREEN,
        resizing: false,
        url: "https://example.com",
        window: "1",
      } as const;
      const { container, rerender } = render(
        <BrowserWindow {...windowProps} focused={false} />,
      );
      // Simulates the engine firing the event from inside `focus()`, which
      // happy-dom's element does not do.
      const guest = view(container);
      guest.addEventListener("focus", () => {
        guest.dispatchEvent(new Event(WEBVIEW_GUEST_FOCUS_EVENT));
      });

      rerender(<BrowserWindow {...windowProps} focused />);

      expect(reaches).toStrictEqual([]);
    });

    it("says nothing when it takes the focus back from nothing", async () => {
      // Focus restored by `useReclaimFocus` (such as after another window
      // closes) is also programmatic. Counted as a reach, it would raise the
      // window under the pointer.
      const reaches: string[] = [];
      const { container } = render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => {
            reaches.push("reach");
          }}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      const guest = view(container);
      guest.addEventListener("focus", () => {
        guest.dispatchEvent(new Event(WEBVIEW_GUEST_FOCUS_EVENT));
      });
      // Chrome takes focus and then drops it, as when an element unmounts
      // mid-press.
      const pressed = document.createElement("button");
      document.body.append(pressed);
      pressed.focus();

      await act(() => {
        pressed.blur();
        return Promise.resolve();
      });
      pressed.remove();

      expect(reaches).toStrictEqual([]);
    });
  });

  // Buttons that would do nothing are disabled.
  describe("the history controls", () => {
    it("grays Back out until the page has somewhere to go back to", () => {
      const { container } = render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      expect(control("Back")).toBeDisabled();
      historyReaches(view(container), true, false);
      expect(control("Back")).not.toBeDisabled();
      // Back and forward availability are independent.
      expect(control("Forward")).toBeDisabled();
    });

    it("grays Forward out until the page has somewhere to go forward to", () => {
      const { container } = render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      expect(control("Forward")).toBeDisabled();
      historyReaches(view(container), false, true);
      expect(control("Forward")).not.toBeDisabled();
      expect(control("Back")).toBeDisabled();
    });

    it("goes back and forward in a new window on a middle click", () => {
      const { container } = render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      const element = view(container);
      historyReaches(element, true, true);
      const calls: string[] = [];
      element.goBackInNewWindow = () => {
        calls.push("back");
      };
      element.goForwardInNewWindow = () => {
        calls.push("forward");
      };

      for (const name of ["Back", "Forward"]) {
        fireEvent(
          control(name),
          new MouseEvent("auxclick", { bubbles: true, button: 1 }),
        );
      }

      expect(calls).toStrictEqual(["back", "forward"]);
    });

    // `AddressBar` tests the menus. This checks they read the view's history
    // and open the History app.
    it("opens the History app from Back's menu", async () => {
      const launched = new Promise<readonly string[]>((resolve) => {
        const { container } = render(
          <BrowserWindow
            behindPanel={false}
            clickThrough={false}
            covered={false}
            depth={0}
            domicile={{
              ...silentDomicile,
              processes: { ...silentDomicile.processes, launch: resolve },
            }}
            dragging={false}
            focused
            frame={FRAME}
            fullscreen={false}
            motion="resting"
            onDescription={noDescription}
            onFocusRequest={() => undefined}
            onIcon={noIcon}
            onMotionEnded={nothingEnded}
            onPageFullscreen={noFullscreen}
            onReach={() => undefined}
            onSearchPages={() => undefined}
            rect={ON_SCREEN}
            resizing={false}
            window="1"
          />,
        );
        const element = view(container);
        Object.assign(element, {
          history: () =>
            Promise.resolve({
              back: [
                {
                  favicon: "",
                  id: 1,
                  title: "One",
                  url: "https://example.com/1",
                },
              ],
              forward: [],
            }),
        });
        historyReaches(element, true, false);
      });

      fireEvent.contextMenu(control("Back"));
      await userEvent.click(
        await screen.findByRole("menuitem", { name: "Show full history" }),
      );

      expect(await launched).toStrictEqual(["domicile-history"]);
    });
  });

  // `AddressBar` tests the button itself. This checks that it reads the view's
  // loading state and drives the view.
  describe("the reload button", () => {
    it("becomes a stop button while the view says a page is arriving", () => {
      const { container } = render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      // The element reports not loading until the browser says otherwise.
      expect(control("Reload")).toBeVisible();
      loads(view(container), true);
      expect(control("Stop")).toBeVisible();
      loads(view(container), false);
      expect(control("Reload")).toBeVisible();
    });

    it("drives the view with whichever of the two it is", async () => {
      const driven: string[] = [];
      const { container } = render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      const guest = view(container);
      guest.reload = () => {
        driven.push("reload");
      };
      guest.stop = () => {
        driven.push("stop");
      };

      await userEvent.click(control("Reload"));
      loads(guest, true);
      await userEvent.click(control("Stop"));

      expect(driven).toStrictEqual(["reload", "stop"]);
    });

    it("fills the loading bar as far as the page has loaded", () => {
      const { container } = render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      loads(view(container), true);
      progresses(view(container), 0.5);

      expect(
        screen.getByRole("progressbar", { name: "Loading" }),
      ).toHaveAttribute("aria-valuenow", "50");
    });
  });

  describe("a browser's keys", () => {
    const keysWindow = ({
      barHiddenAt,
      covered = false,
      focused = true,
      onSearchPages = () => undefined,
    }: {
      barHiddenAt?: string;
      covered?: boolean;
      focused?: boolean;
      onSearchPages?: () => void;
    }) => (
      <BrowserWindow
        barHiddenAt={barHiddenAt}
        behindPanel={false}
        clickThrough={false}
        covered={covered}
        depth={0}
        domicile={silentDomicile}
        dragging={false}
        focused={focused}
        frame={FRAME}
        fullscreen={false}
        motion="resting"
        onDescription={noDescription}
        onFocusRequest={() => undefined}
        onIcon={noIcon}
        onMotionEnded={nothingEnded}
        onPageFullscreen={noFullscreen}
        onReach={() => undefined}
        onSearchPages={onSearchPages}
        rect={ON_SCREEN}
        resizing={false}
        window="1"
      />
    );
    const renderWindow = () => render(keysWindow({}));

    /** Records the history controls' calls. */
    const driven = (element: HTMLWebViewElement): string[] => {
      const calls: string[] = [];
      element.goBack = () => {
        calls.push("back");
      };
      element.goForward = () => {
        calls.push("forward");
      };
      element.reload = () => {
        calls.push("reload");
      };
      return calls;
    };

    // Keys pressed in the page never reach this document. The engine forwards
    // chords the page did not handle.
    it("answers a chord the page left alone", () => {
      const { container } = renderWindow();
      const calls = driven(view(container));

      guestPresses(view(container), { altKey: true, key: "ArrowLeft" });
      guestPresses(view(container), { altKey: true, key: "ArrowRight" });
      guestPresses(view(container), { ctrlKey: true, key: "r" });

      expect(calls).toStrictEqual(["back", "forward", "reload"]);
    });

    it("answers the same chord pressed in its own address bar", () => {
      const { container } = renderWindow();
      const calls = driven(view(container));

      fireEvent.keyDown(address(), { ctrlKey: true, key: "R", shiftKey: true });

      expect(calls).toStrictEqual(["reload"]);
    });

    // Or holding Alt+Left would go back through the whole history.
    it("runs a held chord once, from its page and its address bar", () => {
      const { container } = renderWindow();
      const calls = driven(view(container));
      const chord = { altKey: true, key: "ArrowLeft" };

      guestPresses(view(container), chord);
      guestPresses(view(container), { ...chord, repeat: true });
      fireEvent.keyDown(address(), chord);
      const taken = !fireEvent.keyDown(address(), { ...chord, repeat: true });

      expect(calls).toStrictEqual(["back", "back"]);
      expect(taken).toBe(true);
    });

    it("goes on zooming while a zoom chord is held", () => {
      const { container } = renderWindow();
      const asked = zoomable(view(container), 1);

      guestPresses(view(container), { ctrlKey: true, key: "+" });
      guestPresses(view(container), { ctrlKey: true, key: "+", repeat: true });

      expect(asked).toHaveLength(2);
    });

    // Chrome's tab search.
    it("asks for the open pages on Ctrl+Shift+A, from its page or address", () => {
      const asked: true[] = [];
      const { container } = render(
        keysWindow({
          onSearchPages: () => {
            asked.push(true);
          },
        }),
      );

      guestPresses(view(container), {
        ctrlKey: true,
        key: "A",
        shiftKey: true,
      });
      fireEvent.keyDown(address(), { ctrlKey: true, key: "A", shiftKey: true });

      expect(asked).toHaveLength(2);
    });

    // Chrome's focus-location, pressed in the page and forwarded by the
    // engine.
    it("gives its address the keyboard on Ctrl+L and Alt+D, text selected", () => {
      const { container } = renderWindow();
      shows(view(container), "https://example.com", "neutral");

      guestPresses(view(container), { ctrlKey: true, key: "l" });

      expect(address()).toHaveFocus();
      expect(address()).toHaveProperty("selectionStart", 0);
      expect(address()).toHaveProperty(
        "selectionEnd",
        "https://example.com".length,
      );

      act(() => {
        view(container).focus();
      });
      guestPresses(view(container), { altKey: true, key: "d" });

      expect(address()).toHaveFocus();
    });

    // As the find bar's Escape does.
    it("hands the page back the keyboard on Escape from its address", async () => {
      const { container } = renderWindow();
      guestPresses(view(container), { ctrlKey: true, key: "l" });

      await userEvent.keyboard("{Escape}");

      expect(view(container)).toHaveFocus();
    });

    // Hiding the bar drops the focused field, which must not leave the window
    // with no keyboard or load its page again.
    it("keeps its page, and gives it the keyboard, as its bar is hidden from the address", async () => {
      const { container, rerender } = renderWindow();
      const page = view(container);
      guestPresses(page, { ctrlKey: true, key: "l" });

      rerender(keysWindow({ barHiddenAt: "https://example.com" }));

      await waitFor(() => {
        expect(page).toHaveFocus();
      });
      expect(view(container)).toBe(page);
    });

    // As in Chrome, a window with no address bar has nowhere to go.
    it("leaves the keyboard in the page of a window with no address bar", () => {
      const { container } = render(
        keysWindow({ barHiddenAt: "https://example.com" }),
      );
      act(() => {
        view(container).focus();
      });

      guestPresses(view(container), { ctrlKey: true, key: "l" });

      expect(view(container)).toHaveFocus();
    });

    it("leaves a chord that is not a browser's alone", () => {
      const { container } = renderWindow();
      const calls = driven(view(container));
      const asked = zoomable(view(container), 1);

      guestPresses(view(container), { ctrlKey: true, key: "q" });

      expect(calls).toStrictEqual([]);
      expect(asked).toStrictEqual([]);
    });

    it("zooms a step from wherever the page is", () => {
      const { container } = renderWindow();
      const asked = zoomable(view(container), 1.25);

      guestPresses(view(container), { ctrlKey: true, key: "=" });
      guestPresses(view(container), { ctrlKey: true, key: "-" });
      guestPresses(view(container), { ctrlKey: true, key: "0" });

      expect(asked).toStrictEqual([1.5, 1.25, 1]);
    });

    // The engine turns Ctrl+wheel over the page into a zoom request, which uses
    // the same steps as the keys.
    it("zooms when the wheel asks it to", () => {
      const { container } = renderWindow();
      const asked = zoomable(view(container), 1);

      fireEvent(view(container), new Event(WEBVIEW_ZOOM_OUT_REQUEST_EVENT));

      expect(asked).toStrictEqual([0.9]);
    });

    it("zooms from the buttons in its bar", async () => {
      const { container } = renderWindow();
      // Zoomed already: the buttons show only then.
      const asked = zoomable(view(container), 1.1);

      await userEvent.click(control("Zoom in"));

      expect(asked).toStrictEqual([1.25]);
    });

    it("says what it zoomed to", async () => {
      const { container } = renderWindow();
      zoomable(view(container), 1);
      // Over no link, as the engine's element starts, so the zoom is the only
      // status.
      hovers(view(container), "");

      guestPresses(view(container), { ctrlKey: true, key: "+" });

      expect(await screen.findByRole("dialog")).toHaveTextContent("110%");
    });

    // Another window opening over it, or a tab over it, left its popup over
    // that window.
    it.each([
      ["another window takes the focus", { focused: false }],
      ["another tab covers it", { covered: true }],
    ])("hides what it zoomed to once %s", async (_, outOfView) => {
      const { container, rerender } = renderWindow();
      zoomable(view(container), 1);
      hovers(view(container), "");
      guestPresses(view(container), { ctrlKey: true, key: "+" });
      await screen.findByRole("dialog");

      rerender(keysWindow(outOfView));

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).toBeNull();
      });
    });
  });

  // The engine sends what was under a right click; the window draws the menu.
  describe("site permissions", () => {
    type Kind = Pick<
      ComponentProps<typeof BrowserWindow>,
      "barHiddenAt" | "isPrivate" | "popupWindow"
    > &
      Partial<
        Pick<ComponentProps<typeof BrowserWindow>, "domicile" | "focused">
      >;

    const permissionsWindow = (kind: Kind = {}) => (
      <BrowserWindow
        behindPanel={false}
        clickThrough={false}
        covered={false}
        depth={0}
        domicile={silentDomicile}
        focused
        {...kind}
        dragging={false}
        frame={FRAME}
        fullscreen={false}
        motion="resting"
        onDescription={noDescription}
        onFocusRequest={() => undefined}
        onIcon={noIcon}
        onMotionEnded={nothingEnded}
        onPageFullscreen={noFullscreen}
        onReach={() => undefined}
        onSearchPages={() => undefined}
        rect={ON_SCREEN}
        resizing={false}
        window="1"
      />
    );

    const renderWindow = (kind: Kind = {}) => render(permissionsWindow(kind));

    /** Fires a camera request from the page, recording its answers. */
    const asksForTheCamera = (
      element: HTMLWebViewElement,
      answers: string[],
      origin = "https://example.com",
    ): void => {
      fireEvent(
        element,
        Object.assign(
          new Event(WEBVIEW_PERMISSION_REQUEST_EVENT, { cancelable: true }),
          {
            allow: () => {
              answers.push("allow");
            },
            deny: () => undefined,
            dismiss: () => {
              answers.push("dismiss");
            },
            origin,
            permissions: ["camera"],
          },
        ),
      );
    };

    // Such as Vimium's, whose frame in a page asks for the clipboard.
    it.each([
      ["the address bar's panel", {}],
      ["the request over the page", { popupWindow: 7 }],
    ])("names an extension that asks in %s", async (_, kind) => {
      const id = "dbepggeogbaibhgnhhndojpepiihcmeb";
      const fake = new FakeDesktop();
      fake.set({
        extensions: {
          installed: [
            {
              configured: [],
              enabled: true,
              fileAccess: undefined,
              fromConfig: false,
              icon: "",
              id,
              name: "Vimium",
              optionsUrl: undefined,
              siteAccess: undefined,
              sites: [],
              userScripts: undefined,
            },
          ],
        },
      });
      const { container } = renderWindow({ ...kind, domicile: fake.domicile });
      asksForTheCamera(view(container), [], `chrome-extension://${id}`);

      expect(await screen.findByText("Vimium")).toBeInTheDocument();
      expect(screen.queryByText(id)).toBeNull();
    });

    it("answers the page's request from the panel it opens", async () => {
      const answers: string[] = [];
      const { container } = renderWindow();
      asksForTheCamera(view(container), answers);

      // One prompt: the panel's, and none over the page.
      await pressOnceRead(await screen.findByRole("button", { name: "Allow" }));

      expect(answers).toStrictEqual(["allow"]);
    });

    /** Refuses the page's request to download several files. */
    const refusesDownloads = async (element: HTMLWebViewElement) => {
      fireEvent(
        element,
        Object.assign(
          new Event(WEBVIEW_PERMISSION_REQUEST_EVENT, { cancelable: true }),
          {
            allow: () => undefined,
            deny: () => undefined,
            dismiss: () => undefined,
            origin: "https://example.com",
            permissions: ["automatic-downloads"],
          },
        ),
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "Block" }),
      );
      return screen.getByRole("button", { name: "Downloads blocked" });
    };

    it("allows a site's downloads again after refusing them", async () => {
      const { container } = renderWindow();
      const element = view(container);
      const stored: string[][] = [];
      element.setSitePermission = (...setting) => {
        stored.push(setting);
      };

      await userEvent.click(await refusesDownloads(element));
      await userEvent.click(
        await screen.findByRole("button", {
          name: "Always allow on this site",
        }),
      );

      expect(stored).toStrictEqual([["automatic-downloads", "allow"]]);
      expect(
        screen.queryByRole("button", { name: "Downloads blocked" }),
      ).toBeNull();
    });

    // A reload lets the page ask again.
    it("no longer says downloads are blocked after a reload", async () => {
      const { container } = renderWindow();
      const element = view(container);
      element.reload = () => undefined;
      await refusesDownloads(element);

      await userEvent.click(screen.getByRole("button", { name: "Reload" }));

      expect(
        screen.queryByRole("button", { name: "Downloads blocked" }),
      ).toBeNull();
    });

    // With no address bar there is no panel, and the page waited forever.
    it.each([
      ["a window with its bar hidden", { barHiddenAt: "https://example.com" }],
      ["an extension's popup window", { popupWindow: 7 }],
    ])("answers the page's request over the page in %s", async (_, kind) => {
      const answers: string[] = [];
      const { container } = renderWindow(kind);
      asksForTheCamera(view(container), answers);

      const request = screen.getByRole("region", { name: "Request" });
      expect(request).toHaveTextContent("example.com wants to use");
      await pressOnceRead(
        within(request).getByRole("button", { name: "Allow" }),
      );

      expect(answers).toStrictEqual(["allow"]);
      expect(screen.queryByRole("region", { name: "Request" })).toBeNull();
    });

    // The page keeps the keyboard as it asks, as with the address bar's panel.
    it("dismisses the request over the page with Escape", async () => {
      const answers: string[] = [];
      const { container, rerender } = renderWindow({
        focused: false,
        popupWindow: 7,
      });
      asksForTheCamera(view(container), answers);
      const request = screen.getByRole("region", { name: "Request" });

      rerender(permissionsWindow({ popupWindow: 7 }));
      await waitFor(() => {
        expect(request.parentElement).toHaveFocus();
      });
      await userEvent.keyboard("{Enter}");
      expect(answers).toStrictEqual([]);

      await userEvent.keyboard("{Escape}");
      expect(answers).toStrictEqual(["dismiss"]);
    });

    it("answers a fullscreen page's request over the page", async () => {
      const answers: string[] = [];
      const { container } = renderWindow();
      Object.defineProperty(view(container), "pageFullscreen", { value: true });
      fireEvent(
        view(container),
        new Event(WEBVIEW_PAGE_FULLSCREEN_CHANGE_EVENT),
      );
      asksForTheCamera(view(container), answers);

      await pressOnceRead(screen.getByRole("button", { name: "Allow" }));

      expect(answers).toStrictEqual(["allow"]);
    });

    it("keeps asking as the bar is hidden", async () => {
      const answers: string[] = [];
      const { container, rerender } = renderWindow();
      asksForTheCamera(view(container), answers);
      rerender(permissionsWindow({ barHiddenAt: "https://example.com" }));

      await pressOnceRead(
        within(screen.getByRole("region", { name: "Request" })).getByRole(
          "button",
          { name: "Allow" },
        ),
      );

      expect(answers).toStrictEqual(["allow"]);
    });

    // An agent's screenshot and snapshot leave out what is marked.
    it("marks a private page's request over the page as private", () => {
      const { container } = renderWindow({ isPrivate: true, popupWindow: 7 });
      asksForTheCamera(view(container), []);

      expect(
        screen
          .getByRole("region", { name: "Request" })
          .closest("[data-domicile-private]"),
      ).not.toBeNull();
    });

    it("marks a private page's link bubble as private", () => {
      const { container } = renderWindow({ isPrivate: true, popupWindow: 7 });
      const element = view(container);
      Object.defineProperty(element, "targetUrl", {
        value: "https://example.com/inbox",
      });
      fireEvent(element, new Event(WEBVIEW_TARGET_URL_CHANGE_EVENT));

      expect(
        screen
          .getByRole("status", { name: "Link" })
          .closest("[data-domicile-private]"),
      ).not.toBeNull();
    });

    it("stores a setting on the page's site", async () => {
      const stored: string[] = [];
      const { container } = renderWindow();
      const element = view(container);
      Object.assign(element, {
        setSitePermission: (permission: string, setting: string) => {
          stored.push(`${permission} ${setting}`);
        },
        sitePermissions: () => ({ camera: "ask" }),
      });
      fireEvent(element, new Event(WEBVIEW_SITE_PERMISSIONS_CHANGE_EVENT));

      await userEvent.click(control("Site permissions"));
      await userEvent.click(
        await screen.findByRole("combobox", { name: "Camera" }),
      );
      await userEvent.click(screen.getByRole("option", { name: "Block" }));

      expect(stored).toStrictEqual(["camera block"]);
    });
  });

  // The engine draws no chooser for WebHID, WebUSB or Web Serial.
  describe("a device its page asks for", () => {
    it("connects the device picked over the page", async () => {
      const answers: string[] = [];
      const { container } = render(
        <BrowserWindow
          barHiddenAt="https://example.com"
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      fireEvent(
        view(container),
        Object.assign(
          new Event(WEBVIEW_DEVICE_REQUEST_EVENT, { cancelable: true }),
          {
            cancel: () => undefined,
            choose: (ids: readonly number[]) => {
              answers.push(`choose ${ids.join(",")}`);
            },
            devices: () => [{ id: 1, name: "Nano X" }],
            listed: true,
            multiple: false,
            title: "example.com wants to connect to a HID device",
          },
        ),
      );

      // The page waits on it, so a focused window gives it the keyboard.
      await waitFor(() => {
        expect(
          screen.getByRole("alertdialog", {
            name: "example.com wants to connect to a HID device",
          }),
        ).toHaveFocus();
      });

      await userEvent.click(
        await screen.findByRole("radio", { name: "Nano X" }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Connect" }));

      expect(answers).toStrictEqual(["choose 1"]);
    });
  });

  // The engine draws no dialog for a link for an application.
  describe("a link for an application its page opens", () => {
    it("asks over the page, naming the application, and opens it", async () => {
      const answers: string[] = [];
      const apps = fakeDesktop(
        {},
        () => ({ code: 0, stderr: "", stdout: "zoom.desktop\n" }),
        undefined,
        { installed: [installedApp("zoom.desktop", "Zoom")] },
      );
      const { container } = render(
        <BrowserWindow
          barHiddenAt="https://zoom.us"
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={{
            ...silentDomicile,
            apps: apps.apps,
            dbus: apps.dbus,
            files: { ...silentDomicile.files, ...apps.files },
            processes: { ...silentDomicile.processes, ...apps.processes },
          }}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      const asks = (url: string) => {
        fireEvent(
          view(container),
          Object.assign(
            new Event(WEBVIEW_EXTERNAL_APP_EVENT, { cancelable: true }),
            {
              dismiss: () => undefined,
              mayRemember: true,
              open: (remember: boolean) => {
                answers.push(`open ${url} ${String(remember)}`);
              },
              origin: "https://zoom.us",
              url,
            },
          ),
        );
      };
      asks("zoommtg://zoom.us/join?confno=1");

      // The page waits on it, so a focused window gives it the keyboard.
      await waitFor(() => {
        expect(
          screen.getByRole("alertdialog", { name: "Open Zoom?" }),
        ).toHaveFocus();
      });

      // Another link starts over, rather than on the button for the first.
      act(() => {
        screen.getByRole("button", { name: "Open Zoom" }).focus();
      });
      asks("zoommtg://zoom.us/join?confno=2");
      await waitFor(() => {
        expect(
          screen.getByRole("alertdialog", { name: "Open Zoom?" }),
        ).toHaveFocus();
      });
      await pressOnceRead(screen.getByRole("button", { name: "Open Zoom" }));

      expect(answers).toStrictEqual([
        "open zoommtg://zoom.us/join?confno=2 false",
      ]);
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
  });

  // The engine draws no sign-in dialog.
  describe("a sign-in its site asks for", () => {
    it("asks for it over the page", async () => {
      const answers: string[] = [];
      const { container } = render(
        <BrowserWindow
          barHiddenAt="http://router.home"
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      fireEvent(
        view(container),
        Object.assign(new Event(WEBVIEW_SIGN_IN_EVENT, { cancelable: true }), {
          dismiss: () => undefined,
          proxy: false,
          realm: "Router",
          secure: false,
          signIn: (username: string, password: string) => {
            answers.push(`sign in ${username} ${password}`);
          },
          url: "http://router.home/",
        }),
      );

      const dialog = await screen.findByRole("alertdialog", {
        name: "Sign in to router.home",
      });
      const username = within(dialog).getByLabelText("Username");
      // The page waits on it, so a focused window gives it the keyboard.
      await waitFor(() => {
        expect(username).toHaveFocus();
      });
      await userEvent.type(username, "admin");
      await userEvent.type(
        within(dialog).getByLabelText("Password"),
        "hunter2{Enter}",
      );

      expect(answers).toStrictEqual(["sign in admin hunter2"]);
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    // The engine withdraws one for a newer one in one go.
    it("starts empty for another server that asks in its place", async () => {
      const { container } = render(
        <BrowserWindow
          barHiddenAt="http://router.home"
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      const asks = (url: string) => {
        view(container).dispatchEvent(
          Object.assign(
            new Event(WEBVIEW_SIGN_IN_EVENT, { cancelable: true }),
            {
              dismiss: () => undefined,
              proxy: false,
              realm: "",
              secure: true,
              signIn: () => undefined,
              url,
            },
          ),
        );
      };
      act(() => {
        asks("https://router.home/");
      });
      await userEvent.type(await screen.findByLabelText("Username"), "admin");
      await userEvent.type(screen.getByLabelText("Password"), "hunter2");
      act(() => {
        view(container).dispatchEvent(
          new Event(WEBVIEW_SIGN_IN_WITHDRAWN_EVENT),
        );
        asks("https://printer.home/");
      });

      expect(
        screen.getByRole("alertdialog", { name: "Sign in to printer.home" }),
      ).toBeInTheDocument();
      expect(screen.getByLabelText("Username")).toHaveValue("");
      expect(screen.getByLabelText("Password")).toHaveValue("");
    });
  });

  // The engine draws no "Sign in with" account chooser.
  describe("a provider its site signs in with", () => {
    const renderWindow = (opens: (url: string) => void = () => undefined) =>
      render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={{
            ...silentDomicile,
            browser: { ...silentDomicile.browser, open: opens },
          }}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );

    /** The accounts step, from the site's button or offered unasked. */
    const asksWithAccounts = (
      element: HTMLElement,
      button: boolean,
      answers: string[],
    ) => {
      fireEvent(
        element,
        Object.assign(new Event(WEBVIEW_IDENTITY_EVENT, { cancelable: true }), {
          accounts: () => [
            {
              identifier: "alex@idp.example",
              name: "Alex Rivera",
              picture: "",
              provider: 0,
              returning: false,
              shared: ["name"],
            },
          ],
          automatic: false,
          button,
          choose: (account: number) => {
            answers.push(`choose ${account}`);
          },
          dismiss: () => undefined,
          error: "",
          errorUrl: "",
          frameSite: "",
          moreDetails: () => undefined,
          providers: () => [
            {
              addAccount: false,
              icon: "",
              name: "idp.example",
              privacyPolicy: "https://news.example/privacy",
              signedOut: false,
              termsOfService: "",
            },
          ],
          purpose: "sign-in",
          signInToProvider: () => undefined,
          site: "news.example",
          step: "accounts",
        }),
      );
    };

    it("asks over the page after the site's button, with the keyboard", async () => {
      const answers: string[] = [];
      const { container } = renderWindow();
      asksWithAccounts(view(container), true, answers);

      const dialog = await screen.findByRole("alertdialog", {
        name: "Sign in to news.example with idp.example",
      });
      // The page waits on it, so a focused window gives it the keyboard.
      await waitFor(() => {
        expect(dialog).toHaveFocus();
      });
      await pressOnceRead(
        within(dialog).getByRole("button", { name: "Continue as Alex" }),
      );

      expect(answers).toStrictEqual(["choose 0"]);
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    it("leaves the page the keyboard when the site offers it unasked", async () => {
      const { container } = renderWindow();
      asksWithAccounts(view(container), false, []);

      const card = await screen.findByRole("dialog", {
        name: "Sign in to news.example with idp.example",
      });

      expect(card.contains(document.activeElement)).toBe(false);
    });

    it("opens the site's privacy policy in a browser window", async () => {
      const opened = Promise.withResolvers<string>();
      const { container } = renderWindow(opened.resolve);
      asksWithAccounts(view(container), true, []);

      await userEvent.click(
        await screen.findByRole("link", { name: "privacy policy" }),
      );

      expect(await opened.promise).toBe("https://news.example/privacy");
    });
  });

  // The engine leaves a failed page blank.
  describe("a page that failed to load", () => {
    it("draws the error over it, and tries again", async () => {
      const reloads: string[] = [];
      const { container } = render(
        <BrowserWindow
          barHiddenAt="https://example.invalid"
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      const element = view(container);
      Object.defineProperties(element, {
        pageFailure: { configurable: true, value: "network" },
        pageFailureCanProceed: { configurable: true, value: false },
        pageFailureError: {
          configurable: true,
          value: "ERR_NAME_NOT_RESOLVED",
        },
        pageFailureHttpStatus: { configurable: true, value: 0 },
        pageFailureUrl: {
          configurable: true,
          value: "https://example.invalid/",
        },
        reload: {
          configurable: true,
          value: () => {
            reloads.push("reload");
          },
        },
      });
      fireEvent(element, new Event(WEBVIEW_PAGE_FAILURE_CHANGE_EVENT));

      const again = await screen.findByRole("button", { name: "Try again" });
      expect(
        screen.getByRole("heading", { name: "Can't reach example.invalid" }),
      ).toBeTruthy();
      // A focused window gives it the keyboard.
      await waitFor(() => {
        expect(again).toHaveFocus();
      });
      await userEvent.click(again);

      expect(reloads).toStrictEqual(["reload"]);
    });
  });

  // The engine draws no file access, certificate, pairing or extension dialog.
  describe("a prompt its page needs answered", () => {
    it("asks it over the page", async () => {
      const answers: string[] = [];
      const { container } = render(
        <BrowserWindow
          barHiddenAt="https://vscode.dev"
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      fireEvent(
        view(container),
        Object.assign(new Event(WEBVIEW_PROMPT_EVENT, { cancelable: true }), {
          accept: (choice = 0, text = "") => {
            answers.push(`accept ${choice} ${text}`);
          },
          details: ["/home/ada/notes.md"],
          dismiss: () => undefined,
          kind: "file-edit",
          origin: "https://vscode.dev",
          pin: "",
          subject: "notes.md",
        }),
      );

      const dialog = await screen.findByRole("alertdialog", {
        name: "Let vscode.dev edit notes.md?",
      });
      // The page waits on it, so a focused window gives it the keyboard.
      await waitFor(() => {
        expect(dialog).toHaveFocus();
      });
      await pressOnceRead(
        within(dialog).getByRole("button", { name: "Allow" }),
      );

      expect(answers).toStrictEqual(["accept 0 "]);
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
  });

  // The engine draws no dialog for alert, confirm, prompt or beforeunload.
  describe("a dialog its page opens", () => {
    it("answers it over the page", async () => {
      const answers: string[] = [];
      const { container } = render(
        <BrowserWindow
          barHiddenAt="https://example.com"
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      fireEvent(
        view(container),
        Object.assign(new Event(WEBVIEW_DIALOG_EVENT, { cancelable: true }), {
          accept: () => {
            answers.push("accept");
          },
          defaultValue: "",
          dialogType: "confirm",
          dismiss: () => undefined,
          message: "Leave?",
          origin: "https://example.com",
        }),
      );

      const ok = within(
        await screen.findByRole("alertdialog", { name: "example.com says" }),
      ).getByRole("button", { name: "OK" });
      // The page waits on it, so a focused window gives it the keyboard.
      await waitFor(() => {
        expect(ok).toHaveFocus();
      });
      await userEvent.click(ok);

      expect(answers).toStrictEqual(["accept"]);
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    // A window arriving with a workspace switch is off screen when it takes
    // focus. Focus that scrolled it into view would scroll the whole desk,
    // breaking the slide.
    it("focuses it without scrolling", async () => {
      const scrolling: boolean[] = [];
      // `focus` is the platform's, so it is patched rather than injected.
      const unpatch = patchElements("focus", (original) => {
        const focus = original?.value as HTMLElement["focus"];
        return {
          value: onElement((element, options?: FocusOptions) => {
            if (element.closest("[role=alertdialog]") !== null) {
              scrolling.push(options?.preventScroll !== true);
            }
            focus.call(element, options);
          }),
        };
      });
      try {
        const { container } = render(
          <BrowserWindow
            barHiddenAt="https://example.com"
            behindPanel={false}
            clickThrough={false}
            covered={false}
            depth={0}
            domicile={silentDomicile}
            dragging={false}
            focused
            frame={FRAME}
            fullscreen={false}
            motion="arriving-from-end"
            onDescription={noDescription}
            onFocusRequest={() => undefined}
            onIcon={noIcon}
            onMotionEnded={nothingEnded}
            onPageFullscreen={noFullscreen}
            onReach={() => undefined}
            onSearchPages={() => undefined}
            rect={ON_SCREEN}
            resizing={false}
            window="1"
          />,
        );
        fireEvent(
          view(container),
          Object.assign(new Event(WEBVIEW_DIALOG_EVENT, { cancelable: true }), {
            accept: () => undefined,
            defaultValue: "",
            dialogType: "alert",
            dismiss: () => undefined,
            message: "Hi",
            origin: "https://example.com",
          }),
        );

        const ok = within(
          await screen.findByRole("alertdialog", { name: "example.com says" }),
        ).getByRole("button", { name: "OK" });
        await waitFor(() => {
          expect(ok).toHaveFocus();
        });
        expect(scrolling).toStrictEqual([false]);
      } finally {
        unpatch();
      }
    });

    // Closing a background tab asks there, as Chrome switches to the tab.
    it("raises its window for a beforeunload", async () => {
      await new Promise<void>((resolve) => {
        const { container } = render(
          <BrowserWindow
            behindPanel={false}
            clickThrough={false}
            covered={false}
            depth={0}
            domicile={silentDomicile}
            dragging={false}
            focused={false}
            frame={FRAME}
            fullscreen={false}
            motion="resting"
            onDescription={noDescription}
            onFocusRequest={resolve}
            onIcon={noIcon}
            onMotionEnded={nothingEnded}
            onPageFullscreen={noFullscreen}
            onReach={() => undefined}
            onSearchPages={() => undefined}
            rect={ON_SCREEN}
            resizing={false}
            window="1"
          />,
        );
        fireEvent(
          view(container),
          Object.assign(new Event(WEBVIEW_DIALOG_EVENT, { cancelable: true }), {
            accept: () => undefined,
            defaultValue: "",
            dialogType: "beforeunload",
            dismiss: () => undefined,
            message: "",
            origin: "https://example.com",
          }),
        );
      });

      expect(
        await screen.findByRole("alertdialog", { name: "Leave site?" }),
      ).toBeInTheDocument();
    });
  });

  describe("a context menu its page asks for", () => {
    const renderWindow = (
      opens: (url: string) => void = () => undefined,
      opensPrivately: (url: string) => void = () => undefined,
      isPrivate = false,
    ) =>
      render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={{
            ...silentDomicile,
            browser: {
              ...silentDomicile.browser,
              open: opens,
              openPrivate: opensPrivately,
            },
          }}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          isPrivate={isPrivate}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );

    const menuItem = (name: string): Promise<HTMLElement> =>
      screen.findByRole("menuitem", { name: new RegExp(`^${name}`, "u") });

    it("draws the page's menu, with nothing in particular under the click", async () => {
      const { container } = renderWindow();
      zoomable(view(container), 1);
      asksForAMenu(view(container), {});

      const menu = await screen.findByRole("menu", { name: "Page" });
      expect(
        [...menu.querySelectorAll("[role=menuitem]")].map(
          (item) => item.textContent,
        ),
      ).toEqual([
        "BackAlt+←",
        "ForwardAlt+→",
        "ReloadCtrl+R",
        "Zoom inCtrl++",
        "Zoom outCtrl+−",
        "Print…Ctrl+Shift+P",
        "Pick elements…Ctrl+Shift+C",
        "InspectCtrl+Shift+I",
      ]);
    });

    it("draws extensions' items above Inspect, and runs one", async () => {
      const { container } = renderWindow();
      const ran = asksForAMenu(view(container), {
        extensionItems: JSON.stringify([
          {
            checked: false,
            enabled: true,
            id: 3,
            label: "Save to Vault",
            type: "normal",
            visible: true,
          },
        ]),
      });

      const menu = await screen.findByRole("menu", { name: "Page" });
      expect(
        [...menu.querySelectorAll("[role=menuitem]")]
          .map((item) => item.textContent)
          .slice(-3),
      ).toEqual([
        "Save to Vault",
        "Pick elements…Ctrl+Shift+C",
        "InspectCtrl+Shift+I",
      ]);
      await userEvent.click(await menuItem("Save to Vault"));

      expect(ran).toStrictEqual(["extension item 3"]);
    });

    it("drives the view from the page's history", async () => {
      const { container } = renderWindow();
      const element = view(container);
      historyReaches(element, true, false);
      const calls: string[] = [];
      element.goBack = () => {
        calls.push("back");
      };
      asksForAMenu(element, {});

      await userEvent.click(await menuItem("Back"));

      expect(calls).toStrictEqual(["back"]);
    });

    it("opens a link in a window of its own", async () => {
      const opened = Promise.withResolvers<string>();
      const { container } = renderWindow(opened.resolve);
      asksForAMenu(view(container), { linkUrl: "https://example.com/opened" });

      await userEvent.click(await menuItem("Open link in new window"));

      expect(await opened.promise).toBe("https://example.com/opened");
    });

    it("opens a link from a private window in a private window", async () => {
      const opened = Promise.withResolvers<string>();
      const { container } = renderWindow(
        () => {
          opened.reject(new Error("opened an ordinary window"));
        },
        opened.resolve,
        true,
      );
      asksForAMenu(view(container), { linkUrl: "https://example.com/opened" });

      await userEvent.click(await menuItem("Open link in new window"));

      expect(await opened.promise).toBe("https://example.com/opened");
    });

    it("says a private window is private", () => {
      renderWindow(undefined, undefined, true);

      expect(screen.getByText("Private")).toBeInTheDocument();
    });

    it("hands what only the browser can do back to the menu it came from", async () => {
      const { container } = renderWindow();
      const ran = asksForAMenu(view(container), {
        hasImageContents: true,
        linkUrl: "https://example.com/opened",
        mediaType: "image",
        srcUrl: "https://example.com/picture.png",
      });

      await userEvent.click(await menuItem("Copy link address"));
      asksForAMenu(
        view(container),
        {
          hasImageContents: true,
          mediaType: "image",
          srcUrl: "https://example.com/picture.png",
        },
        ran,
      );
      await userEvent.click(await menuItem("Copy image$"));
      asksForAMenu(view(container), {}, ran);
      await userEvent.click(await menuItem("Inspect"));

      expect(ran).toStrictEqual(["copy-link-address", "copy-image", "inspect"]);
    });

    it("opens a search for the selection in a window of its own", async () => {
      const opened = Promise.withResolvers<string>();
      const { container } = renderWindow(opened.resolve);
      asksForAMenu(view(container), {
        canCopy: true,
        selectionText: "domicile",
      });

      await userEvent.click(await menuItem("Search for"));

      expect(await opened.promise).toBe("https://google.com/search?q=domicile");
    });

    it("pastes into the field under the click", async () => {
      const { container } = renderWindow();
      const ran = asksForAMenu(view(container), {
        canPaste: true,
        isEditable: true,
      });

      await userEvent.click(await menuItem("Paste$"));

      expect(ran).toStrictEqual(["paste"]);
    });

    it("puts the chosen spelling in place of a misspelled word", async () => {
      const { container } = renderWindow();
      const ran = asksForAMenu(view(container), {
        isEditable: true,
        misspelledWord: "recieve",
        spellingSuggestions: ["receive", "relieve"],
      });

      await userEvent.click(await menuItem("relieve"));

      expect(ran).toStrictEqual(["replace with relieve"]);
    });
  });

  describe("DevTools", () => {
    it("opens on Ctrl+Shift+I the page left alone", async () => {
      const { container } = render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      const inspected = await new Promise<boolean>((resolve) => {
        view(container).inspect = () => {
          resolve(true);
        };
        guestPresses(view(container), {
          ctrlKey: true,
          key: "I",
          shiftKey: true,
        });
      });
      expect(inspected).toBe(true);
    });
  });

  describe("printing", () => {
    it("prints on Ctrl+Shift+P the page left alone", async () => {
      const { container } = render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );
      const printed = await new Promise<boolean>((resolve) => {
        view(container).print = () => {
          resolve(true);
        };
        guestPresses(view(container), {
          ctrlKey: true,
          key: "P",
          shiftKey: true,
        });
      });
      expect(printed).toBe(true);
    });
  });

  describe("finding in the page", () => {
    const renderWindow = () =>
      render(
        <BrowserWindow
          behindPanel={false}
          clickThrough={false}
          covered={false}
          depth={0}
          domicile={silentDomicile}
          dragging={false}
          focused
          frame={FRAME}
          fullscreen={false}
          motion="resting"
          onDescription={noDescription}
          onFocusRequest={() => undefined}
          onIcon={noIcon}
          onMotionEnded={nothingEnded}
          onPageFullscreen={noFullscreen}
          onReach={() => undefined}
          onSearchPages={() => undefined}
          rect={ON_SCREEN}
          resizing={false}
          window="1"
        />,
      );

    // Ctrl+F pressed in the page, forwarded by the engine.
    it("opens a find bar on Ctrl+F, with the keyboard in it", () => {
      const { container } = renderWindow();

      guestPresses(view(container), { ctrlKey: true, key: "f" });

      expect(findBox()).toHaveFocus();
    });

    // As in Chrome, Ctrl+F with the bar open refocuses it with its text
    // selected.
    it("takes the keyboard back on Ctrl+F with the bar already up", async () => {
      const { container } = renderWindow();
      findable(view(container));
      guestPresses(view(container), { ctrlKey: true, key: "f" });
      await userEvent.type(findBox(), "ab");
      act(() => {
        view(container).focus();
      });

      guestPresses(view(container), { ctrlKey: true, key: "f" });

      expect(findBox()).toHaveFocus();
      expect(findBox()).toHaveProperty("selectionStart", 0);
      expect(findBox()).toHaveProperty("selectionEnd", 2);
    });

    it("finds as the user types, and steps with Enter and Shift+Enter", async () => {
      const { container } = renderWindow();
      const calls = findable(view(container));
      guestPresses(view(container), { ctrlKey: true, key: "f" });

      await userEvent.type(findBox(), "ab");
      await userEvent.keyboard("{Enter}{Shift>}{Enter}{/Shift}");

      expect(calls).toStrictEqual([
        "find a",
        "find ab",
        "find ab",
        "find ab backward",
      ]);
    });

    it("steps from its buttons", async () => {
      const { container } = renderWindow();
      const calls = findable(view(container));
      guestPresses(view(container), { ctrlKey: true, key: "f" });
      await userEvent.type(findBox(), "a");
      finds(view(container), 2, 1);

      await userEvent.click(control("Next match"));
      await userEvent.click(control("Previous match"));

      expect(calls).toStrictEqual(["find a", "find a", "find a backward"]);
    });

    it("says which match it is on, out of how many", async () => {
      const { container } = renderWindow();
      findable(view(container));
      guestPresses(view(container), { ctrlKey: true, key: "f" });
      await userEvent.type(findBox(), "a");

      finds(view(container), 3, 2);

      expect(screen.getByText("2/3")).toBeInTheDocument();
    });

    // As in Chrome, Escape keeps the current match selected and refocuses the
    // page.
    it("stops and hands the page back the keyboard on Escape", async () => {
      const { container } = renderWindow();
      const calls = findable(view(container));
      guestPresses(view(container), { ctrlKey: true, key: "f" });

      await userEvent.keyboard("{Escape}");

      expect(calls).toStrictEqual(["stop"]);
      expect(
        screen.queryByRole("searchbox", { name: "Find in page" }),
      ).toBeNull();
      expect(view(container)).toHaveFocus();
    });

    it("says the count as it changes", async () => {
      const { container } = renderWindow();
      findable(view(container));
      guestPresses(view(container), { ctrlKey: true, key: "f" });
      // The testing library knows no role for `<search>`.
      const status = within(
        findBox().closest("search") as HTMLElement,
      ).getByRole("status");
      expect(status.textContent).toBe("");

      await userEvent.type(findBox(), "a");
      expect(status.textContent).toBe("No matches");
      finds(view(container), 3, 2);

      expect(status.textContent).toBe("2 of 3 matches");
    });

    it("stops from its close button", async () => {
      const { container } = renderWindow();
      const calls = findable(view(container));
      guestPresses(view(container), { ctrlKey: true, key: "f" });

      await userEvent.click(control("Close find bar"));

      expect(calls).toStrictEqual(["stop"]);
      expect(
        screen.queryByRole("searchbox", { name: "Find in page" }),
      ).toBeNull();
    });
  });

  it("hides the window when it is not on screen", () => {
    render(
      <BrowserWindow
        behindPanel={false}
        clickThrough={false}
        covered={false}
        depth={0}
        domicile={silentDomicile}
        dragging={false}
        focused={false}
        frame={FRAME}
        fullscreen={false}
        motion="resting"
        onDescription={noDescription}
        onFocusRequest={() => undefined}
        onIcon={noIcon}
        onMotionEnded={nothingEnded}
        onPageFullscreen={noFullscreen}
        onReach={() => undefined}
        onSearchPages={() => undefined}
        rect={undefined}
        resizing={false}
        window="1"
      />,
    );
    // A hidden element has no accessible name, but it is the only region.
    expect(screen.getByRole("region", { hidden: true })).not.toBeVisible();
  });

  describe("the way it moves", () => {
    usesStylesheet();

    /** Default props; each test overrides what it checks. */
    const windowProps = {
      behindPanel: false,
      clickThrough: false,
      covered: false,
      depth: 0,
      domicile: silentDomicile,
      dragging: false,
      focused: false,
      frame: FRAME,
      fullscreen: false,
      motion: "resting",
      onDescription: noDescription,
      onFocusRequest: () => undefined,
      onIcon: noIcon,
      onMotionEnded: nothingEnded,
      onPageFullscreen: noFullscreen,
      onReach: () => undefined,
      onSearchPages: () => undefined,
      rect: ON_SCREEN,
      resizing: false,
      url: "https://example.com",
      window: "1",
    } as const;

    it("plays the motion it is given", () => {
      render(<BrowserWindow {...windowProps} motion="opening" />);

      expect(globalThis.getComputedStyle(browser()).animation).toContain(
        "windowOpening",
      );
    });

    // The contents and title bar are separate elements. Each must scale about
    // the same point or they would separate.
    it("turns about the middle of its whole frame rather than its own", () => {
      render(<BrowserWindow {...windowProps} motion="opening" />);

      expect(browser()).toHaveStyle({ transformOrigin: "600px 385px" });
    });

    // Resizing the box every frame would lay its page out at every size in
    // between; see `useSettling`.
    it("takes its new box at once, and eases into it from the old one", () => {
      const { played, settler } = recordedSettles();
      const { rerender } = render(
        <BrowserWindow {...windowProps} settler={settler} />,
      );

      rerender(
        <BrowserWindow
          {...windowProps}
          rect={{ ...ON_SCREEN, width: 600 }}
          resizing={false}
          settler={settler}
        />,
      );

      expect(globalThis.getComputedStyle(browser()).transition).not.toContain(
        "inline-size",
      );
      expect(played).toStrictEqual([{ scaleX: 2, scaleY: 1, x: 600, y: 0 }]);
    });

    // Tiled strips share its depth and come later in the page.
    it("eases into another group over the strips it passes", () => {
      const { held, settler } = recordedSettles();
      const { rerender } = render(
        <BrowserWindow {...windowProps} settler={settler} />,
      );

      rerender(
        <BrowserWindow
          {...windowProps}
          crossing
          rect={{ ...ON_SCREEN, width: 600 }}
          resizing={false}
          settler={settler}
        />,
      );

      expect(held).toStrictEqual([CROSSING]);
    });

    // The page draws at its new size before the window gets there, so
    // scaling it with the window would stretch it. The window clips it
    // instead, and it keeps to the window's top left corner.
    it("crops its page to the easing box rather than stretching it", () => {
      const { kept, settler } = recordedSettles();
      const { container, rerender } = render(
        <BrowserWindow {...windowProps} settler={settler} />,
      );

      rerender(
        <BrowserWindow
          {...windowProps}
          rect={{ ...ON_SCREEN, width: 600 }}
          resizing={false}
          settler={settler}
        />,
      );

      const upright = kept[0] ?? [];
      expect(upright).toHaveLength(1);
      expect(upright[0]?.contains(view(container))).toBe(true);
      expect(globalThis.getComputedStyle(browser()).overflow).toBe("hidden");
      expect(
        upright[0] === undefined
          ? undefined
          : globalThis.getComputedStyle(upright[0]).transformOrigin,
      ).toBe("0 0");
    });

    // As an app window keeps its client; see `AppWindow.test.tsx`.
    it("keeps the page at its old size until a shrinking box settles", () => {
      const { ends, settler } = recordedSettles();
      const { container, rerender } = render(
        <BrowserWindow {...windowProps} settler={settler} />,
      );

      rerender(
        <BrowserWindow
          {...windowProps}
          rect={{ ...ON_SCREEN, height: 900, width: 600 }}
          resizing={false}
          settler={settler}
        />,
      );
      const shown = () => {
        const contents = view(container).closest<HTMLElement>("[data-upright]");
        const { blockSize, inlineSize } = contents?.style ?? {};
        return {
          resizing: view(container).hasAttribute("resizing"),
          size: [blockSize, inlineSize],
        };
      };
      const settling = shown();
      act(() => {
        ends[0]?.();
      });

      expect(settling).toStrictEqual({
        resizing: true,
        size: ["", "calc(100% + 600px)"],
      });
      expect(shown()).toStrictEqual({ resizing: false, size: ["", ""] });
    });

    it("follows the pointer exactly while it is being dragged", () => {
      // Easing would make the window trail the pointer.
      const { played, settler } = recordedSettles();
      const { rerender } = render(
        <BrowserWindow {...windowProps} dragging settler={settler} />,
      );

      rerender(
        <BrowserWindow
          {...windowProps}
          dragging
          rect={{ ...ON_SCREEN, x: 40 }}
          resizing={false}
          settler={settler}
        />,
      );

      expect(played).toStrictEqual([undefined]);
    });

    it("stays opaque while it is being dragged", () => {
      render(<BrowserWindow {...windowProps} dragging />);

      // Unset, so it draws at full opacity.
      expect(globalThis.getComputedStyle(browser()).opacity).toBe("");
    });

    // A leaving window still shows its page, but must not pull focus back into
    // its guest.
    it("leaves the keyboard alone while it is leaving", () => {
      const calls: string[] = [];

      render(
        <BrowserWindow
          {...windowProps}
          domicile={recordingDomicile(calls)}
          focused
          motion="closing"
        />,
      );

      expect(calls).toStrictEqual([]);
    });

    it("takes no pointer while it is leaving, and no keyboard can reach it", () => {
      render(<BrowserWindow {...windowProps} motion="leaving-to-start" />);

      expect(globalThis.getComputedStyle(browser()).pointerEvents).toBe("none");
      expect(browser()).toHaveAttribute("inert");
    });

    it("says when it has played its motion out", async () => {
      await new Promise<void>((resolve) => {
        render(
          <BrowserWindow
            {...windowProps}
            motion="closing"
            onMotionEnded={() => {
              resolve();
            }}
          />,
        );
        fireEvent.animationEnd(browser());
      });
    });
  });
});

describe("an Electron app's menu bar", () => {
  /** An entry as the engine lists it, with Electron's defaults. */
  const entry = (fields: object) => ({
    checked: false,
    enabled: true,
    type: "normal",
    visible: true,
    ...fields,
  });

  const MENU = JSON.stringify([
    entry({
      id: 1,
      label: "&File",
      submenu: [
        entry({
          accelerator: "CmdOrCtrl+N",
          id: 2,
          label: "&New Conversation",
        }),
        entry({ accelerator: "CmdOrCtrl+R", id: 3, label: "&Reload" }),
      ],
      type: "submenu",
    }),
    entry({
      id: 4,
      label: "&Edit",
      submenu: [entry({ id: 5, label: "Undo" })],
      type: "submenu",
    }),
  ]);

  /** A browser window "1" whose app set `menu`, and the host's calls. */
  const appWindow = ({
    autoHide = false,
    menu = MENU,
    visible = true,
  } = {}) => {
    const host = new FakeDesktop();
    host.openBrowser("https://claude.test/");
    host.changeBrowser("1", {
      menu,
      menuBarAutoHide: autoHide,
      menuBarVisible: visible,
    });
    const domicile: Domicile = {
      ...host.domicile,
      windows: {
        ...host.domicile.windows,
        focus: () => undefined,
        focusShell: () => undefined,
      },
    };
    const rendered = render(
      <BrowserWindow
        barHiddenAt="https://claude.test/"
        behindPanel={false}
        clickThrough={false}
        covered={false}
        depth={0}
        domicile={domicile}
        dragging={false}
        focused
        frame={FRAME}
        fullscreen={false}
        motion="resting"
        onDescription={noDescription}
        onFocusRequest={() => undefined}
        onIcon={noIcon}
        onMotionEnded={nothingEnded}
        onPageFullscreen={noFullscreen}
        onReach={() => undefined}
        onSearchPages={() => undefined}
        rect={ON_SCREEN}
        resizing={false}
        window="1"
      />,
    );
    const clicks = () =>
      host.calls.filter(([name]) => name === "browser.clickMenu");
    return { clicks, host, rendered };
  };

  const menuBar = () => screen.queryByRole("menubar");

  const guestLetsGo = (
    element: HTMLWebViewElement,
    init: KeyboardEventInit,
  ) => {
    fireEvent(
      element,
      new KeyboardEvent(WEBVIEW_GUEST_KEYUP_EVENT, { bubbles: true, ...init }),
    );
  };

  it("draws the app's menus under the tab, and clicks the entry chosen", async () => {
    const { clicks } = appWindow();

    expect(
      within(menuBar() ?? document.body)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["File", "Edit"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "File" }));
    const file = await screen.findByRole("menu", { name: "File" });
    const entries = within(file).getAllByRole("menuitem");
    expect(entries.map((entry) => entry.textContent)).toEqual([
      "New ConversationCtrl+N",
      "ReloadCtrl+R",
    ]);
    await userEvent.click(entries[0] ?? file);

    expect(clicks()).toEqual([["browser.clickMenu", "1", 2]]);
  });

  it("gives the page the keyboard back once its menus are put away", async () => {
    const { rendered } = appWindow();
    const page = view(rendered.container);
    const file = screen.getByRole("menuitem", { name: "File" });

    await userEvent.click(file);
    const menu = await screen.findByRole("menu", { name: "File" });
    await userEvent.click(within(menu).getAllByRole("menuitem")[0] ?? menu);
    await waitFor(() => {
      expect(page).toHaveFocus();
    });

    await userEvent.click(file);
    await screen.findByRole("menu", { name: "File" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(page).toHaveFocus();
    });

    // A second press on its name puts the menu away.
    await userEvent.click(file);
    await screen.findByRole("menu", { name: "File" });
    await userEvent.click(file);
    await waitFor(() => {
      expect(page).toHaveFocus();
    });
  });

  it("leaves the page alone as the arrow keys move from menu to menu", async () => {
    const { rendered } = appWindow();
    const page = view(rendered.container);
    await userEvent.click(screen.getByRole("menuitem", { name: "File" }));
    await screen.findByRole("menu", { name: "File" });
    let focused = 0;
    page.addEventListener("focus", () => {
      focused += 1;
    });

    await userEvent.keyboard("{ArrowRight}");
    await screen.findByRole("menu", { name: "Edit" });
    await userEvent.keyboard("{ArrowLeft}");
    const file = await screen.findByRole("menu", { name: "File" });

    await waitFor(() => {
      expect(file).toContainElement(document.activeElement as HTMLElement);
    });
    expect(focused).toBe(0);

    // Once they are put away, it is the page's again.
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(page).toHaveFocus();
    });
  });

  it("leaves the keyboard in what a menu's choice opened", async () => {
    const { rendered } = appWindow();
    const page = view(rendered.container);
    await userEvent.click(screen.getByRole("menuitem", { name: "File" }));
    const file = await screen.findByRole("menu", { name: "File" });

    fireEvent.click(within(file).getAllByRole("menuitem")[0] ?? file);
    guestPresses(page, { ctrlKey: true, key: "f" });

    await waitFor(() => {
      expect(file).not.toBeInTheDocument();
    });
    await act(() => Bun.sleep(20));
    expect(findBox()).toHaveFocus();
  });

  it("draws no bar for a window whose app hides it, or sets no menu", () => {
    const { host } = appWindow({ visible: false });

    expect(menuBar()).not.toBeInTheDocument();
    act(() => {
      host.changeBrowser("1", { menu: undefined });
    });
    expect(menuBar()).not.toBeInTheDocument();
  });

  it("draws no bar while one of the app's views is fullscreen", () => {
    const { host, rendered } = appWindow();
    act(() => {
      host.openBrowser("https://video.example/", { parent: "1" });
    });
    const video = rendered.container.querySelector('webview[window="2"]');
    if (video === null) {
      throw new Error("the video's view is not drawn");
    }
    Object.defineProperty(video, "pageFullscreen", { value: true });

    fireEvent(video, new Event(WEBVIEW_PAGE_FULLSCREEN_CHANGE_EVENT));

    expect(screen.queryByRole("menubar")).not.toBeInTheDocument();
  });

  it("runs an accelerator the page left alone instead of the browser's key", () => {
    const { clicks, rendered } = appWindow();
    const element = view(rendered.container);
    const reloads: string[] = [];
    element.reload = () => {
      reloads.push("reload");
    };

    guestPresses(element, { code: "KeyR", ctrlKey: true, key: "r" });

    expect(clicks()).toEqual([["browser.clickMenu", "1", 3]]);
    expect(reloads).toEqual([]);
  });

  it("runs a hidden entry's accelerator, and shows no bar of hidden entries alone", () => {
    const { clicks, rendered } = appWindow({
      menu: JSON.stringify([
        entry({
          accelerator: "CmdOrCtrl+=",
          id: 1,
          label: "Zoom In",
          visible: false,
        }),
      ]),
    });

    expect(menuBar()).not.toBeInTheDocument();
    guestPresses(view(rendered.container), {
      code: "Equal",
      ctrlKey: true,
      key: "=",
    });

    expect(clicks()).toEqual([["browser.clickMenu", "1", 1]]);
  });

  it("keeps the app's page where it is on the browser's keys, which would lose what is unsaved", () => {
    const { host, rendered } = appWindow();
    act(() => {
      host.changeBrowser("1", { isApp: true, profile: undefined });
    });
    const page = view(rendered.container);
    const calls: string[] = [];
    page.reload = () => {
      calls.push("reload");
    };
    page.goBack = () => {
      calls.push("back");
    };
    page.goForward = () => {
      calls.push("forward");
    };

    guestPresses(page, { ctrlKey: true, key: "r" });
    guestPresses(page, { ctrlKey: true, key: "R", shiftKey: true });
    guestPresses(page, { ctrlKey: true, key: "F5" });
    guestPresses(page, { altKey: true, key: "ArrowLeft" });
    guestPresses(page, { altKey: true, key: "ArrowRight" });

    expect(calls).toStrictEqual([]);
  });

  it("runs an accelerator pressed in one of the app's views", () => {
    const { clicks, host, rendered } = appWindow();
    act(() => {
      host.openBrowser("https://claude.test/chat", { parent: "1" });
    });
    const chat = rendered.container.querySelector<HTMLWebViewElement>(
      'webview[window="2"]',
    );
    expect(chat).not.toBeNull();

    guestPresses(chat ?? view(rendered.container), {
      code: "KeyN",
      ctrlKey: true,
      key: "n",
    });

    expect(clicks()).toEqual([["browser.clickMenu", "1", 2]]);
  });

  // An Electron app's page is often in a view, as Claude's is: its uploads
  // and downloads ask from there.
  it("asks for a file one of the app's views wants, as for the window's page", async () => {
    const { host, rendered } = appWindow();
    act(() => {
      host.openBrowser("https://claude.test/chat", { parent: "1" });
    });
    const chat = rendered.container.querySelector<HTMLWebViewElement>(
      'webview[window="2"]',
    );
    expect(chat).not.toBeNull();
    const answers: string[] = [];

    asksForAFile(chat ?? view(rendered.container), answers);

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(pickerBox()).toBeInTheDocument();
    expect(answers).toStrictEqual([]);
  });

  it("leaves the browser's keys pressed in a view alone, as they act on the window's page", () => {
    const { host, rendered } = appWindow();
    act(() => {
      host.changeBrowser("1", { menu: undefined });
      host.openBrowser("https://claude.test/chat", { parent: "1" });
    });
    const element = view(rendered.container);
    const reloads: string[] = [];
    element.reload = () => {
      reloads.push("reload");
    };
    const chat = rendered.container.querySelector<HTMLWebViewElement>(
      'webview[window="2"]',
    );

    guestPresses(chat ?? element, { code: "KeyR", ctrlKey: true, key: "r" });
    expect(reloads).toEqual([]);
    guestPresses(element, { code: "KeyR", ctrlKey: true, key: "r" });
    expect(reloads).toEqual(["reload"]);
  });

  it("opens a menu with Alt and its mnemonic", async () => {
    const { rendered } = appWindow();

    guestPresses(view(rendered.container), {
      altKey: true,
      code: "KeyE",
      key: "e",
    });

    expect(await screen.findByRole("menu", { name: "Edit" })).toBeVisible();
  });

  it("shows an auto-hidden bar on an Alt tap, and not for Alt held for a chord", () => {
    const { rendered } = appWindow({ autoHide: true });
    const element = view(rendered.container);
    expect(menuBar()).not.toBeInTheDocument();

    guestPresses(element, { altKey: true, code: "AltLeft", key: "Alt" });
    guestPresses(element, {
      altKey: true,
      code: "ArrowLeft",
      key: "ArrowLeft",
    });
    guestLetsGo(element, { code: "AltLeft", key: "Alt" });
    expect(menuBar()).not.toBeInTheDocument();

    guestPresses(element, { altKey: true, code: "AltLeft", key: "Alt" });
    guestLetsGo(element, { code: "AltLeft", key: "Alt" });
    expect(menuBar()).toBeInTheDocument();

    guestPresses(element, { altKey: true, code: "AltLeft", key: "Alt" });
    guestLetsGo(element, { code: "AltLeft", key: "Alt" });
    expect(menuBar()).not.toBeInTheDocument();
  });

  // Shift+Alt switches keyboard layouts on many desks.
  it("shows no auto-hidden bar for Alt pressed with another modifier held", () => {
    const { rendered } = appWindow({ autoHide: true });
    const element = view(rendered.container);

    for (const held of ["ctrlKey", "metaKey", "shiftKey"]) {
      guestPresses(element, { altKey: true, [held]: true, key: "Alt" });
      guestLetsGo(element, { [held]: true, key: "Alt" });
      expect(menuBar()).not.toBeInTheDocument();
    }
  });

  // The engine takes the desktop's chords, so the window hears only Alt.
  it("shows no auto-hidden bar for Alt held for the desktop's shortcut", () => {
    const { host, rendered } = appWindow({ autoHide: true });
    const element = view(rendered.container);

    guestPresses(element, { altKey: true, key: "Alt" });
    act(() => {
      host.press("Alt+t");
    });
    guestLetsGo(element, { key: "Alt" });

    expect(menuBar()).not.toBeInTheDocument();
  });
});

// Claude Desktop's window is a title bar page with the chat in a view. The
// keyboard goes back where it was, as Electron's focus manager restores a
// window's focused view.
describe("an Electron app's views and the keyboard", () => {
  /** Window "1" with a chat view "2", worked in as `focused` says. */
  const appWindow = () => {
    const host = new FakeDesktop();
    host.openBrowser("https://claude.test/");
    host.openBrowser("https://claude.test/chat", { parent: "1" });
    const requests: string[] = [];
    const props = {
      barHiddenAt: "https://claude.test/",
      behindPanel: false,
      clickThrough: false,
      covered: false,
      depth: 0,
      domicile: {
        ...host.domicile,
        windows: {
          ...host.domicile.windows,
          focus: () => undefined,
          focusShell: () => undefined,
        },
      },
      dragging: false,
      frame: FRAME,
      fullscreen: false,
      motion: "resting",
      onDescription: noDescription,
      onFocusRequest: () => {
        requests.push("focus");
      },
      onIcon: noIcon,
      onMotionEnded: nothingEnded,
      onPageFullscreen: noFullscreen,
      onReach: () => undefined,
      onSearchPages: () => undefined,
      rect: ON_SCREEN,
      resizing: false,
      url: "https://claude.test/",
      window: "1",
    } as const;
    const rendered = render(<BrowserWindow {...props} focused />);
    const chat = rendered.container.querySelector<HTMLWebViewElement>(
      'webview[window="2"]',
    );
    if (chat === null) {
      throw new Error("test: the window drew no chat view");
    } else {
      const workIn = (focused: boolean) => {
        rendered.rerender(<BrowserWindow {...props} focused={focused} />);
      };
      return { chat, host, page: view(rendered.container), requests, workIn };
    }
  };

  // Claude Desktop ends its window's own page while its chat view covers it, to
  // save memory.
  it("keeps the view over a crashed page's notice, and in the keyboard", () => {
    const { chat, page } = appWindow();
    act(() => {
      chat.focus();
    });

    Object.defineProperty(page, "renderProcessGone", {
      configurable: true,
      value: "killed",
    });
    fireEvent(page, new Event(WEBVIEW_RENDER_PROCESS_CHANGE_EVENT));

    const notice = screen.getByRole("region", { name: "This page crashed" });
    // Later in the document is drawn on top.
    expect(
      notice.compareDocumentPosition(chat) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(chat).toHaveFocus();
  });

  it("gives the keyboard back to the view that had it when the user comes back", () => {
    const { chat, workIn } = appWindow();
    act(() => {
      chat.focus();
    });

    workIn(false);
    expect(chat).not.toHaveFocus();
    workIn(true);

    expect(chat).toHaveFocus();
  });

  it("gives it back to the window's page once the user works there again", () => {
    const { chat, page, workIn } = appWindow();
    act(() => {
      chat.focus();
    });
    act(() => {
      page.focus();
    });

    workIn(false);
    workIn(true);

    expect(page).toHaveFocus();
  });

  it("gives it to the window's page once the view that had it closes", () => {
    const { chat, host, page, workIn } = appWindow();
    act(() => {
      chat.focus();
    });

    workIn(false);
    act(() => {
      host.closeBrowser("2");
    });
    workIn(true);

    expect(page).toHaveFocus();
  });

  // `webContents.focus()` on a view, as Claude's find bar does when it closes.
  it("moves the keyboard to a view that asks for it", () => {
    const { chat, page, requests } = appWindow();
    expect(page).toHaveFocus();

    fireEvent(chat, new Event(WEBVIEW_FOCUS_REQUEST_EVENT, { bubbles: true }));

    expect(chat).toHaveFocus();
    expect(requests).toEqual([]);
  });

  // Claude Desktop focuses its chat view while it still thinks its window has
  // the keyboard. Raising the window for that would take it back from the tab
  // the user just picked in its group.
  it("leaves the window where it is when a view asks while the user is elsewhere", () => {
    const { chat, requests, workIn } = appWindow();
    act(() => {
      chat.focus();
    });
    workIn(false);

    fireEvent(chat, new Event(WEBVIEW_FOCUS_REQUEST_EVENT, { bubbles: true }));

    expect(requests).toEqual([]);
    expect(chat).not.toHaveFocus();
  });

  it("gives a view that asked while the user was elsewhere the keyboard when they come back", () => {
    const { chat, page, requests, workIn } = appWindow();
    workIn(false);
    expect(page).not.toHaveFocus();

    fireEvent(chat, new Event(WEBVIEW_FOCUS_REQUEST_EVENT, { bubbles: true }));
    workIn(true);

    expect(requests).toEqual([]);
    expect(chat).toHaveFocus();
  });

  // `BrowserWindow.focus()`, as an app shows itself.
  it("puts the window in front when its own page asks", () => {
    const { page, requests, workIn } = appWindow();
    workIn(false);

    fireEvent(page, new Event(WEBVIEW_FOCUS_REQUEST_EVENT, { bubbles: true }));

    expect(requests).toEqual(["focus"]);
  });
});

describe("an Electron app's message box", () => {
  const BOX = JSON.stringify({
    buttons: ["Cancel", "Quit"],
    cancelId: 0,
    checkboxChecked: false,
    checkboxLabel: "Don't ask again",
    defaultId: 1,
    detail: "Any conversation still generating will stop.",
    id: 1,
    message: "Quit Claude?",
    title: "Claude",
    type: "question",
  });

  /** A browser window "1" whose app asked `BOX`, and the host's answers. */
  const appWindow = () => {
    const host = new FakeDesktop();
    host.openBrowser("https://claude.test/");
    host.changeBrowser("1", { messageBox: BOX });
    const domicile: Domicile = {
      ...host.domicile,
      windows: {
        ...host.domicile.windows,
        focus: () => undefined,
        focusShell: () => undefined,
      },
    };
    render(
      <BrowserWindow
        barHiddenAt="https://claude.test/"
        behindPanel={false}
        clickThrough={false}
        covered={false}
        depth={0}
        domicile={domicile}
        dragging={false}
        focused
        frame={FRAME}
        fullscreen={false}
        motion="resting"
        onDescription={noDescription}
        onFocusRequest={() => undefined}
        onIcon={noIcon}
        onMotionEnded={nothingEnded}
        onPageFullscreen={noFullscreen}
        onReach={() => undefined}
        onSearchPages={() => undefined}
        rect={ON_SCREEN}
        resizing={false}
        window="1"
      />,
    );
    const answers = () =>
      host.calls.filter(([name]) => name === "browser.answerMessageBox");
    return { answers, host };
  };

  it("shows the box over the window and answers the app", async () => {
    const { answers } = appWindow();

    expect(
      screen.getByRole("alertdialog", { name: "Quit Claude?" }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("switch", { name: "Don't ask again" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Quit" }));

    expect(answers()).toEqual([["browser.answerMessageBox", "1", 1, true, 1]]);
  });

  it("focuses the default button", () => {
    appWindow();

    expect(screen.getByRole("button", { name: "Quit" })).toHaveFocus();
  });

  it("takes the box away once the engine lists none", () => {
    const { host } = appWindow();

    act(() => {
      host.changeBrowser("1", { messageBox: undefined });
    });

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("starts the app's next box, though it reads the same, with its own checkbox", async () => {
    const { host } = appWindow();
    await userEvent.click(
      screen.getByRole("switch", { name: "Don't ask again" }),
    );

    act(() => {
      host.changeBrowser("1", {
        messageBox: JSON.stringify({ ...JSON.parse(BOX), id: 2 }),
      });
    });

    expect(
      screen.getByRole("switch", { name: "Don't ask again" }),
    ).not.toBeChecked();
  });
});

describe("a menu an agent opens", () => {
  const menuIn = (
    domicile: Domicile,
    {
      focused,
      heldByAnAgent,
      unseen = false,
    }: { focused: boolean; heldByAnAgent: boolean; unseen?: boolean },
    reached: string[] = [],
  ) => (
    <BrowserWindow
      behindPanel={false}
      clickThrough={false}
      covered={false}
      depth={0}
      domicile={domicile}
      dragging={false}
      focused={focused}
      frame={FRAME}
      fullscreen={false}
      heldByAnAgent={heldByAnAgent}
      motion="resting"
      onDescription={noDescription}
      onFocusRequest={() => undefined}
      onIcon={noIcon}
      onMotionEnded={nothingEnded}
      onPageFullscreen={noFullscreen}
      onReach={() => {
        reached.push("reached");
      }}
      onSearchPages={() => undefined}
      rect={ON_SCREEN}
      resizing={false}
      unseen={unseen}
      window="1"
    />
  );

  it.each([
    { focused: false, heldByAnAgent: true },
    // By ref, in a window the user's keyboard waits in.
    { focused: true, heldByAnAgent: true },
    // An agent shared only this window has no seat to hold it.
    { focused: false, heldByAnAgent: false },
  ])(
    "leaves the user's keyboard and focus where they are, and works, with %p",
    async (user) => {
      const reached: string[] = [];
      const { container } = render(
        <>
          <input aria-label="Elsewhere" />
          {menuIn(silentDomicile, user, reached)}
        </>,
      );
      const typing = screen.getByRole("textbox", { name: "Elsewhere" });
      typing.focus();
      reached.length = 0;

      const ran = asksForAMenu(view(container), { linkUrl: "https://a.test/" });

      const menu = screen.getByRole("menu", { name: "Page" });
      expect(
        within(menu).queryByRole("menuitem", {
          name: "Open link in new window",
        }),
      ).not.toBeInTheDocument();
      await userEvent.click(
        within(menu).getByRole("menuitem", { name: "Copy link address" }),
      );
      expect(ran).toEqual(["copy-link-address"]);
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(typing).toHaveFocus();
      expect(reached).toEqual([]);
    },
  );

  it("offers no Print…, whose dialog would take the user's keyboard", () => {
    const { container } = render(
      menuIn(silentDomicile, { focused: false, heldByAnAgent: true }),
    );
    asksForAMenu(view(container), {});

    const menu = screen.getByRole("menu", { name: "Page" });
    expect(
      within(menu).getByRole("menuitem", { name: /^Reload/u }),
    ).toBeInTheDocument();
    expect(
      within(menu).queryByRole("menuitem", { name: /^Print/u }),
    ).not.toBeInTheDocument();
  });

  it("runs an extension's items, those in submenus too", async () => {
    const { container } = render(
      menuIn(silentDomicile, { focused: false, heldByAnAgent: true }),
    );
    const entry = { checked: false, enabled: true, visible: true };
    const ran = asksForAMenu(view(container), {
      extensionItems: JSON.stringify([
        {
          ...entry,
          id: 1,
          label: "Vault",
          submenu: [{ ...entry, id: 2, label: "Save", type: "normal" }],
          type: "submenu",
        },
      ]),
    });

    await userEvent.click(
      within(screen.getByRole("group", { name: "Vault" })).getByRole(
        "menuitem",
        { name: "Save" },
      ),
    );

    expect(ran).toEqual(["extension item 2"]);
  });

  it("closes with nothing chosen", async () => {
    const { container } = render(
      menuIn(silentDomicile, { focused: false, heldByAnAgent: true }),
    );
    const ran = asksForAMenu(view(container), {});

    await userEvent.click(screen.getByRole("menuitem", { name: "Close menu" }));

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(ran).toEqual([]);
  });

  it("becomes the user's once they take the window, and stays so", async () => {
    // Their own right click there can open the menu before the seat lets go.
    const { container, rerender } = render(
      menuIn(silentDomicile, { focused: true, heldByAnAgent: true }),
    );
    asksForAMenu(view(container), {});

    rerender(menuIn(silentDomicile, { focused: true, heldByAnAgent: false }));

    await waitFor(() => {
      expect(screen.getByRole("menu", { name: "Page" })).toHaveFocus();
    });
    rerender(menuIn(silentDomicile, { focused: true, heldByAnAgent: true }));
    expect(screen.getByRole("menu", { name: "Page" })).toHaveFocus();
  });

  it("shows only once its window does", () => {
    // Its items lie under what the user sees, where the agent's click on one
    // would land.
    const agents = { focused: false, heldByAnAgent: true };
    const { container, rerender } = render(
      menuIn(silentDomicile, { ...agents, unseen: true }),
    );
    asksForAMenu(view(container), {});
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    rerender(menuIn(silentDomicile, agents));

    expect(screen.getByRole("menu", { name: "Page" })).toBeInTheDocument();
  });

  it("closes once the user takes the window it was left open in", () => {
    const { container, rerender } = render(
      menuIn(silentDomicile, { focused: false, heldByAnAgent: true }),
    );
    asksForAMenu(view(container), {});

    // Their pointer over the window takes nothing.
    rerender(menuIn(silentDomicile, { focused: true, heldByAnAgent: true }));
    expect(screen.getByRole("menu", { name: "Page" })).toBeInTheDocument();
    rerender(menuIn(silentDomicile, { focused: true, heldByAnAgent: false }));

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("leaves the user's keyboard for an Electron app's popup menu too", async () => {
    const host = new FakeDesktop();
    host.openBrowser("https://claude.test/");
    host.changeBrowser("1", {
      popupMenu: JSON.stringify({
        menu: [
          {
            checked: false,
            enabled: true,
            id: 7,
            label: "New Chat",
            type: "normal",
            visible: true,
          },
        ],
        x: 12,
        y: 30,
      }),
    });
    const reached: string[] = [];
    render(
      menuIn(host.domicile, { focused: false, heldByAnAgent: true }, reached),
    );

    await userEvent.click(screen.getByRole("menuitem", { name: "New Chat" }));

    expect(
      host.calls.filter(([name]) => name === "browser.answerPopupMenu"),
    ).toEqual([["browser.answerPopupMenu", "1", 7]]);
    expect(reached).toEqual([]);
  });
});

describe("an Electron app's popup menu", () => {
  /** An entry as the engine lists it, with Electron's defaults. */
  const entry = (fields: object) => ({
    checked: false,
    enabled: true,
    type: "normal",
    visible: true,
    ...fields,
  });

  const POPUP = JSON.stringify({
    menu: [
      entry({ id: 7, label: "New Chat" }),
      entry({ id: 8, label: "", type: "separator" }),
      entry({ id: 9, label: "Settings" }),
    ],
    x: 12,
    y: 30,
  });

  /** A browser window "1" whose app popped `POPUP` up, and its answers. */
  const appWindow = () => {
    const host = new FakeDesktop();
    host.openBrowser("https://claude.test/");
    host.changeBrowser("1", { popupMenu: POPUP });
    const domicile: Domicile = {
      ...host.domicile,
      windows: {
        ...host.domicile.windows,
        focus: () => undefined,
        focusShell: () => undefined,
      },
    };
    render(
      <BrowserWindow
        barHiddenAt="https://claude.test/"
        behindPanel={false}
        clickThrough={false}
        covered={false}
        depth={0}
        domicile={domicile}
        dragging={false}
        focused
        frame={FRAME}
        fullscreen={false}
        motion="resting"
        onDescription={noDescription}
        onFocusRequest={() => undefined}
        onIcon={noIcon}
        onMotionEnded={nothingEnded}
        onPageFullscreen={noFullscreen}
        onReach={() => undefined}
        onSearchPages={() => undefined}
        rect={ON_SCREEN}
        resizing={false}
        window="1"
      />,
    );
    const answers = () =>
      host.calls.filter(([name]) => name === "browser.answerPopupMenu");
    return { answers, host };
  };

  it("draws the app's menu and answers with the entry chosen", async () => {
    const { answers } = appWindow();

    const menu = await screen.findByRole("menu", { name: "Application" });
    const entries = within(menu).getAllByRole("menuitem");
    expect(entries.map((item) => item.textContent)).toEqual([
      "New Chat",
      "Settings",
    ]);
    await userEvent.click(entries[1] ?? menu);

    expect(answers()).toEqual([["browser.answerPopupMenu", "1", 9]]);
  });

  it("answers 0 when the menu is put away with nothing chosen", async () => {
    const { answers } = appWindow();

    await screen.findByRole("menu", { name: "Application" });
    await userEvent.keyboard("{Escape}");

    expect(answers()).toEqual([["browser.answerPopupMenu", "1", 0]]);
  });

  it("takes the menu away once the engine lists none", async () => {
    const { answers, host } = appWindow();
    await screen.findByRole("menu", { name: "Application" });

    act(() => {
      host.changeBrowser("1", { popupMenu: undefined });
    });

    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });
    expect(answers()).toEqual([]);
  });
});

describe("an Electron app's window looks and input", () => {
  usesStylesheet();

  /** A browser window "1" of an Electron app, with its host. */
  const appWindow = () => {
    const host = new FakeDesktop();
    host.openBrowser("https://claude.test/");
    const { container } = render(
      <BrowserWindow
        barHiddenAt="https://claude.test/"
        behindPanel={false}
        clickThrough={false}
        covered={false}
        depth={0}
        domicile={host.domicile}
        dragging={false}
        focused={false}
        frame={FRAME}
        fullscreen={false}
        motion="resting"
        onDescription={noDescription}
        onFocusRequest={() => undefined}
        onIcon={noIcon}
        onMotionEnded={nothingEnded}
        onPageFullscreen={noFullscreen}
        onReach={() => undefined}
        onSearchPages={() => undefined}
        rect={ON_SCREEN}
        resizing={false}
        window="1"
      />,
    );
    return { container, host };
  };

  /** An unfocused window whose page calls `confirm()`, and what it reports. */
  const pageWindow = () => {
    const host = new FakeDesktop();
    host.openBrowser("https://example.com/");
    const told: boolean[] = [];
    const drawing = (focused: boolean) => (
      <BrowserWindow
        behindPanel={false}
        clickThrough={false}
        covered={false}
        depth={0}
        domicile={host.domicile}
        dragging={false}
        focused={focused}
        frame={FRAME}
        fullscreen={false}
        motion="resting"
        onDescription={noDescription}
        onFocusRequest={() => undefined}
        onIcon={noIcon}
        onMotionEnded={nothingEnded}
        onPageFullscreen={noFullscreen}
        onReach={() => undefined}
        onSearchPages={() => undefined}
        onUrgent={(_window, urgent) => {
          told.push(urgent);
        }}
        rect={ON_SCREEN}
        resizing={false}
        window="1"
      />
    );
    const { container, rerender } = render(drawing(false));
    return {
      asks: () => {
        fireEvent(
          view(container),
          Object.assign(new Event(WEBVIEW_DIALOG_EVENT, { cancelable: true }), {
            accept: () => undefined,
            defaultValue: "",
            dialogType: "confirm",
            dismiss: () => undefined,
            message: "Delete it?",
            origin: "https://example.com",
          }),
        );
      },
      drawn: (focused: boolean): HTMLElement => {
        rerender(drawing(focused));
        return browser();
      },
      told,
      withdraws: () => {
        fireEvent(view(container), new Event(WEBVIEW_DIALOG_WITHDRAWN_EVENT));
      },
    };
  };

  /** The box holding the page and the app's views. */
  const pageBox = (container: HTMLElement): HTMLElement => {
    const box = view(container).parentElement;
    if (box === null) {
      throw new Error("test: the page has no box");
    } else {
      return box;
    }
  };

  it("draws no address when its page goes elsewhere, as Electron draws none", () => {
    const host = new FakeDesktop();
    host.openBrowser("file:///opt/notes/index.html", { isApp: true });
    const { container } = render(
      <BrowserWindow
        barHiddenAt="file:///opt/notes/index.html"
        behindPanel={false}
        clickThrough={false}
        covered={false}
        depth={0}
        domicile={host.domicile}
        dragging={false}
        focused={false}
        frame={FRAME}
        fullscreen={false}
        motion="resting"
        onDescription={noDescription}
        onFocusRequest={() => undefined}
        onIcon={noIcon}
        onMotionEnded={nothingEnded}
        onPageFullscreen={noFullscreen}
        onReach={() => undefined}
        onSearchPages={() => undefined}
        rect={ON_SCREEN}
        resizing={false}
        window="1"
      />,
    );

    shows(view(container), "https://notes.example/", "secure");

    expect(
      screen.queryByRole("status", { name: "Address" }),
    ).not.toBeInTheDocument();
  });

  it("still draws none as it closes, after the browser lets it go", () => {
    const host = new FakeDesktop();
    host.openBrowser("file:///opt/notes/index.html", { isApp: true });
    const { container } = render(
      <BrowserWindow
        barHiddenAt="file:///opt/notes/index.html"
        behindPanel={false}
        clickThrough={false}
        covered={false}
        depth={0}
        domicile={host.domicile}
        dragging={false}
        focused={false}
        frame={FRAME}
        fullscreen={false}
        motion="resting"
        onDescription={noDescription}
        onFocusRequest={() => undefined}
        onIcon={noIcon}
        onMotionEnded={nothingEnded}
        onPageFullscreen={noFullscreen}
        onReach={() => undefined}
        onSearchPages={() => undefined}
        rect={ON_SCREEN}
        resizing={false}
        window="1"
      />,
    );

    shows(view(container), "https://notes.example/", "secure");

    act(() => {
      host.domicile.browser.close("1");
    });

    expect(host.domicile.browser.windows).toEqual([]);
    expect(
      screen.queryByRole("status", { name: "Address" }),
    ).not.toBeInTheDocument();
  });

  it("draws as it always does while its app asks nothing of it", () => {
    const { container } = appWindow();

    expect(browser()).not.toHaveAttribute("data-urgent");
    expect(globalThis.getComputedStyle(browser()).pointerEvents).not.toBe(
      "none",
    );
    expect(pageBox(container).style.clipPath).toBe("");
  });

  it("marks itself while its app asks for the user's attention", () => {
    const { host } = appWindow();

    act(() => {
      host.changeBrowser("1", { urgent: true });
    });
    expect(browser()).toHaveAttribute("data-urgent");

    act(() => {
      host.changeBrowser("1", { urgent: false });
    });
    expect(browser()).not.toHaveAttribute("data-urgent");
  });

  it("wants attention for a message its page waits on, until it has the keyboard", () => {
    const element = pageWindow();
    const { asks, drawn } = element;
    expect(drawn(false)).not.toHaveAttribute("data-urgent");

    asks();
    expect(drawn(false)).toHaveAttribute("data-urgent");
    expect(drawn(true)).not.toHaveAttribute("data-urgent");
    // The user has seen it, and left it for later.
    expect(drawn(false)).not.toHaveAttribute("data-urgent");
    expect(element.told).toStrictEqual([false, true, false]);
  });

  it("stops wanting attention once the message is withdrawn", () => {
    const { asks, drawn, withdraws } = pageWindow();

    asks();
    withdraws();

    expect(drawn(false)).not.toHaveAttribute("data-urgent");
  });

  it("wants no attention for a message in the window with the keyboard", () => {
    const { asks, drawn, told } = pageWindow();
    drawn(true);

    asks();

    expect(drawn(true)).not.toHaveAttribute("data-urgent");
    expect(told).toStrictEqual([false]);
  });

  it("lets the pointer through while its app ignores the mouse", () => {
    const { host } = appWindow();

    act(() => {
      host.changeBrowser("1", { ignoresPointer: true });
    });

    expect(globalThis.getComputedStyle(browser()).pointerEvents).toBe("none");
  });

  it("draws its page and takes input only within its app's shape", () => {
    const { container, host } = appWindow();

    act(() => {
      host.changeBrowser("1", {
        shape: JSON.stringify([{ height: 40, width: 30, x: 1, y: 2 }]),
      });
    });
    expect(pageBox(container).style.clipPath).toBe('path("M1 2h30v40h-30Z")');

    act(() => {
      host.changeBrowser("1", { shape: undefined });
    });
    expect(pageBox(container).style.clipPath).toBe("");
  });
});

describe("the address bar's controls and the page behind them", () => {
  const BITWARDEN = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

  const PERSONAL = {
    color: "#0d9488",
    configSites: [],
    enabledExtensions: [],
    extensions: [BITWARDEN],
    id: "personal",
    isDefault: true,
    isDefaultPrivate: false,
    isPrivate: false,
    lockedExtensions: [],
    name: "Personal",
    pinnedSites: [],
  };

  const WORK = {
    ...PERSONAL,
    extensions: [],
    id: "work",
    isDefault: false,
    name: "Work",
  };

  const SECRET = {
    ...PERSONAL,
    extensions: [],
    id: "secret",
    isDefault: false,
    isDefaultPrivate: true,
    isPrivate: true,
    name: "Secret",
  };

  /** Browser window `"1"` on a desk with three profiles. */
  const onDesk = ({ isPrivate = false } = {}) => {
    const host = new FakeDesktop();
    host.set({ browser: { profiles: [PERSONAL, WORK, SECRET] } });
    host.openBrowser("https://example.com", { isPrivate });
    const { container } = render(
      <BrowserWindow
        behindPanel={false}
        clickThrough={false}
        covered={false}
        depth={0}
        domicile={host.domicile}
        dragging={false}
        focused
        frame={FRAME}
        fullscreen={false}
        isPrivate={isPrivate}
        motion="resting"
        onDescription={noDescription}
        onFocusRequest={() => undefined}
        onIcon={noIcon}
        onMotionEnded={nothingEnded}
        onPageFullscreen={noFullscreen}
        onReach={() => undefined}
        onSearchPages={() => undefined}
        rect={ON_SCREEN}
        resizing={false}
        window="1"
      />,
    );
    return { element: view(container), host };
  };

  /**
   * The page reports its privacy, with two popups blocked. Returns what the
   * window asks of it, or throws `refusal` when it has one.
   */
  const reportsPrivacy = (
    element: HTMLWebViewElement,
    refusal?: Error,
  ): unknown[][] => {
    const asked: unknown[][] = [];
    const record =
      (name: string) =>
      (...args: unknown[]) => {
        if (refusal === undefined) {
          asked.push([name, ...args]);
        } else {
          throw refusal;
        }
      };
    const reported = {
      blockAdsAndTrackers: "standard",
      blockAdsAndTrackersSetFor: "profile",
      blockedCount: 3,
      blockedPopups: () => [
        { id: 7, reason: "noClick", url: "https://example.com/share" },
        { id: 8, reason: "noClick", url: "https://example.com/chat" },
      ],
      hiddenElements: () => ({ ".promo": "Newsletter", "#ferry": "Ferry" }),
      openBlockedPopup: record("openBlockedPopup"),
      privacyProtections: () => ({ blockPopups: "on" }),
      privacyProtectionsSetFor: () => ({ blockPopups: "profile" }),
      privacySite: "example.com",
      reload: record("reload"),
      setBlockAdsAndTrackers: record("setBlockAdsAndTrackers"),
      setPrivacyProtection: record("setPrivacyProtection"),
      showElement: record("showElement"),
    };
    for (const [name, value] of Object.entries(reported)) {
      Object.defineProperty(element, name, { configurable: true, value });
    }
    fireEvent(element, new Event(WEBVIEW_SITE_PRIVACY_CHANGE_EVENT));
    return asked;
  };

  const chooseStrict = async () => {
    await userEvent.click(control("Protections"));
    await userEvent.click(
      screen.getByRole("combobox", { name: "Block ads and trackers" }),
    );
    await userEvent.click(
      await screen.findByRole("option", { name: "Strict" }),
    );
  };

  it("goes back and forward from its buttons", async () => {
    const { element } = onDesk();
    historyReaches(element, true, true);
    const went: string[] = [];
    element.goBack = () => {
      went.push("back");
    };
    element.goForward = () => {
      went.push("forward");
    };

    await userEvent.click(control("Back"));
    await userEvent.click(control("Forward"));

    expect(went).toStrictEqual(["back", "forward"]);
  });

  it("zooms out and back to normal from its buttons", async () => {
    const { element } = onDesk();
    const asked = zoomable(element, 1.25);

    await userEvent.click(control("Zoom out"));
    // The bar's percentage. The popup over the page also shows one, as text.
    await userEvent.click(control("110%"));

    expect(asked).toStrictEqual([1.1, 1]);
  });

  it("opens a popup the page had blocked", async () => {
    const { element } = onDesk();
    const asked = reportsPrivacy(element);

    await userEvent.click(control("2 popups blocked"));
    const [first] = screen.getAllByRole("button", { name: "Open" });
    await userEvent.click(first as HTMLElement);

    expect(asked).toStrictEqual([["openBlockedPopup", 7]]);
  });

  it("allows a site's popups from now on, opening the ones it blocked", async () => {
    const { element } = onDesk();
    const asked = reportsPrivacy(element);

    await userEvent.click(control("2 popups blocked"));
    await userEvent.click(control("Always allow on this site"));

    expect(asked).toStrictEqual([
      ["setPrivacyProtection", "blockPopups", false, "site"],
      ["openBlockedPopup", 7],
      ["openBlockedPopup", 8],
    ]);
  });

  it("sets the page's ad blocking, then loads it again", async () => {
    const { element } = onDesk();
    const asked = reportsPrivacy(element);

    await chooseStrict();

    expect(asked).toStrictEqual([
      ["setBlockAdsAndTrackers", "strict", "site"],
      ["reload"],
    ]);
  });

  it("shows again everything hidden on the site", async () => {
    const { element } = onDesk();
    const asked = reportsPrivacy(element);

    await userEvent.click(control("Protections"));
    await userEvent.click(control("Show again"));

    expect(asked).toStrictEqual([
      ["showElement", ".promo"],
      ["showElement", "#ferry"],
    ]);
  });

  it("asks how much to hide of what the menu was opened on", async () => {
    const { element } = onDesk();
    reportsPrivacy(element);
    const read: number[][] = [];
    const promo: DomicilePointedElement = {
      ancestors: [],
      box: new DOMRect(10, 20, 100, 40),
      name: "Newsletter",
      ref: "1",
      role: "",
      selectors: [".promo"],
      similar: "",
      tag: "aside",
    };
    element.elementAt = (x, y) => {
      read.push([x, y]);
      return Promise.resolve(promo);
    };
    element.outline = () => undefined;
    element.startPicking = () => undefined;
    element.stopPicking = () => undefined;
    asksForAMenu(element, { x: 30, y: 40 });

    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Hide this…" }),
    );

    expect(
      await screen.findByRole("region", { name: "Hide" }),
    ).toBeInTheDocument();
    expect(read).toStrictEqual([[30, 40]]);
  });

  it("opens a private window's links in its own profile", async () => {
    const { element, host } = onDesk({ isPrivate: true });
    asksForAMenu(element, { linkUrl: "https://example.com/next" });

    await userEvent.click(
      await screen.findByRole("menuitem", { name: /^Open link/u }),
    );

    expect(host.calls).toContainEqual([
      "browser.open",
      "https://example.com/next",
      { profile: "secret" },
    ]);
  });

  describe("Alt+Enter in the address", () => {
    const types = async (typed: string) => {
      await userEvent.clear(address());
      await userEvent.type(address(), `${typed}{Alt>}{Enter}{/Alt}`);
    };

    it("opens a private window's in its own profile", async () => {
      const { host } = onDesk({ isPrivate: true });

      await types("docs.example.com");

      expect(host.calls).toContainEqual([
        "browser.open",
        "https://docs.example.com",
        { profile: "secret" },
      ]);
    });

    // As Enter would: a page moved to Work by hand stays there, and a site
    // of another profile moves it.
    it.each([
      ["the page's profile", "personal", "work"],
      ["the profile of a site pinned elsewhere", "secret", "secret"],
    ])("opens it in %s", async (_, routed, profile) => {
      const { element, host } = onDesk();
      shows(element, "https://example.com", "neutral");
      act(() => {
        host.changeBrowser("1", { profile: "work" });
      });
      host.answer("browser.profileFor", (url) =>
        url === "https://example.com" ? "personal" : routed,
      );

      await types("docs.example.com");

      await waitFor(() => {
        expect(host.calls).toContainEqual([
          "browser.open",
          "https://docs.example.com",
          { profile },
        ]);
      });
      expect(address()).toHaveValue("https://example.com");
    });
  });

  it("moves its page to another profile, opens it in one, and pins its site", async () => {
    const { element, host } = onDesk();
    shows(element, "https://example.com", "neutral");

    await userEvent.click(control("Browser profile: Personal"));
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Open example.com in Work by default",
      }),
    );
    // Still open: a pin leaves the menu up.
    await userEvent.click(control("Open in a new Work window"));
    await userEvent.click(control("Browser profile: Personal"));
    await userEvent.click(control("Move this page to Work"));

    expect(host.calls).toContainEqual(["browser.pin", "example.com", "work"]);
    expect(host.calls).toContainEqual([
      "browser.open",
      "https://example.com",
      { profile: "work" },
    ]);
    expect(host.calls).toContainEqual(["browser.reopen", "1", "work"]);
    expect(control("Browser profile: Work")).toBeInTheDocument();
  });

  it("switches an extension in its page's profile", async () => {
    const { host } = onDesk();
    act(() => {
      host.set({
        extensions: {
          installed: [
            {
              configured: [],
              enabled: true,
              fileAccess: undefined,
              fromConfig: true,
              icon: "data:image/png;base64,",
              id: BITWARDEN,
              name: "Bitwarden",
              optionsUrl: undefined,
              siteAccess: undefined,
              sites: [],
              userScripts: undefined,
            },
          ],
        },
      });
    });

    await userEvent.click(control("Browser profile: Personal"));
    await userEvent.click(screen.getByRole("switch", { name: "Bitwarden" }));

    expect(host.calls).toContainEqual([
      "browser.setExtensionEnabled",
      "personal",
      BITWARDEN,
      true,
    ]);
    expect(screen.getByRole("switch", { name: "Bitwarden" })).toBeChecked();
  });

  it("goes back from a warning, or past it", async () => {
    const { element } = onDesk();
    historyReaches(element, true, false);
    const went: string[] = [];
    Object.defineProperties(element, {
      goBack: {
        configurable: true,
        value: () => {
          went.push("back");
        },
      },
      pageFailure: { configurable: true, value: "warning" },
      pageFailureCanProceed: { configurable: true, value: true },
      pageFailureError: { configurable: true, value: "ERR_BLOCKED" },
      pageFailureHttpStatus: { configurable: true, value: 0 },
      pageFailureUrl: { configurable: true, value: "https://example.com/" },
      proceedPastWarning: {
        configurable: true,
        value: () => {
          went.push("proceed");
        },
      },
    });
    fireEvent(element, new Event(WEBVIEW_PAGE_FAILURE_CHANGE_EVENT));

    await userEvent.click(
      await screen.findByRole("button", { name: "Go back" }),
    );
    await userEvent.click(control("Details"));
    await userEvent.click(control("Continue anyway"));

    expect(went).toStrictEqual(["back", "proceed"]);
  });

  it("draws the page's own picker, and answers it", async () => {
    const { element } = onDesk();
    const answers: string[] = [];
    fireEvent(
      element,
      Object.assign(new Event(WEBVIEW_PICKER_EVENT, { cancelable: true }), {
        anchorHeight: 20,
        anchorWidth: 80,
        anchorX: 10,
        anchorY: 40,
        cancel: () => {
          answers.push("cancel");
        },
        choose: (value: string) => {
          answers.push(value);
        },
        kind: "list",
        labels: ["", ""],
        max: "",
        min: "",
        options: ["Blink", "Gecko"],
        step: "",
        value: "",
      }),
    );

    await userEvent.click(await screen.findByRole("option", { name: "Gecko" }));

    expect(answers).toStrictEqual(["Gecko"]);
    expect(screen.queryByRole("option", { name: "Gecko" })).toBeNull();
  });

  // The page gets the keyboard back, not the picker that is gone.
  it("gives the page the keyboard after its date picker closes", async () => {
    const { element } = onDesk();
    fireEvent(
      element,
      Object.assign(new Event(WEBVIEW_PICKER_EVENT, { cancelable: true }), {
        anchorHeight: 20,
        anchorWidth: 80,
        anchorX: 10,
        anchorY: 40,
        cancel: () => undefined,
        choose: () => undefined,
        kind: "date",
        labels: [],
        max: "",
        min: "",
        options: [],
        step: "",
        value: "2026-11-06",
      }),
    );
    const day = await screen.findByRole("button", { name: "November 6, 2026" });
    expect(day).toHaveFocus();

    await userEvent.click(day);

    expect(element).toHaveFocus();
  });

  // The page can leave its site while the panel is open.
  it("stays up when the page refuses a protection, and says so", async () => {
    const { element } = onDesk();
    const refusal = new Error("no site");
    reportsPrivacy(element, refusal);
    Object.defineProperty(element, "reload", {
      configurable: true,
      value: () => undefined,
    });
    const errors = spyOnConsoleError();
    try {
      await chooseStrict();

      expect(errors.mock.calls).toStrictEqual([
        [
          "[windows]",
          "Couldn't set ad blocking to strict for this site",
          refusal.stack,
        ],
      ]);
      expect(browser()).toBeInTheDocument();
    } finally {
      errors.mockRestore();
    }
  });
});

describe("the keyboard as a page comes, fails or asks", () => {
  const pageWindow = (
    props: Partial<ComponentProps<typeof BrowserWindow>> = {},
  ) => (
    <BrowserWindow
      behindPanel={false}
      clickThrough={false}
      covered={false}
      depth={0}
      domicile={silentDomicile}
      dragging={false}
      focused
      frame={FRAME}
      fullscreen={false}
      motion="resting"
      onDescription={noDescription}
      onFocusRequest={() => undefined}
      onIcon={noIcon}
      onMotionEnded={nothingEnded}
      onPageFullscreen={noFullscreen}
      onReach={() => undefined}
      onSearchPages={() => undefined}
      rect={ON_SCREEN}
      resizing={false}
      window="1"
      {...props}
    />
  );

  /** Fails the page's load, as an address nobody answers does. */
  const fails = (element: HTMLWebViewElement): void => {
    Object.defineProperties(element, {
      pageFailure: { configurable: true, value: "network" },
      pageFailureCanProceed: { configurable: true, value: false },
      pageFailureError: { configurable: true, value: "ERR_TIMED_OUT" },
      pageFailureHttpStatus: { configurable: true, value: 0 },
      pageFailureUrl: { configurable: true, value: "https://example.com/" },
    });
    fireEvent(element, new Event(WEBVIEW_PAGE_FAILURE_CHANGE_EVENT));
  };

  /** Opens the page's `alert()`. */
  const alerts = (element: HTMLWebViewElement): void => {
    fireEvent(
      element,
      Object.assign(new Event(WEBVIEW_DIALOG_EVENT, { cancelable: true }), {
        accept: () => undefined,
        defaultValue: "",
        dialogType: "alert",
        dismiss: () => undefined,
        message: "Time's up",
        origin: "https://example.com",
      }),
    );
  };

  /** A field elsewhere on the desk, such as the launcher's, being typed in. */
  const typingElsewhere = (): HTMLInputElement => {
    const field = document.createElement("input");
    document.body.append(field);
    act(() => {
      field.focus();
    });
    return field;
  };

  // As Chrome's omnibox does, so Space and the arrows scroll the page.
  it("goes to the page an address is entered for", async () => {
    const { container } = render(pageWindow());
    await userEvent.clear(address());

    await userEvent.type(address(), "docs.example.com{Enter}");

    expect(view(container)).toHaveFocus();
  });

  it("goes to the page whose suggestion is clicked", async () => {
    const { container } = render(pageWindow());
    await userEvent.clear(address());
    await userEvent.type(address(), "docs.example.com");

    await userEvent.click(
      await screen.findByRole("option", { name: /https:\/\/docs\.example/ }),
    );
    // Past the list closing, which might hand focus back to the field.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

    expect(view(container)).toHaveFocus();
  });

  it("stays in the address being typed as the page fails to load", async () => {
    const { container } = render(pageWindow());
    await userEvent.clear(address());
    await userEvent.type(address(), "docs");

    fails(view(container));

    // By its text: the open suggestions hide the rest from screen readers.
    await screen.findByText("Try again");
    expect(address()).toHaveFocus();
  });

  it("stays in a desktop panel until it closes, though the page asks something", async () => {
    const { container, rerender } = render(pageWindow({ behindPanel: true }));
    const field = typingElsewhere();

    alerts(view(container));

    const ok = await screen.findByRole("button", { name: "OK" });
    expect(field).toHaveFocus();

    field.remove();
    rerender(pageWindow());

    await waitFor(() => {
      expect(ok).toHaveFocus();
    });
  });

  // Alt+Left there would go back, and lose the form the file was for.
  it("drives nothing behind a question the page waits on", async () => {
    const answers: string[] = [];
    const { container } = render(pageWindow());
    const wentBack: string[] = [];
    view(container).goBack = () => {
      wentBack.push("back");
    };
    asksForAFile(view(container), answers);
    await waitFor(() => {
      expect(pickerBox()).toHaveFocus();
    });

    await userEvent.keyboard("{Alt>}{ArrowLeft}{/Alt}{Control>}l{/Control}");

    expect(wentBack).toStrictEqual([]);
    expect(pickerBox()).toHaveFocus();
  });

  it("stays in a desktop panel though the page asks for the window in front", () => {
    const { container } = render(pageWindow({ behindPanel: true }));
    const field = typingElsewhere();

    fireEvent(
      view(container),
      new Event(WEBVIEW_FOCUS_REQUEST_EVENT, { bubbles: true }),
    );

    expect(field).toHaveFocus();
    field.remove();
  });

  /** A window the user is not in until they reach it, as the desk has it. */
  const BesideTheUser = () => {
    const [focused, setFocused] = useState(false);
    return pageWindow({
      focused,
      onReach: () => {
        setFocused(true);
      },
    });
  };

  /** Asks to show notifications from the page, recording the answer. */
  const asksToNotify = (element: HTMLWebViewElement): string[] => {
    const answers: string[] = [];
    fireEvent(
      element,
      Object.assign(
        new Event(WEBVIEW_PERMISSION_REQUEST_EVENT, { cancelable: true }),
        {
          allow: () => {
            answers.push("allow");
          },
          deny: () => undefined,
          dismiss: () => {
            answers.push("dismiss");
          },
          origin: "https://example.com",
          permissions: ["notifications"],
        },
      ),
    );
    return answers;
  };

  it("stays in the window being typed in though a page beside it asks for a permission", async () => {
    const { container } = render(<BesideTheUser />);
    const field = typingElsewhere();

    const answers = asksToNotify(view(container));

    await screen.findByRole("button", { name: "Allow" });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(field).toHaveFocus();
    expect(answers).toStrictEqual([]);
    field.remove();
  });

  it("stays in the page being typed in as it asks for a permission", async () => {
    const { container } = render(pageWindow());
    expect(view(container)).toHaveFocus();

    const answers = asksToNotify(view(container));

    const allow = await screen.findByRole("button", { name: "Allow" });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(view(container)).toHaveFocus();
    await pressOnceRead(allow);
    expect(answers).toStrictEqual(["allow"]);
  });

  // Such as the pointer crossing onto it, where focus follows the pointer.
  it("goes to a page's permission question as its window gets it", async () => {
    const { container, rerender } = render(pageWindow({ focused: false }));
    const answers = asksToNotify(view(container));
    const allow = await screen.findByRole("button", { name: "Allow" });

    rerender(pageWindow());

    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(answers).toStrictEqual([]);
    expect(view(container)).not.toHaveFocus();
    await pressOnceRead(allow);
    expect(answers).toStrictEqual(["allow"]);
  });

  describe("a permission question as its window goes out of sight", () => {
    /** Past what the panel does with focus as it comes and goes. */
    const settled = () =>
      act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    const allow = () => screen.queryByRole("button", { name: "Allow" });

    it.each<[string, Partial<ComponentProps<typeof BrowserWindow>>]>([
      ["another tab covers it", { covered: true, focused: false }],
      ["its workspace slides away", { motion: "leaving-to-start" }],
      ["its workspace is away", { focused: false, rect: undefined }],
      ["the overview shows it in a tile", { unseen: true }],
      ["a dialog such as the launcher opens", { behindDialog: true }],
      ["another window fills the screen", { underFullscreen: true }],
      ["the desk locks", { locked: true }],
    ])("goes as %s, and comes back unanswered", async (_, away) => {
      const { container, rerender } = render(pageWindow());
      const answers = asksToNotify(view(container));
      await screen.findByRole("button", { name: "Allow" });

      rerender(pageWindow(away));
      await waitForElementToBeRemoved(allow);
      rerender(pageWindow());

      await screen.findByRole("button", { name: "Allow" });
      await settled();
      expect(answers).toStrictEqual([]);
      expect(view(container)).toHaveFocus();
    });

    // Over the page and its question, which waits: the page is paused.
    it("goes while the page's alert is up, and comes back unanswered", async () => {
      const { container } = render(pageWindow());
      const answers = asksToNotify(view(container));
      await screen.findByRole("button", { name: "Allow" });

      alerts(view(container));
      await waitForElementToBeRemoved(allow);
      await userEvent.click(screen.getByRole("button", { name: "OK" }));

      await screen.findByRole("button", { name: "Allow" });
      await settled();
      expect(answers).toStrictEqual([]);
      expect(view(container)).toHaveFocus();
    });

    // A press on the question raises its window, and must still land on it.
    it("stays while the window is raised", async () => {
      const { container, rerender } = render(pageWindow());
      asksToNotify(view(container));
      const button = await screen.findByRole("button", { name: "Allow" });

      rerender(pageWindow({ motion: "restacking" }));
      await settled();

      expect(allow()).toBe(button);
    });

    // The launcher hands the keyboard to nothing as it closes.
    it("comes back without the keyboard though nothing has it", async () => {
      const { container, rerender } = render(pageWindow());
      asksToNotify(view(container));
      await screen.findByRole("button", { name: "Allow" });
      rerender(pageWindow({ behindDialog: true, behindPanel: true }));
      await waitForElementToBeRemoved(allow);
      const field = typingElsewhere();
      rerender(pageWindow());
      await screen.findByRole("button", { name: "Allow" });

      field.remove();

      await waitFor(() => {
        expect(view(container)).toHaveFocus();
      });
    });

    it("leaves Escape in the address to the address", async () => {
      const { container } = render(pageWindow());
      const answers = asksToNotify(view(container));
      await screen.findByRole("button", { name: "Allow" });

      await userEvent.click(address());
      await userEvent.keyboard("{Escape}");

      expect(answers).toStrictEqual([]);
      expect(allow()).toBeInTheDocument();
      expect(view(container)).toHaveFocus();
    });
  });

  describe("a permission question over a window too small for it", () => {
    afterEach(undrawPopups);

    it("reaches past the window rather than hide its answers", async () => {
      const tiny = { height: 168, width: 240, x: 0, y: 0 };
      const { container } = render(
        <PopupBoundary box={tiny}>{pageWindow({ frame: tiny })}</PopupBoundary>,
      );
      drawAt(screen.getByRole("button", { name: "Site permissions" }), {
        height: 28,
        width: 28,
        x: 200,
        y: 40,
      });
      drawPopups("dialog", { height: 180, width: 286 });

      asksToNotify(view(container));

      // At its button, not pulled back into the window.
      await screen.findByRole("button", { name: "Allow" });
      await waitFor(() => {
        expect(popupLeft("dialog")).toBe(200);
      });
    });
  });

  describe("a page's alert over a window too small for it", () => {
    const tiny = { height: 168, width: 240, x: 0, y: 0 };

    const overTiny = (
      props: Partial<ComponentProps<typeof BrowserWindow>> = {},
    ) => (
      <PopupBoundary box={tiny}>
        {pageWindow({ frame: tiny, ...props })}
      </PopupBoundary>
    );

    it("reaches past the window, naming the site that asks", async () => {
      const { container } = render(overTiny());

      alerts(view(container));

      const dialog = await screen.findByRole("alertdialog", {
        name: "example.com says",
      });
      expect(container).not.toContainElement(dialog);
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "OK" })).toHaveFocus();
      });
    });

    it("closes on Escape, back to the page", async () => {
      const { container } = render(overTiny());
      alerts(view(container));
      const ok = await screen.findByRole("button", { name: "OK" });
      await waitFor(() => {
        expect(ok).toHaveFocus();
      });

      await userEvent.keyboard("{Escape}");

      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(view(container)).toHaveFocus();
    });

    it("drives nothing in the page behind it", async () => {
      const { container } = render(overTiny());
      const wentBack: string[] = [];
      view(container).goBack = () => {
        wentBack.push("back");
      };
      alerts(view(container));
      const ok = await screen.findByRole("button", { name: "OK" });
      await waitFor(() => {
        expect(ok).toHaveFocus();
      });

      await userEvent.keyboard("{Alt>}{ArrowLeft}{/Alt}");

      expect(wentBack).toStrictEqual([]);
    });

    it("lets go of the keyboard as the user goes to another window", async () => {
      const { container, rerender } = render(overTiny());
      alerts(view(container));
      const ok = await screen.findByRole("button", { name: "OK" });
      await waitFor(() => {
        expect(ok).toHaveFocus();
      });

      rerender(overTiny({ focused: false }));

      expect(ok).not.toHaveFocus();
    });

    // An agent's screenshot must not name a private window's site.
    it("is marked private outside a private window too", async () => {
      const { container } = render(overTiny({ isPrivate: true }));

      alerts(view(container));

      const dialog = await screen.findByRole("alertdialog");
      expect(dialog.closest("[data-domicile-private]")).not.toBeNull();
    });

    // Drawn over the whole desk, it would hide what covers the window.
    it("stays in a window that something covers", async () => {
      const { container } = render(overTiny({ covered: true }));

      alerts(view(container));

      expect(container).toContainElement(
        await screen.findByRole("alertdialog"),
      );
    });
  });

  // Not to where the user was, such as another window's page.
  it("goes to the page beside the user once it is allowed", async () => {
    const { container } = render(<BesideTheUser />);
    const field = typingElsewhere();
    asksToNotify(view(container));

    await pressOnceRead(await screen.findByRole("button", { name: "Allow" }));

    // Past the panel closing, which hands focus back.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(view(container)).toHaveFocus();
    field.remove();
  });

  it("goes to the page's question as a panel closes, though the page took it", async () => {
    const { container, rerender } = render(pageWindow({ behindPanel: true }));
    alerts(view(container));
    const ok = await screen.findByRole("button", { name: "OK" });
    act(() => {
      view(container).focus();
    });

    rerender(pageWindow());

    expect(ok).toHaveFocus();
  });

  it("lets a page beside the user be allowed what it asks for", async () => {
    const { container } = render(<BesideTheUser />);
    const field = typingElsewhere();
    const answers = asksToNotify(view(container));

    await pressOnceRead(await screen.findByRole("button", { name: "Allow" }));

    expect(answers).toStrictEqual(["allow"]);
    field.remove();
  });
});

describe("BrowserWindow's pick mode", () => {
  /** Gives `element` the engine's picking, writing down when it is on. */
  const pickable = (element: HTMLWebViewElement): string[] => {
    const calls: string[] = [];
    element.outline = () => undefined;
    element.startPicking = () => {
      calls.push("start");
    };
    element.stopPicking = () => {
      calls.push("stop");
    };
    return calls;
  };

  const pickWindow = (
    overrides: Partial<ComponentProps<typeof BrowserWindow>>,
  ) => (
    <BrowserWindow
      behindPanel={false}
      clickThrough={false}
      covered={false}
      depth={1}
      domicile={silentDomicile}
      dragging={false}
      focused
      frame={FRAME}
      fullscreen={false}
      motion="resting"
      onDescription={noDescription}
      onFocusRequest={() => undefined}
      onIcon={noIcon}
      onMotionEnded={nothingEnded}
      onPageFullscreen={noFullscreen}
      onReach={() => undefined}
      onSearchPages={() => undefined}
      rect={ON_SCREEN}
      resizing={false}
      window="1"
      {...overrides}
    />
  );

  const card = () => screen.queryByRole("region", { name: "Pick elements" });

  const note = () => screen.getByRole("textbox", { name: "Note" });

  it("starts from the page's menu, with the keyboard in its note", async () => {
    const { container } = render(pickWindow({}));
    const calls = pickable(view(container));
    asksForAMenu(view(container), {});
    await userEvent.click(
      await screen.findByRole("menuitem", { name: /^Pick elements…/u }),
    );
    // The closing menu gives the page focus, which the engine reports.
    fireEvent(view(container), new Event(WEBVIEW_GUEST_FOCUS_EVENT));
    expect(calls).toStrictEqual(["start"]);
    expect(note()).toHaveFocus();
  });

  it("starts and ends on Ctrl+Shift+C, from the page or the note", () => {
    const { container } = render(pickWindow({}));
    const calls = pickable(view(container));
    guestPresses(view(container), { ctrlKey: true, key: "C", shiftKey: true });
    fireEvent.keyDown(note(), { ctrlKey: true, key: "C", shiftKey: true });
    expect(calls).toStrictEqual(["start", "stop"]);
    expect(card()).toBeNull();
  });

  it("gives the page the keyboard back on Escape", async () => {
    const { container } = render(pickWindow({}));
    pickable(view(container));
    view(container).tabIndex = 0;
    guestPresses(view(container), { ctrlKey: true, key: "C", shiftKey: true });
    await userEvent.type(note(), "{Escape}");
    expect(card()).toBeNull();
    expect(view(container)).toHaveFocus();
  });

  it("starts and ends each time `browser pick` runs on it", () => {
    const { container, rerender } = render(pickWindow({ pickAsk: 3 }));
    pickable(view(container));
    // One that ran before the window drew is not run again.
    expect(card()).toBeNull();
    rerender(pickWindow({ pickAsk: 4 }));
    expect(card()).not.toBeNull();
    // Run on another window, which is nothing to this one.
    rerender(pickWindow({ pickAsk: undefined }));
    expect(card()).not.toBeNull();
    rerender(pickWindow({ pickAsk: 6 }));
    expect(card()).toBeNull();
  });
});

describe("a tab's menu reloading its page", () => {
  const drawn = (reloadAsk: number | undefined) => (
    <BrowserWindow
      behindPanel={false}
      clickThrough={false}
      covered={false}
      depth={1}
      domicile={silentDomicile}
      dragging={false}
      focused={false}
      frame={FRAME}
      fullscreen={false}
      motion="resting"
      onDescription={noDescription}
      onFocusRequest={() => undefined}
      onIcon={noIcon}
      onMotionEnded={nothingEnded}
      onPageFullscreen={noFullscreen}
      onReach={() => undefined}
      onSearchPages={() => undefined}
      rect={ON_SCREEN}
      reloadAsk={reloadAsk}
      resizing={false}
      window="1"
    />
  );

  it("reloads once for each time it is chosen", () => {
    const { container, rerender } = render(drawn(3));
    const reload = mock(() => undefined);
    view(container).reload = reload;
    // One chosen before the window drew is not run again, nor is another's.
    rerender(drawn(undefined));
    expect(reload).not.toHaveBeenCalled();
    rerender(drawn(4));
    rerender(drawn(4));
    expect(reload).toHaveBeenCalledTimes(1);
    rerender(drawn(5));
    expect(reload).toHaveBeenCalledTimes(2);
  });
});

// The browser can withdraw a request and send the next before React draws the
// gap between them.
describe("a request that replaces another before it is drawn", () => {
  const drawn = (domicile: Domicile = silentDomicile) => {
    const { container } = render(
      <BrowserWindow
        behindPanel={false}
        clickThrough={false}
        covered={false}
        depth={0}
        domicile={domicile}
        dragging={false}
        focused
        frame={FRAME}
        fullscreen={false}
        motion="resting"
        onDescription={noDescription}
        onFocusRequest={() => undefined}
        onIcon={noIcon}
        onMotionEnded={nothingEnded}
        onPageFullscreen={noFullscreen}
        onReach={() => undefined}
        onSearchPages={() => undefined}
        rect={ON_SCREEN}
        resizing={false}
        window="1"
      />,
    );
    return view(container);
  };
  const asks = (type: string, fields: object) =>
    Object.assign(new Event(type, { cancelable: true }), {
      accept: () => undefined,
      cancel: () => undefined,
      choose: () => undefined,
      dismiss: () => undefined,
      open: () => undefined,
      ...fields,
    });
  const replaces = (
    element: HTMLWebViewElement,
    withdrawn: string,
    next: Event,
  ) => {
    act(() => {
      element.dispatchEvent(new Event(withdrawn));
      element.dispatchEvent(next);
    });
  };

  it("starts a page's prompt from its own text", async () => {
    const element = drawn();
    const prompts = (origin: string) =>
      asks(WEBVIEW_DIALOG_EVENT, {
        defaultValue: "",
        dialogType: "prompt",
        message: "Name?",
        origin,
      });
    fireEvent(element, prompts("https://one.example"));
    await userEvent.type(
      within(screen.getByRole("alertdialog")).getByRole("textbox"),
      "Ada",
    );

    replaces(
      element,
      WEBVIEW_DIALOG_WITHDRAWN_EVENT,
      prompts("https://two.example"),
    );

    expect(
      within(
        screen.getByRole("alertdialog", { name: "two.example says" }),
      ).getByRole("textbox"),
    ).toHaveValue("");
  });

  it("starts a device chooser with nothing picked", async () => {
    const element = drawn();
    const chooser = (title: string, name: string) =>
      asks(WEBVIEW_DEVICE_REQUEST_EVENT, {
        devices: () => [{ id: 1, name }],
        listed: true,
        multiple: false,
        title,
      });
    fireEvent(element, chooser("one.example wants to connect", "Mouse"));
    await userEvent.click(await screen.findByRole("radio", { name: "Mouse" }));

    replaces(
      element,
      WEBVIEW_DEVICE_REQUEST_WITHDRAWN_EVENT,
      chooser("two.example wants to connect", "Security key"),
    );

    expect(
      screen.getByRole("radio", { name: "Security key" }),
    ).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled();
  });

  it("remembers no site for a link it did not ask about", async () => {
    const apps = fakeDesktop(
      {},
      () => ({ code: 0, stderr: "", stdout: "zoom.desktop\n" }),
      undefined,
      { installed: [installedApp("zoom.desktop", "Zoom")] },
    );
    const element = drawn({
      ...silentDomicile,
      apps: apps.apps,
      dbus: apps.dbus,
      files: { ...silentDomicile.files, ...apps.files },
      processes: { ...silentDomicile.processes, ...apps.processes },
    });
    const link = (origin: string) =>
      asks(WEBVIEW_EXTERNAL_APP_EVENT, {
        mayRemember: true,
        origin,
        url: "zoommtg://zoom.us/join?confno=1",
      });
    fireEvent(element, link("https://one.example"));
    await userEvent.click(await screen.findByRole("switch"));
    expect(screen.getByRole("switch")).toBeChecked();

    replaces(
      element,
      WEBVIEW_EXTERNAL_APP_WITHDRAWN_EVENT,
      link("https://two.example"),
    );

    expect(await screen.findByRole("switch")).not.toBeChecked();
  });

  it("starts a Bluetooth PIN empty", async () => {
    const element = drawn();
    const pairs = (origin: string) =>
      asks(WEBVIEW_PROMPT_EVENT, {
        details: [],
        kind: "bluetooth-pin",
        origin,
        pin: "",
        subject: "Keyboard",
      });
    fireEvent(element, pairs("https://one.example"));
    await userEvent.type(
      within(screen.getByRole("alertdialog")).getByRole("textbox"),
      "1234",
    );

    replaces(
      element,
      WEBVIEW_PROMPT_WITHDRAWN_EVENT,
      pairs("https://two.example"),
    );

    expect(
      within(screen.getByRole("alertdialog")).getByRole("textbox"),
    ).toHaveValue("");
  });
});
