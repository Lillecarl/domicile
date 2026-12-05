// What a bar tells the items in it.

import { useProvided } from "@domicile-desktop/sdk-react/use-provided";
import { createContext } from "react";

/** One bar: the desktop's on a screen, or the lock screen's. */
export type Bar = {
  /** Whether the desktop is locked, so items offer only what it allows. */
  locked: boolean;
  /**
   * Whether an item may open its panel by itself, such as when a download
   * starts: on the screen with the keyboard, so it opens once, and never on
   * the lock screen.
   */
  popsUp: boolean;
  /** The monitor this bar is on, where its panels open. */
  screen: string;
};

export const BarContext = createContext<Bar | undefined>(undefined);

/** The bar this item is on. Throws outside a bar. */
export const useBar = (): Bar => useProvided(BarContext, "a bar (BarContext)");
