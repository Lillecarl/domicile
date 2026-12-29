import type { Windows } from "@domicile-desktop/sdk/desktop/windows";
import { useEffect, useEffectEvent, useRef } from "react";

import type { Rect } from "./rect";

type Size = Pick<Rect, "height" | "width">;

type Options = {
  /** The host's id for the window's client. */
  appId: string;
  /**
   * The box the client is given to draw in. `undefined` for a window whose size
   * is the shell's alone: a tile, or one the user is resizing.
   */
  box: Size | undefined;
  /** The client keeps another size, which its box should grow `by` to fit. */
  onOwnSize: (by: Rect) => void;
  /** Read for the size the client drew. */
  windows: Pick<Windows, "list" | "on">;
};

/**
 * Asks for a box of the size a floating client draws, as sway gives it.
 *
 * A floating client is free to draw another size than its box: a dialog grows
 * with what it shows, and a video player keeps its film's shape. The engine
 * stretches what it drew over the box.
 *
 * - A client that drew at its box and then draws another size chose it.
 * - One that has not drawn at its box yet may be slow, so it gets
 *   {@link PATIENCE_MS} to, or {@link SILENCE_MS} while it draws nothing new.
 */
export const useOwnSize = ({ appId, box, onOwnSize, windows }: Options) => {
  // The last size asked for, and how many times in a row the client answered
  // one with another.
  const asked = useRef<{ size: Size; times: number } | undefined>(undefined);
  const ask = useEffectEvent((drawn: Size, by: Rect, times: number) => {
    asked.current = { size: drawn, times };
    onOwnSize(by);
  });

  const width = box?.width;
  const height = box?.height;
  useEffect(() => {
    if (width === undefined || height === undefined) {
      return undefined;
    } else {
      const given = { height, width };
      const last = asked.current;
      let times =
        last !== undefined && isSame(last.size, given) ? last.times : 0;
      let answered = false;
      let seen: Size | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const look = () => {
        const drawn = drawnBy(windows, appId);
        if (
          drawn !== undefined &&
          (drawn.height !== seen?.height || drawn.width !== seen.width)
        ) {
          const patience = seen === undefined ? SILENCE_MS : PATIENCE_MS;
          seen = drawn;
          clearTimeout(timer);
          if (isSame(drawn, given)) {
            answered = true;
            // It agrees, so its next size is a new choice.
            timer = setTimeout(() => {
              asked.current = undefined;
              times = 0;
            }, PATIENCE_MS);
          } else if (times < MOST_TIMES) {
            timer = setTimeout(
              () => {
                ask(drawn, between(given, drawn), times + 1);
              },
              answered ? STEADY_MS : patience,
            );
          }
        }
      };
      look();
      const stop = windows.on("change", look);
      return () => {
        clearTimeout(timer);
        stop();
      };
    }
  }, [appId, height, width, windows]);
};

/** How long a client gets to draw at a new box. */
const PATIENCE_MS = 500;

/** How long it gets while it still shows its last box's size, as when busy. */
const SILENCE_MS = 2000;

/** How long a client holds a size before it counts, past one that animates. */
const STEADY_MS = 100;

/** Asks in a row for a client that answers each with yet another size. */
const MOST_TIMES = 3;

/**
 * How far, in layout pixels, a client's size may be from its box. A client
 * draws whole pixels, and a box at a fractional scale has none.
 */
const ROUNDING = 1;

const isSame = (a: Size, b: Size): boolean =>
  Math.abs(a.width - b.width) <= ROUNDING &&
  Math.abs(a.height - b.height) <= ROUNDING;

/** The size client `appId` drew last, or `undefined` before it has. */
const drawnBy = (
  windows: Pick<Windows, "list">,
  appId: string,
): Size | undefined => {
  const window = windows.list.find((listed) => listed.appId === appId);
  return window?.width === undefined || window.height === undefined
    ? undefined
    : { height: window.height, width: window.width };
};

/** What `box` grows by to be `size`, its corner kept. */
const between = (box: Size, size: Size): Rect => ({
  height: size.height - box.height,
  width: size.width - box.width,
  x: 0,
  y: 0,
});
