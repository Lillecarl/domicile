import type { RefCallback } from "react";
import { createContext } from "react";

/** How a `PageModal` reaches past its window. */
export type PageModalReach = {
  /** Whether its page is private, which an agent must not see named. */
  isPrivate: boolean;
  /** Gets the dialog, which is outside the window's own elements. */
  ref: RefCallback<HTMLElement>;
};

/**
 * Lets a `PageModal` reach past a window too small to show it whole, such as
 * a site's own little popup, as Chrome's dialogs do. Without one it stays in
 * its window. Set only while the user sees the window: the dialog is then
 * drawn over the whole desk.
 */
export const PageModalReachContext = createContext<PageModalReach | undefined>(
  undefined,
);
