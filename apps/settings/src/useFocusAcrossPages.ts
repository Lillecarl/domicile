// Focus, when the control that had it goes with the page it was on.

import { useEffect, useRef } from "react";

import type { Opened } from "./App";
import type { PageId } from "./pages";
import { PAGES } from "./pages";

/**
 * Keeps focus in the window as `opened` changes, if the change took away the
 * control that had it: to the setting a search found, else the row that opened
 * the page just left, else the page's heading. With no page opened, to the
 * list's entry for the page left.
 *
 * @returns a ref for the element around the list and the page.
 */
export const useFocusAcrossPages = (opened: Opened | undefined) => {
  const layout = useRef<HTMLDivElement>(null);
  const last = useRef(opened);
  useEffect(() => {
    const left = last.current;
    last.current = opened;
    if (left !== opened && layout.current !== null && isFocusLost()) {
      selectorsFor(left, opened)
        .values()
        .map((selector) => layout.current?.querySelector<HTMLElement>(selector))
        .find((element) => element !== null && element !== undefined)
        ?.focus();
    }
  }, [opened]);
  return layout;
};

/** Where focus could go, best first. */
const selectorsFor = (
  left: Opened | undefined,
  opened: Opened | undefined,
): string[] =>
  opened === undefined
    ? pageOf(left).map((page) => `[data-lists="${PAGES[page].parent ?? page}"]`)
    : [
        "main [data-found] :is(input, button, select, textarea)",
        ...pageOf(left).map((page) => `main [data-opens="${page}"]`),
        "main h1",
      ];

/** The page `opened` names, as a list of one or none. */
const pageOf = (opened: Opened | undefined): PageId[] =>
  opened === undefined ? [] : [opened.page];

/** Whether what had focus is gone, or in the half of a narrow window hidden. */
const isFocusLost = (): boolean => {
  const { activeElement } = document;
  return (
    activeElement === null ||
    activeElement === document.body ||
    !activeElement.checkVisibility()
  );
};
