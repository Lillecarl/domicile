import type { Display } from "@domicile-desktop/sdk-component-library/display-source";
import { useEffect } from "react";
import { GRABBING_SHEET } from "../GrabbingSheet";
import { WINDOW_FRAME } from "../WindowFrame";
import { WindowAction } from "../window-state";
import { screenUnder } from "./screen-under";

export { screenUnder };

type Options = {
  act: (action: WindowAction) => void;
  /** The host's desktop, or `undefined` before it is described. */
  displays: readonly Display[] | undefined;
  /**
   * The screen with keyboard focus, or `undefined` to hear of the pointer on
   * every screen.
   */
  focused: string | undefined;
};

/**
 * Move keyboard focus to the screen under the pointer, like sway's
 * `focus_follows_mouse` across outputs.
 *
 * Needed for screens: entering a window already focuses its screen, but an
 * empty monitor has no window to enter, so the next window would open on the
 * old one.
 *
 * Ignored over windows, even where a window spills onto another screen, over
 * the parts drawn outside a window's frame that name it (`data-window`: title
 * bars, borders, and the grabs held Meta puts over windows), and over the sheet
 * a moving window puts over the desk. Otherwise a float dragged half across,
 * or hovered with Meta held, would hand focus to the other screen, whose
 * windows would then stack over it.
 *
 * Only acts when focus is on another screen, since this runs on every
 * `pointermove`.
 */
export const useScreenFollowsPointer = ({
  act,
  displays,
  focused,
}: Options): void => {
  useEffect(() => {
    const moved = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest(
          `[${WINDOW_FRAME}], [data-window], [${GRABBING_SHEET}]`,
        ) !== null
      ) {
        return;
      }
      const name = screenUnder(displays ?? [], [event.clientX, event.clientY]);
      if (name !== undefined && name !== focused) {
        act(WindowAction.ScreenHovered(name));
      }
    };
    // On the document, like `usePointerWarp`: a pointer over a window is still
    // this page's pointer.
    document.addEventListener("pointermove", moved);
    return () => {
      document.removeEventListener("pointermove", moved);
    };
  }, [act, displays, focused]);
};
