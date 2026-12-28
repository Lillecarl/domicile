import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import { useCallback, useEffect, useMemo, useState } from "react";

/**
 * The modifiers the shell reacts to.
 *
 * Holding Meta gives the pointer to the shell so it can drag windows, like
 * sway's `floating_modifier`. Shift turns the drag into a resize.
 */
export type Modifiers = {
  meta: boolean;
  shift: boolean;
};

/** Which modifiers are down. */
type Down = Modifiers & { alt: boolean; ctrl: boolean };

/** No modifiers held. */
const NONE: Down = { alt: false, ctrl: false, meta: false, shift: false };

/**
 * Held modifiers, and whether their Shift is spent.
 *
 * One state value so `spent` always refers to the Shift in `down`.
 */
type Held = {
  down: Down;
  /**
   * Whether the Shift in `down` was part of a chord the desktop handled.
   *
   * Cleared on Shift release: the user pressed it for the chord, not to
   * resize, so it doesn't count until pressed again.
   */
  spent: boolean;
};

/** Initial state. */
const NOTHING_HELD: Held = { down: NONE, spent: false };

type HeldModifiers = {
  modifiers: Modifiers;
  /** Whether any modifier is down, a spent Shift too. */
  anyHeld: boolean;
  /** Mark the held Shift as used by a chord the desktop handled. */
  spendShift: () => void;
};

/**
 * The modifiers the shell should act on, read from this page's own key events.
 *
 * - The compositor only sees keys the engine forwards while a client has the
 *   keyboard, so its modifier attributes miss keys pressed while the shell had
 *   focus. This page's events are the source of truth (see
 *   docs/architecture/A-DESKTOP-ON-A-TTY.md for input from DRM).
 * - While a browser window's `<webview>` has focus, this page gets no key
 *   events. The engine then reports the guest's modifiers with
 *   `modifierschanged`, which this uses only in that case.
 * - After Meta+Shift+Tab floats a window, the still-held Shift would start a
 *   resize. The chord calls {@link HeldModifiers.spendShift} to ignore it until
 *   it is pressed again.
 */
export const useModifiers = (
  domicile: Pick<Domicile, "keyboard">,
): HeldModifiers => {
  const [held, setHeld] = useState(NOTHING_HELD);

  // Keep the same object when nothing changed, to avoid a re-render per
  // keystroke.
  const settle = useCallback((after: (last: Down) => Down) => {
    setHeld((last) => {
      const next = after(last.down);
      return same(last.down, next)
        ? last
        : { down: next, spent: last.spent && next.shift };
    });
  }, []);

  // Spend only a Shift this page saw held. A chord can arrive from a window
  // whose keys this page doesn't see; marking Shift spent then would swallow
  // the next press.
  const spendShift = useCallback(() => {
    setHeld((last) => ({ ...last, spent: last.down.shift }));
  }, []);

  useEffect(() => {
    const follow = (event: KeyboardEvent) => {
      settle((last) => afterKey(event, last));
    };
    document.addEventListener("keydown", follow);
    document.addEventListener("keyup", follow);
    return () => {
      document.removeEventListener("keydown", follow);
      document.removeEventListener("keyup", follow);
    };
  }, [settle]);

  // This page misses key releases while it lacks the keyboard (e.g. a nested
  // desktop whose host took focus), which would leave Meta stuck. So blur
  // releases everything, and pointer events, which carry modifier state,
  // correct it. Capture phase, so nothing under the pointer can stop them.
  useEffect(() => {
    const released = () => {
      settle(() => NONE);
    };
    const pointed = (event: PointerEvent) => {
      settle(() => heldAt(event));
    };
    window.addEventListener("blur", released);
    document.addEventListener("pointermove", pointed, { capture: true });
    document.addEventListener("pointerdown", pointed, { capture: true });
    return () => {
      window.removeEventListener("blur", released);
      document.removeEventListener("pointermove", pointed, { capture: true });
      document.removeEventListener("pointerdown", pointed, { capture: true });
    };
  }, [settle]);

  useEffect(() => {
    const { keyboard } = domicile;
    return keyboard.on("modifierschange", () => {
      if (guestHasKeyboard()) {
        settle(() => keyboard.modifiers ?? NONE);
      }
    });
  }, [domicile, settle]);

  return useMemo(
    () => ({
      anyHeld:
        held.down.alt || held.down.ctrl || held.down.meta || held.down.shift,
      modifiers: {
        meta: held.down.meta,
        shift: held.down.shift && !held.spent,
      },
      spendShift,
    }),
    [held, spendShift],
  );
};

/** The modifiers `event` says are down. */
const heldAt = (event: KeyboardEvent | PointerEvent): Down => ({
  alt: event.altKey,
  ctrl: event.ctrlKey,
  meta: event.metaKey,
  shift: event.shiftKey,
});

/**
 * The modifiers down after `event`.
 *
 * Uses the event type for the modifier that changed, because Chromium on
 * Wayland reports a release with its flag still set. A shifted Alt's own flags
 * say Meta, so whether Meta is down is as `last` had it.
 */
const afterKey = (event: KeyboardEvent, last: Down): Down => {
  const down = event.type === "keydown";
  if (isShiftedAlt(event)) {
    return { ...heldAt(event), alt: down, meta: last.meta };
  } else {
    return afterNamedKey(event, down);
  }
};

/** {@link afterKey} for a key whose name is its modifier's. */
const afterNamedKey = (event: KeyboardEvent, down: boolean): Down => {
  const held = heldAt(event);
  switch (event.key) {
    case "Alt": {
      return { ...held, alt: down };
    }
    case "Control": {
      return { ...held, ctrl: down };
    }
    case "Meta": {
      return { ...held, meta: down };
    }
    case "Shift": {
      return { ...held, shift: down };
    }
    default: {
      return held;
    }
  }
};

/**
 * Whether `event` is the Alt key pressed with Shift down, which xkb names Meta.
 *
 * Without Shift, an Alt key named Meta is one a layout option swapped.
 */
const isShiftedAlt = (event: KeyboardEvent): boolean =>
  event.shiftKey && event.key === "Meta" && event.code.startsWith("Alt");

/** Whether two modifier states are equal. */
const same = (held: Down, next: Down): boolean =>
  held.alt === next.alt &&
  held.ctrl === next.ctrl &&
  held.meta === next.meta &&
  held.shift === next.shift;

/**
 * Whether a browser window's page has the keyboard, i.e. its `<webview>` is
 * the `activeElement` (see `BrowserWindow`).
 */
const guestHasKeyboard = (): boolean =>
  document.activeElement?.localName === "webview";
