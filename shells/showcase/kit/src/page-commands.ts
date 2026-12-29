// A browser window's keys and its context menu. The engine binds none of
// Chrome's keys and draws no menu, so every shell does.

import {
  BrowserCommand,
  browserCommandFor,
  runsOnPress,
} from "@domicile-desktop/manganese-browser/browser-command";
import type { PageMenuItem } from "@domicile-desktop/manganese-browser/page-menu";
import {
  choosePageCommand,
  PageMenuCommand,
  pageMenuFor,
} from "@domicile-desktop/manganese-browser/page-menu";
import { usePageMenu } from "@domicile-desktop/manganese-browser/usePageMenu";
import {
  zoomedIn,
  zoomedOut,
} from "@domicile-desktop/manganese-browser/zoom-steps";
import type { BrowserWindow } from "@domicile-desktop/sdk/desktop/browser";
import {
  WEBVIEW_GUEST_KEYDOWN_EVENT,
  WEBVIEW_ZOOM_IN_REQUEST_EVENT,
  WEBVIEW_ZOOM_OUT_REQUEST_EVENT,
} from "@domicile-desktop/sdk/webview-element";
import { useDomicile } from "@domicile-desktop/sdk-react/domicile-provider";
import { useEffect, useEffectEvent } from "react";

type CommandedPage = Pick<
  HTMLWebViewElement,
  "goBack" | "goForward" | "inspect" | "print" | "reload" | "setZoom" | "zoom"
>;

/** Runs `command` on the page, or answers `false` for one the shell draws. */
export const runPageCommand = (
  view: CommandedPage,
  command: BrowserCommand,
): boolean => {
  switch (command) {
    case BrowserCommand.Back: {
      view.goBack();
      return true;
    }
    case BrowserCommand.Forward: {
      view.goForward();
      return true;
    }
    case BrowserCommand.Reload: {
      view.reload();
      return true;
    }
    case BrowserCommand.ZoomIn: {
      view.setZoom(zoomedIn(view.zoom));
      return true;
    }
    case BrowserCommand.ZoomOut: {
      view.setZoom(zoomedOut(view.zoom));
      return true;
    }
    case BrowserCommand.ZoomReset: {
      view.setZoom(1);
      return true;
    }
    case BrowserCommand.Inspect: {
      view.inspect();
      return true;
    }
    case BrowserCommand.Print: {
      view.print();
      return true;
    }
    case BrowserCommand.Find:
    case BrowserCommand.FocusAddress:
    case BrowserCommand.Pick:
    case BrowserCommand.SearchPages: {
      return false;
    }
  }
};

/** Binds Chrome's keys in `view`; `onOther` hears those the shell draws. */
export const usePageKeys = (
  view: HTMLWebViewElement | null,
  onOther: (command: BrowserCommand) => void,
): void => {
  const other = useEffectEvent(onOther);
  useEffect(() => {
    if (view === null) {
      return undefined;
    } else {
      const run = (command: BrowserCommand) => {
        if (!runPageCommand(view, command)) {
          other(command);
        }
      };
      const pressed = (event: KeyboardEvent) => {
        const command = browserCommandFor(event);
        if (command !== undefined) {
          event.preventDefault();
          if (runsOnPress(event, command)) {
            run(command);
          }
        }
      };
      const zoomIn = () => {
        run(BrowserCommand.ZoomIn);
      };
      const zoomOut = () => {
        run(BrowserCommand.ZoomOut);
      };
      view.addEventListener(WEBVIEW_GUEST_KEYDOWN_EVENT, pressed);
      view.addEventListener(WEBVIEW_ZOOM_IN_REQUEST_EVENT, zoomIn);
      view.addEventListener(WEBVIEW_ZOOM_OUT_REQUEST_EVENT, zoomOut);
      return () => {
        view.removeEventListener(WEBVIEW_GUEST_KEYDOWN_EVENT, pressed);
        view.removeEventListener(WEBVIEW_ZOOM_IN_REQUEST_EVENT, zoomIn);
        view.removeEventListener(WEBVIEW_ZOOM_OUT_REQUEST_EVENT, zoomOut);
      };
    }
  }, [view]);
};

export type MenuItem = {
  label: string;
  disabled?: boolean | undefined;
  /** Whether it is on, for one that turns something on and off. */
  checked?: boolean | undefined;
  /** Whether it names a private window; see `privateMark`. */
  isPrivate?: boolean | undefined;
  /** The keys that do the same, as the shell writes them. */
  keys?: string | undefined;
  run: () => void;
};

export type ShownMenu = {
  /** Its top left corner, in the element it is drawn in. */
  at: { x: number; y: number };
  /** Whether `at.y` is from the bottom of the element, for a menu that rises. */
  above?: boolean | undefined;
  /** Its items, in groups a line goes between. */
  groups: readonly (readonly MenuItem[])[];
  close: () => void;
};

/** Commands of manganese's menu that open panels these shells don't have. */
const NOT_DRAWN: ReadonlySet<PageMenuCommand> = new Set([
  PageMenuCommand.PickElements,
]);

/**
 * The context menu a right click in `view` asks for, if one is open. A private
 * window's links open in its own `profile`, and any other's in their site's.
 */
export const useShownPageMenu = (
  view: HTMLWebViewElement | null,
  { isPrivate, profile }: Pick<BrowserWindow, "isPrivate" | "profile">,
): ShownMenu | undefined => {
  const domicile = useDomicile();
  const [asked, close] = usePageMenu(view);
  if (asked === undefined || view === null) {
    return undefined;
  } else {
    const { context } = asked;
    const itemOf = (item: PageMenuItem): MenuItem => ({
      disabled: item.disabled,
      label: item.label,
      run: () => {
        close();
        choosePageCommand(item, context, {
          browse: (command) => {
            runPageCommand(view, command);
          },
          // Never offered: `canHide` is off below.
          hideAt: () => undefined,
          openWindow: (url) => {
            domicile.browser.open(
              url,
              isPrivate && profile !== undefined ? { profile } : {},
            );
          },
        });
      },
    });
    return {
      at: { x: context.x, y: context.y },
      close,
      groups: pageMenuFor(context, {
        canGoBack: view.canGoBack,
        canGoForward: view.canGoForward,
        canHide: false,
        zoom: view.zoom,
      })
        .map((group) =>
          group.filter((item) => !NOT_DRAWN.has(item.command)).map(itemOf),
        )
        .filter((group) => group.length > 0),
    };
  }
};
