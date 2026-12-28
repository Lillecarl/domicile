import { shortcutKey } from "@domicile-desktop/sdk/shortcut-key";

import type { Arrange } from "./useArrange";

/** What Ctrl+Z or Ctrl+Shift+Z does, or `undefined` for any other key. */
export const undoStep = (
  {
    code,
    ctrlKey,
    key,
    metaKey,
    shiftKey,
  }: Pick<KeyboardEvent, "code" | "ctrlKey" | "key" | "metaKey" | "shiftKey">,
  { redo, undo }: Pick<Arrange, "redo" | "undo">,
): (() => void) | undefined => {
  if (
    (ctrlKey || metaKey) &&
    shortcutKey({ code, key }).toLowerCase() === "z"
  ) {
    return shiftKey ? redo : undo;
  } else {
    return undefined;
  }
};

/** Whether a field, menu or dialog has the keyboard. */
export const isBusyElsewhere = (): boolean =>
  (document.activeElement?.closest(
    "input:not([type=radio]), textarea, [role=menu], [role=dialog], [role=listbox]",
  ) ?? null) !== null;
