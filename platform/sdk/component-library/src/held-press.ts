import type { KeyboardEvent } from "react";

/**
 * Keeps a held Enter or Space from pressing what has focus: one held as the
 * dialog opens would answer it before the user reads it. Both still type.
 */
export const ignoreHeldPress = (event: KeyboardEvent<HTMLElement>) => {
  const { target } = event;
  const presses =
    (event.key === "Enter" && !takesNewLines(target)) ||
    (event.key === " " && target instanceof HTMLButtonElement);
  if (event.repeat && presses) {
    event.preventDefault();
    event.stopPropagation();
  }
};

const takesNewLines = (target: EventTarget): boolean =>
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLElement && target.isContentEditable);
