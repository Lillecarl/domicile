import { useLayoutEffect, useRef, useState } from "react";

import type { After } from "./after";

/**
 * `value` once `key` has rested for as long as `rest` waits; until then, the
 * last settled value.
 *
 * The preview uses this so it does not load a page per keystroke. It waits on
 * the key rather than the value because a choice is a new object every render.
 * `rest` must keep its identity across renders, or every render restarts it.
 */
export const useSettled = <T>(value: T, key: unknown, rest: After): T => {
  const [settled, setSettled] = useState({ key, value });
  const latest = useRef(value);

  // Layout effects, so the rest starts in the commit that draws `key`: once
  // the key is on screen, its wait is under way.
  useLayoutEffect(() => {
    latest.current = value;
  });

  useLayoutEffect(
    () =>
      rest(() => {
        setSettled({ key, value: latest.current });
      }),
    [key, rest],
  );

  // Once settled, return the current value for that key.
  return settled.key === key ? value : settled.value;
};
