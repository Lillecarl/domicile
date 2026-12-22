// The keyboard: chords the shell grabs from clients, and the seat's held
// modifiers. See docs/architecture/KEYBINDINGS.md.

import type { DomicileHost, DomicileShortcutEvent } from "../domicile-host";
import type { On } from "./subscribe";
import { hostEvent, on } from "./subscribe";
import type { System } from "./system-calls";

/** A grabbed chord, pressed or let go. `keycode` is an evdev code. */
export type Shortcut = {
  chord: string;
  keycode: number;
  altKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
};

/** How {@link Keyboard.grab} takes a chord. */
export type GrabOptions = {
  /**
   * Whether the chord stays the shell's while the window with the keyboard
   * holds a shortcuts inhibitor, as sway's `bindsym --inhibited`: the way back
   * to the desktop from a VM. Otherwise that window gets it as a key.
   */
  readonly whileInhibited?: boolean;
  /**
   * For a modifier alone, a tap of it: the longest it may be held, in
   * milliseconds, and still be a tap. The engine's default, 300, unless set.
   */
  readonly longestTap?: number;
};

/**
 * The seat's modifiers, which count only keys forwarded to a client. See
 * "Reading held modifiers" in platform/sdk/core/docs/ELEMENTS.md.
 */
export type Modifiers = {
  alt: boolean;
  ctrl: boolean;
  shift: boolean;
  meta: boolean;
};

export type KeyboardListeners = {
  /** A grabbed chord was pressed, in a `<webview>` or on the page. */
  shortcut: (shortcut: Shortcut) => void;
  /** A pressed chord's key or one of its modifiers came up. */
  shortcutrelease: (shortcut: Shortcut) => void;
  modifierschange: () => void;
};

export type Keyboard = {
  /** `undefined` until the compositor says. */
  readonly modifiers: Modifiers | undefined;
  /**
   * Route `chord`, in sway's grammar such as `Meta+Shift+l`, to the page
   * rather than to the focused client. Throws a SyntaxError for a chord
   * written wrong.
   */
  grab: (chord: string, options?: GrabOptions) => void;
  /** Answer one {@link Keyboard.grab}; the last gives the key back. */
  ungrab: (chord: string) => void;
  /**
   * Hear `input.keyboard`'s keymaps and the one the desktop types on, at once
   * and on each switch or reload. Allowed while the desktop is locked.
   */
  keymaps: System["keymaps"];
  /**
   * Switch every keyboard to another of the config's keymaps, until the
   * desktop restarts. Allowed while the desktop is locked.
   */
  selectKeymap: System["selectKeymap"];
  /**
   * Activate, deactivate or toggle the shortcuts inhibitor of the window with
   * the keyboard, as sway's `seat shortcuts_inhibitor`. Its
   * `DomicileWindow.inhibitsShortcuts` follows. A window holding none changes
   * nothing. Bind it to a chord grabbed `whileInhibited`.
   */
  switchShortcutsInhibitor: System["switchShortcutsInhibitor"];
  /**
   * Be the desktop's on-screen keyboard: hear the editor it types into, at once
   * and whenever the focused editor changes, `enabled: false` when none has the
   * keyboard. While any page listens, the desktop's own input method holds the
   * seat. Fails `SystemErrorKind.AlreadyExists` while another input method, such
   * as fcitx5, does. Allowed while the desktop is locked. See
   * docs/architecture/TEXT-INPUT.md#on-screen-keyboard.
   */
  screen: System["screenKeyboard"];
  /**
   * Type into the editor {@link Keyboard.screen} hears: delete around the
   * cursor, commit text, then show a preedit, together. Fails
   * `SystemErrorKind.NotFound` when no page is the keyboard or no editor takes
   * its text.
   */
  typeOnScreen: System["typeOnScreen"];
  /**
   * Tap the key that types the XKB keysym named `key`, such as `Return` or
   * `BackSpace`, for what is no text and for editors that take no input method,
   * such as terminals. Fails `SystemErrorKind.Locked` while the desktop is
   * locked.
   */
  tapOnScreen: System["tapOnScreen"];
  on: On<KeyboardListeners>;
};

export type KeyboardHost = Pick<
  DomicileHost,
  | "addEventListener"
  | "altKey"
  | "ctrlKey"
  | "grabShortcut"
  | "metaKey"
  | "removeEventListener"
  | "shiftKey"
  | "ungrabShortcut"
>;

export const keyboard = (
  host: KeyboardHost,
  calls: Pick<
    System,
    | "keymaps"
    | "screenKeyboard"
    | "selectKeymap"
    | "switchShortcutsInhibitor"
    | "tapOnScreen"
    | "typeOnScreen"
  >,
): Keyboard => ({
  grab: (chord, { whileInhibited = false, longestTap } = {}) => {
    // Left off unless set, as a grab by an older shell is.
    if (longestTap !== undefined) {
      host.grabShortcut(chord, whileInhibited, longestTap);
    } else if (whileInhibited) {
      host.grabShortcut(chord, true);
    } else {
      host.grabShortcut(chord);
    }
  },
  keymaps: () => calls.keymaps(),
  get modifiers() {
    return modifiersOf(host);
  },
  on: on<KeyboardListeners>({
    modifierschange: (listener) =>
      hostEvent(host, "modifierschanged", () => listener()),
    shortcut: (listener) =>
      hostEvent(host, "shortcut", (event) => listener(shortcutOf(event))),
    shortcutrelease: (listener) =>
      hostEvent(host, "shortcutrelease", (event) =>
        listener(shortcutOf(event)),
      ),
  }),
  screen: () => calls.screenKeyboard(),
  selectKeymap: (choice) => calls.selectKeymap(choice),
  switchShortcutsInhibitor: (action) => calls.switchShortcutsInhibitor(action),
  tapOnScreen: (key) => calls.tapOnScreen(key),
  typeOnScreen: (typed) => calls.typeOnScreen(typed),
  ungrab: (chord) => {
    host.ungrabShortcut(chord);
  },
});

const modifiersOf = ({
  altKey,
  ctrlKey,
  shiftKey,
  metaKey,
}: KeyboardHost): Modifiers | undefined =>
  altKey === null || ctrlKey === null || shiftKey === null || metaKey === null
    ? undefined
    : { alt: altKey, ctrl: ctrlKey, meta: metaKey, shift: shiftKey };

const shortcutOf = (event: DomicileShortcutEvent): Shortcut => ({
  altKey: event.altKey,
  chord: event.chord,
  ctrlKey: event.ctrlKey,
  keycode: event.keycode,
  metaKey: event.metaKey,
  shiftKey: event.shiftKey,
});
