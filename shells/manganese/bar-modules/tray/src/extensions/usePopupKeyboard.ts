import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import { useEffect, useEffectEvent } from "react";

/** The key that closes a popup, as in Chrome. */
const CLOSE_CHORD = "Escape";

/**
 * Gives a popup's `<webview>` the keyboard once it is `shown`, as Chrome does,
 * and calls `onClose` for Escape pressed in it.
 *
 * What took focus from the popup's panel while it loaded, such as a lock
 * screen, keeps it. Escape is grabbed only while the page has the keyboard:
 * the page would keep the key, and a dialog over the page has its own use for
 * it.
 */
export const usePopupKeyboard = (
  keyboard: Domicile["keyboard"],
  view: HTMLWebViewElement | null,
  shown: boolean,
  onClose: () => void,
): void => {
  const pressed = useEffectEvent((chord: string) => {
    if (chord === CLOSE_CHORD) {
      // First, so the page puts away a `<select>`'s list before it goes.
      view?.blur();
      onClose();
    }
  });

  // Before the focus below, whose event it hears.
  useEffect(() => {
    if (view === null) {
      return undefined;
    } else {
      let release: (() => void) | undefined;
      const lost = () => {
        release?.();
        release = undefined;
      };
      const moved = ({ target }: FocusEvent) => {
        if (target !== view) {
          lost();
        }
      };
      const took = () => {
        lost();
        // The engine says no `blur` as focus goes from the view's page to an
        // element of this document, such as a dialog over it.
        document.addEventListener("focusin", moved);
        keyboard.grab(CLOSE_CHORD);
        const stop = keyboard.on("shortcut", ({ chord }) => {
          pressed(chord);
        });
        release = () => {
          document.removeEventListener("focusin", moved);
          stop();
          keyboard.ungrab(CLOSE_CHORD);
        };
      };
      view.addEventListener("focus", took);
      view.addEventListener("blur", lost);
      return () => {
        view.removeEventListener("focus", took);
        view.removeEventListener("blur", lost);
        lost();
      };
    }
  }, [keyboard, view]);

  useEffect(() => {
    if (
      shown &&
      view?.closest("[role=dialog]")?.contains(document.activeElement) === true
    ) {
      view.focus({ preventScroll: true });
    }
  }, [shown, view]);
};
