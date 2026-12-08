// The controls drawn at a tab's end and on a tab rail, which `runManganese`'s
// `tab` and `tabRail` options choose. See `docs/WINDOW-MANAGEMENT.md#tab-controls`.

import type { ReactNode } from "react";
import { createContext } from "react";

import {
  CloseTabButton,
  FloatTabButton,
  MaximizeTabButton,
} from "./TabButtons";
import {
  FloatGroupButton,
  MaximizeGroupButton,
  NewTabButton,
} from "./TabRailButtons";

/** The controls at the end of every tab and window bar. */
export type TabControls = {
  /** Shown on every tab, the hidden ones under the pointer. */
  readonly always: readonly ReactNode[];
  /**
   * Shown on the open tab under the pointer or keyboard, and on a window's
   * own bar. A hidden tab leaves them out.
   */
  readonly onHover: readonly ReactNode[];
};

/** The controls on a tabbed group's rail. */
export type TabRailControls = {
  /** Just past the last tab. */
  readonly afterTabs: readonly ReactNode[];
  /** At the rail's far end. */
  readonly end: readonly ReactNode[];
};

/** Every title's controls. */
export type TitleControls = {
  readonly tab: TabControls;
  readonly tabRail: TabRailControls;
};

/** Manganese's own controls. */
export const DEFAULT_TITLE_CONTROLS: TitleControls = {
  tab: {
    always: [<CloseTabButton key="close" />],
    onHover: [<FloatTabButton key="float" />, <MaximizeTabButton key="max" />],
  },
  tabRail: {
    afterTabs: [<NewTabButton key="new" />],
    end: [<FloatGroupButton key="float" />, <MaximizeGroupButton key="max" />],
  },
};

/** The controls tabs and tab rails draw, manganese's unless a shell sets them. */
export const TitleControlsContext = createContext<TitleControls>(
  DEFAULT_TITLE_CONTROLS,
);

/** The controls `tab` and `tabRail` name, with manganese's for the rest. */
export const titleControlsOf = (
  tab: Partial<TabControls> = {},
  tabRail: Partial<TabRailControls> = {},
): TitleControls => ({
  tab: { ...DEFAULT_TITLE_CONTROLS.tab, ...tab },
  tabRail: { ...DEFAULT_TITLE_CONTROLS.tabRail, ...tabRail },
});
