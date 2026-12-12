// What a tab rail tells the controls on it. See `title-controls.tsx`.

import { useProvided } from "@domicile-desktop/sdk-react/use-provided";
import { createContext } from "react";

/** The tab rail, a tabbed group's strip of tabs, a control sits on. */
export type TabRail = {
  /** Whether the group floats. */
  floating: boolean;
  /** Whether the group fills the screen. */
  fullscreen: boolean;
  /** Opens the launcher, so what it opens joins the group as a tab. */
  newTab: () => void;
  /**
   * Runs `domicile <args>`, such as `["open", url]` or `["exec", "foot"]`,
   * after focusing the open tab, so a window it opens joins the group as a
   * tab beside it.
   */
  run: (args: readonly string[]) => void;
  /** Floats or tiles the whole group. */
  toggleFloating: () => void;
  /** Fills the screen with the whole group, or gives it back. */
  toggleFullscreen: () => void;
};

export const TabRailContext = createContext<TabRail | undefined>(undefined);

/** The tab rail this control is on. Throws outside one. */
export const useTabRail = (): TabRail =>
  useProvided(TabRailContext, "a tab rail (TabRailContext)");
