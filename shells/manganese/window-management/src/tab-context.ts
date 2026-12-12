// What a tab or a window's bar tells the controls at its end. See
// `title-controls.tsx`.

import { useProvided } from "@domicile-desktop/sdk-react/use-provided";
import { createContext } from "react";

/** The tab, or a window's own bar, a control sits on. */
export type Tab = {
  /** Closes the window, or the group a group's tab stands for. */
  close: () => void;
  /** Whether the window floats. */
  floating: boolean;
  /** Whether the window fills the screen. */
  fullscreen: boolean;
  /** Toggles floating, like `floating toggle`. */
  toggleFloating: () => void;
  /** Toggles fullscreen, like `fullscreen toggle`. */
  toggleFullscreen: () => void;
  /** The window's id. */
  window: string;
};

export const TabContext = createContext<Tab | undefined>(undefined);

/** The tab this control is on. Throws outside a tab or a window's bar. */
export const useTab = (): Tab => useProvided(TabContext, "a tab (TabContext)");
