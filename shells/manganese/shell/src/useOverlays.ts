import { screenUnder } from "@domicile-desktop/manganese-window-management/screens/useScreenFollowsPointer";
import { WindowAction } from "@domicile-desktop/manganese-window-management/window-state";
import { WEBVIEW_GUEST_FOCUS_EVENT } from "@domicile-desktop/sdk/webview-element";
import type { Display } from "@domicile-desktop/sdk-component-library/display-source";
import type { Visit } from "@domicile-desktop/sdk-component-library/ModalDialog";
import { useCallback, useEffect, useRef, useState } from "react";

/** The overlays with a key that opens them. */
export enum Overlay {
  Clipboard,
  Launcher,
}

type Options = {
  act: (action: WindowAction) => void;
  /** The host's desktop, or `undefined` before it is described. */
  displays: readonly Display[] | undefined;
  /** The screen with keyboard focus. */
  focused: string;
  /** The desk's count of key presses (`WindowState.pressed`). */
  pressed: number;
};

/** The window or screen the pointer is over, and the screen it is on. */
type Hover = { action: WindowAction; screen: string };

/**
 * Keeps the focus with the overlays that hold the keyboard while the pointer
 * wanders to other screens, and says when the user goes to one on purpose.
 */
export const useOverlays = ({ act, displays, focused, pressed }: Options) => {
  // The screens of the overlays holding the keyboard.
  const [held, setHeld] = useState<readonly (string | undefined)[]>([]);
  const [visit, setVisit] = useState<Visit | undefined>(undefined);
  // The overlay its key last moved, and the visit that took it along.
  const [moved, setMoved] = useState<
    { overlay: Overlay; visit: Visit } | undefined
  >(undefined);
  // A hover that waits while an overlay on another screen has the keyboard. A
  // ref, since nothing draws it.
  const waiting = useRef<Hover | undefined>(undefined);

  // A key that moves the focus to another screen goes there on purpose.
  const [seen, setSeen] = useState({ focused, pressed });
  if (seen.focused !== focused || seen.pressed !== pressed) {
    setSeen({ focused, pressed });
    if (seen.focused !== focused && seen.pressed !== pressed) {
      setVisit({ screen: focused, takesDialogs: false });
      setMoved(undefined);
    }
  }

  const hold = useCallback((screen: string | undefined) => {
    setHeld((screens) => [...screens, screen]);
    return () => {
      setHeld((screens) => {
        const index = screens.indexOf(screen);
        return screens.filter((_, at) => at !== index);
      });
    };
  }, []);

  const elsewhere = useCallback(
    (screen: string) => held.length > 0 && !held.includes(screen),
    [held],
  );

  const follow = useCallback(
    (action: WindowAction, screen: string | undefined) => {
      if (screen !== undefined && elsewhere(screen)) {
        waiting.current = { action, screen };
      } else {
        waiting.current = undefined;
        act(action);
      }
    },
    [act, elsewhere],
  );

  const stay = useCallback(() => {
    waiting.current = undefined;
  }, []);

  const resume = useCallback(() => {
    const hover = waiting.current;
    waiting.current = undefined;
    if (hover !== undefined) {
      act(hover.action);
    }
  }, [act]);

  // Going somewhere on purpose settles where the focus is.
  useEffect(() => {
    if (visit !== undefined) {
      stay();
    }
  }, [stay, visit]);

  // The last overlay let go, so the focus follows the pointer again.
  const free = held.length === 0;
  useEffect(() => {
    if (free) {
      resume();
    }
  }, [free, resume]);

  const pointed = useCallback(() => waiting.current?.screen, []);

  const move = useCallback(
    (overlay: Overlay, screen: string) => {
      waiting.current = undefined;
      act(WindowAction.ScreenHovered(screen));
      setVisit({ screen, takesDialogs: false });
      setMoved({ overlay, visit: { screen, takesDialogs: true } });
    },
    [act],
  );

  const visitOf = (overlay: Overlay): Visit | undefined =>
    moved?.overlay === overlay ? moved.visit : visit;

  useEffect(() => {
    /** What the pointer is over: its presses in a page never reach here. */
    let over: { screen: string | undefined; target: EventTarget | null } = {
      screen: undefined,
      target: null,
    };
    const goTo = (screen: string | undefined) => {
      if (screen !== undefined && elsewhere(screen)) {
        if (waiting.current?.screen !== screen) {
          waiting.current = {
            action: WindowAction.ScreenHovered(screen),
            screen,
          };
        }
        resume();
        setVisit({ screen, takesDialogs: false });
        setMoved(undefined);
      }
    };
    const screenAt = ({ clientX, clientY }: PointerEvent) =>
      screenUnder(displays ?? [], [clientX, clientY]);
    const crossed = (event: PointerEvent) => {
      over = { screen: screenAt(event), target: event.target };
    };
    const pressedOn = (event: PointerEvent) => {
      // A dialog's own menu can reach over another screen.
      if (
        !(event.target instanceof Element) ||
        event.target.closest("[data-base-ui-portal]") === null
      ) {
        goTo(screenAt(event));
      }
    };
    // Also sent for the last page used when the shell takes the keyboard, so
    // a press is one on the page under the pointer.
    const pageFocused = (event: Event) => {
      if (event.target === over.target) {
        goTo(over.screen);
      }
    };
    document.addEventListener("pointerover", crossed);
    document.addEventListener("pointerdown", pressedOn, true);
    document.addEventListener(WEBVIEW_GUEST_FOCUS_EVENT, pageFocused);
    return () => {
      document.removeEventListener("pointerover", crossed);
      document.removeEventListener("pointerdown", pressedOn, true);
      document.removeEventListener(WEBVIEW_GUEST_FOCUS_EVENT, pageFocused);
    };
  }, [displays, elsewhere, resume]);

  return {
    /**
     * Follows the pointer onto `screen`, or off every one, with `action`, or
     * has it wait.
     */
    follow,
    /** Whether an overlay holds the keyboard. */
    held: !free,
    /** Takes the keyboard for an overlay on a screen; see `PinnedDialog`. */
    hold,
    /** Moves an open overlay to a screen. */
    move,
    /** The other screen the pointer is on while an overlay is open. */
    pointed,
    /**
     * Follows the pointer to where it wandered. Also done once no overlay is
     * open; doing it as one closes spares the window here a moment's focus.
     */
    resume,
    /**
     * Leaves the focus here when the overlay closes, wherever the pointer
     * wandered.
     */
    stay,
    /** The last screen the user went to on purpose. */
    visit,
    /** As `visit`, for an overlay its key can move. */
    visitOf,
  };
};
