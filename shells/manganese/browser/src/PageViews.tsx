/// <reference types="@domicile-desktop/sdk-react/elements" />

import type { BrowserWindow } from "@domicile-desktop/sdk/desktop/browser";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import { WEBVIEW_GUEST_FOCUS_EVENT } from "@domicile-desktop/sdk/webview-element";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { css } from "../styled-system/css";
import { usePageFullscreen } from "./usePageFullscreen";

type Props = {
  domicile: Pick<Domicile, "browser">;
  /** Whether the window fills its screen. */
  fullscreen: boolean;
  /**
   * A view's page entered or left fullscreen: see `BrowserWindow`'s
   * `onPageFullscreen`. Not called for a view that never does.
   */
  onPageFullscreen: (fullscreen: boolean) => void;
  /** A click in a view's page: see `BrowserWindow`'s `onReach`. */
  onReach: () => void;
  /** Nothing can click the window, so a view taking focus is no reach. */
  unclickable: boolean;
  /** The engine id of the window whose views these are. */
  window: string;
};

/**
 * An Electron app's views (`WebContentsView`, `BrowserView`) in its window:
 * each a `<webview>` over the window's page, where the app put it, bottom
 * first. Manganese honors the app's layout; the engine's bounds are a hint
 * another shell may lay out its own way. See "Views" in
 * docs/SHELL-BROWSER-WINDOWS.md.
 *
 * A view whose page is fullscreen, such as a video in an app's `<webview>`,
 * fills the window, alone. The app hears its new size, and keeps its layout.
 */
export const PageViews = ({
  domicile,
  fullscreen,
  onPageFullscreen,
  onReach,
  unclickable,
  window,
}: Props) => {
  // The view whose page is fullscreen, by its engine id.
  const [filling, setFilling] = useState<string | undefined>(undefined);
  const subscribe = useCallback(
    (changed: () => void) => domicile.browser.on("change", changed),
    [domicile],
  );
  // The SDK keeps the same list until the engine's changes, so this settles.
  const all = useSyncExternalStore(subscribe, () => domicile.browser.views);
  const views = useMemo(
    () => all?.filter(({ parent }) => parent === window) ?? [],
    [all, window],
  );
  return views.map((view) => (
    <PageView
      behindFilling={filling !== undefined && filling !== view.id}
      fullscreen={fullscreen}
      key={view.id}
      onPageFullscreen={(isPageFullscreen) => {
        setFilling(isPageFullscreen ? view.id : undefined);
        onPageFullscreen(isPageFullscreen);
      }}
      onReach={onReach}
      unclickable={unclickable}
      view={view}
    />
  ));
};

const PageView = ({
  behindFilling,
  fullscreen,
  onPageFullscreen,
  onReach,
  unclickable,
  view,
}: Omit<Props, "domicile" | "window"> & {
  /** Another view fills the window. */
  behindFilling: boolean;
  view: BrowserWindow;
}) => {
  const [element, setElement] = useState<HTMLWebViewElement | null>(null);
  const isPageFullscreen = usePageFullscreen(
    element,
    fullscreen,
    reportedBelow,
  );

  // An effect event, so a new `onPageFullscreen` each render does not report
  // again.
  const report = useEffectEvent((filled: boolean) => {
    onPageFullscreen(filled);
  });
  // Only what changes, as the window may be fullscreen by its own page. Also as
  // the view goes away.
  useEffect(() => {
    if (isPageFullscreen) {
      report(true);
      return () => {
        report(false);
      };
    } else {
      return undefined;
    }
  }, [isPageFullscreen]);

  useEffect(() => {
    if (element === null) {
      return undefined;
    } else {
      const reached = () => {
        if (!unclickable) {
          onReach();
        }
      };
      element.addEventListener(WEBVIEW_GUEST_FOCUS_EVENT, reached);
      return () => {
        element.removeEventListener(WEBVIEW_GUEST_FOCUS_EVENT, reached);
      };
    }
  }, [element, onReach, unclickable]);

  return (
    <webview
      className={viewStyles}
      ref={setElement}
      style={{
        ...(isPageFullscreen
          ? FILLING
          : {
              blockSize: view.height,
              inlineSize: view.width,
              insetBlockStart: view.y,
              insetInlineStart: view.x,
            }),
        // Hidden, not removed: the page stays, as the app's hidden view does.
        visibility: view.isHidden || behindFilling ? "hidden" : undefined,
      }}
      // Read once, at insertion. The key keeps one element per view.
      window={view.id}
    />
  );
};

/** The box of a view whose page is fullscreen: the whole window's. */
const FILLING = {
  blockSize: "100%",
  inlineSize: "100%",
  insetBlockStart: 0,
  insetInlineStart: 0,
};

const reportedBelow = () => {
  // `PageView`'s own effect reports only what changes.
};

// The app's bounds are in the page's CSS pixels, from its top left corner.
const viewStyles = css({
  borderStyle: "none",
  position: "absolute",
});
