import type { MouseEvent } from "react";
import { useRef } from "react";

const RIGHT_BUTTON = 2;

/**
 * Mouse handlers for a text field whose text is nearly always replaced, such
 * as an address: the click that gives it the keyboard selects all of it, as in
 * Chrome. So does a right click, for the menu it opens. A double-click selects
 * the word under it. A later click places the caret, and a drag keeps what it
 * selected.
 */
export const useSelectOnFirstClick = () => {
  const firstClick = useRef(false);
  return {
    onClick: ({ currentTarget }: MouseEvent<HTMLInputElement>) => {
      if (
        firstClick.current &&
        currentTarget.selectionStart === currentTarget.selectionEnd
      ) {
        currentTarget.select();
      }
    },
    onMouseDown: ({
      button,
      currentTarget,
      detail,
    }: MouseEvent<HTMLInputElement>) => {
      // The browser selects a double-click's word only with nothing selected,
      // and the first click just selected everything.
      const wordClick = firstClick.current && detail === 2;
      firstClick.current = document.activeElement !== currentTarget;
      // Drops what was selected last time: pressed on, it would stay until
      // after the click, and read as a drag's. Only a focused field drops it.
      if (firstClick.current) {
        currentTarget.focus();
      }
      if (firstClick.current || wordClick) {
        currentTarget.setSelectionRange(0, 0);
      }
      // A right click opens the menu as it is pressed, with no click after it.
      if (firstClick.current && button === RIGHT_BUTTON) {
        currentTarget.select();
      }
    },
  };
};
