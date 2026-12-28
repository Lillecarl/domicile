import { useEffect, useRef } from "react";

/**
 * Focuses `waiting`, the element that answers what the popup's page waits on,
 * and gives the page the keyboard back once nothing waits, as Chrome does.
 *
 * `waiting` is `null` when missing because it comes from a callback ref.
 */
export const useAnsweringFocus = (
  view: HTMLWebViewElement | null,
  waiting: HTMLElement | null,
): void => {
  const answering = useRef(false);

  useEffect(() => {
    if (waiting !== null) {
      answering.current = true;
      waiting.focus({ preventScroll: true });
    } else if (answering.current) {
      answering.current = false;
      view?.focus({ preventScroll: true });
    }
  }, [view, waiting]);
};
