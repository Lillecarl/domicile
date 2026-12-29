// Browser window keybindings, matching Chrome's.
//
// Matches on the character typed rather than the key's place, as Chrome does,
// so Ctrl+plus works on any layout. A key that types no Latin letter or digit
// is matched by its place; see `shortcutKey`. Desktop bindings are claimed from the compositor and
// never reach here; see `keyboard/useKeybindings.ts`.

import { shortcutKey } from "@domicile-desktop/sdk/shortcut-key";

/** A browser action triggered from the keyboard. */
export enum BrowserCommand {
  Back = "Back",
  Find = "Find",
  FocusAddress = "FocusAddress",
  Forward = "Forward",
  Inspect = "Inspect",
  /** Turns the pick mode on or off. See `PageElementPicker`. */
  Pick = "Pick",
  Print = "Print",
  Reload = "Reload",
  SearchPages = "SearchPages",
  ZoomIn = "ZoomIn",
  ZoomOut = "ZoomOut",
  ZoomReset = "ZoomReset",
}

/**
 * The keys of the commands below that an extension's command could have, as
 * Chrome's accelerators write them. A shell keeps them from extensions with
 * `extensions.reserveKeys`, as Chrome keeps its own. Zoom's `=` and `-` are
 * none an extension may have.
 */
export const BROWSER_KEYS: readonly string[] = [
  "Alt+D",
  "Alt+Left",
  "Alt+Right",
  "Ctrl+Shift+A",
  "Ctrl+Shift+C",
  "Ctrl+F",
  "Ctrl+Shift+F",
  "Ctrl+Shift+I",
  "Ctrl+L",
  "Ctrl+Shift+P",
  "Ctrl+R",
  "Ctrl+Shift+R",
  "Ctrl+0",
];

/** The `KeyboardEvent` fields a binding reads. */
type Press = Pick<
  KeyboardEvent,
  "altKey" | "code" | "ctrlKey" | "key" | "metaKey" | "shiftKey"
>;

/**
 * The command bound to a press, if any.
 *
 * Extra modifiers make a different chord, which may be bound elsewhere, so
 * they return `undefined`.
 */
export const browserCommandFor = (press: Press): BrowserCommand | undefined => {
  if (press.altKey && !press.ctrlKey && !press.metaKey && !press.shiftKey) {
    return altCommandFor(caseFolded(shortcutKey(press)));
  } else if (press.ctrlKey && !press.altKey && !press.metaKey) {
    return ctrlCommandFor(caseFolded(shortcutKey(press)), press.shiftKey);
  } else {
    return undefined;
  }
};

/**
 * Whether a press runs its `command`. A held key runs it once, as in Chrome,
 * or Ctrl+Shift+I would open window after window; zoom goes on.
 */
export const runsOnPress = (
  { repeat }: Pick<KeyboardEvent, "repeat">,
  command: BrowserCommand,
): boolean =>
  !repeat ||
  command === BrowserCommand.ZoomIn ||
  command === BrowserCommand.ZoomOut;

const altCommandFor = (key: string): BrowserCommand | undefined => {
  switch (key) {
    case "d": {
      return BrowserCommand.FocusAddress;
    }
    case "ArrowLeft": {
      return BrowserCommand.Back;
    }
    case "ArrowRight": {
      return BrowserCommand.Forward;
    }
    default: {
      return undefined;
    }
  }
};

/**
 * The Ctrl command for a case-folded key. Inspect, Pick, Print and SearchPages
 * need Shift, Ctrl+L and Ctrl+F5 need it released, and the rest ignore it, as
 * Chrome accepts both `=` and `+`, Ctrl+R and Ctrl+Shift+R.
 */
const ctrlCommandFor = (
  key: string,
  shiftKey: boolean,
): BrowserCommand | undefined => {
  switch (key) {
    // Chrome's tab search. Ctrl+A alone selects all.
    case "a": {
      return shiftKey ? BrowserCommand.SearchPages : undefined;
    }
    // Shift too: Ctrl+C alone is the page's copy. Chrome's Ctrl+Shift+C picks
    // an element in DevTools.
    case "c": {
      return shiftKey ? BrowserCommand.Pick : undefined;
    }
    case "f": {
      return BrowserCommand.Find;
    }
    // Shift makes it DevTools: Ctrl+I alone is a page's italic.
    case "i": {
      return shiftKey ? BrowserCommand.Inspect : undefined;
    }
    // Chrome's focus-location. Without Shift only: Ctrl+Shift+L is
    // Bitwarden's and other extensions' key.
    case "l": {
      return shiftKey ? undefined : BrowserCommand.FocusAddress;
    }
    // Shift too: Ctrl+P alone is Chrome's Print Preview, which the engine
    // does not have, and a page may want it.
    case "p": {
      return shiftKey ? BrowserCommand.Print : undefined;
    }
    case "r": {
      return BrowserCommand.Reload;
    }
    // Chrome's reload past the cache, which the engine has no call for. F5
    // alone never gets here: the engine reports only chords.
    case "F5": {
      return shiftKey ? undefined : BrowserCommand.Reload;
    }
    case "+":
    case "=": {
      return BrowserCommand.ZoomIn;
    }
    case "-":
    case "_": {
      return BrowserCommand.ZoomOut;
    }
    case "0": {
      return BrowserCommand.ZoomReset;
    }
    default: {
      return undefined;
    }
  }
};

/**
 * A one-character key in lowercase. Caps Lock flips a letter's case without
 * Shift, so case cannot tell Shift; `shiftKey` does. Named keys such as
 * `ArrowLeft` stay as they are.
 */
const caseFolded = (key: string): string =>
  key.length === 1 ? key.toLowerCase() : key;
