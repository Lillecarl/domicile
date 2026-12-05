// The page's `devicePixelRatio`, kept current as the desk's scale changes.

import { useEffect, useState } from "react";

/** The parts of a window this reads. */
type View = {
  readonly devicePixelRatio: number;
  readonly matchMedia: (
    query: string,
  ) => Pick<EventTarget, "addEventListener" | "removeEventListener">;
};

/** `view`'s `devicePixelRatio`, or else the page's. */
const ratioOf = (view: View | undefined) =>
  view === undefined ? devicePixelRatio : view.devicePixelRatio;

/**
 * `view`'s `devicePixelRatio`, or else the page's. A `(resolution: …)` query
 * on the current ratio fires `change` when it stops matching, so each ratio
 * gets its own query. The page's window is read by name, never handed on.
 */
export const useDevicePixelRatio = (view?: View): number => {
  const [ratio, setRatio] = useState(() => ratioOf(view));
  useEffect(() => {
    const resolution = `(resolution: ${ratio.toString()}dppx)`;
    const query =
      view === undefined ? matchMedia(resolution) : view.matchMedia(resolution);
    const onChange = () => {
      setRatio(ratioOf(view));
    };
    query.addEventListener("change", onChange);
    return () => {
      query.removeEventListener("change", onChange);
    };
  }, [ratio, view]);
  return ratio;
};
