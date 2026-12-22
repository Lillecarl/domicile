import { useDomicile } from "@domicile-desktop/sdk-react/domicile-provider";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { Direction } from "../direction";
import type { PressOn } from "../handed-drag";
import type { Rect } from "../rect";
import { sameRect } from "../rect";
import type { Aim, Corner, Dragged, DropTargets } from "./aim";
import { AimKind, aimAt, cornerOf, homeOf } from "./aim";

/** A drag in progress, fixed when it started. See `useFloatDrag`. */
type Drag = {
  /** What the pointer is over: a drop it would land, or a strip move made. */
  aim: Aim | undefined;
  /** The edges a resize drags. */
  corner: Corner | undefined;
  /** What it moves. See `aimAt`. */
  dragged: Dragged;
  /** The strip move that undoes its strip moves, if it is a tab. */
  home: Aim | undefined;
  /** The pointer at the last move; the next delta is measured from it. */
  last: { x: number; y: number };
  onAim: (aim: Aim | undefined) => void;
  onDrop: () => void;
  onDropOn: (aim: Aim) => void;
  onPull: () => void;
  onStretch: (edge: Direction, by: number) => void;
  /**
   * Whether a move has gone {@link SLOP} from the press. Until then it does not
   * aim, so a click is not a drop.
   */
  pulled: boolean;
  /** Whether it has moved along its strip, which a cancel undoes. */
  strayed: boolean;
};

/** The running drag's state, for its cursor. */
type Held = { corner: Corner | undefined; pulled: boolean };

/** The secondary button, which resizes. */
const SECONDARY_BUTTON = 2;

/**
 * How far, in pixels, the pointer must move from the press before a move
 * aims. Matches GTK's drag threshold.
 */
const SLOP = 8;

/**
 * The chords that cancel a pulled move: Escape, and Escape with the Meta held
 * for a drag from inside the window, since a chord matches its modifiers
 * exactly.
 */
const CANCEL_CHORDS = ["Escape", "Meta+Escape"] as const;

export type TileDrag = {
  /**
   * The running drag, if any, with the corner it resizes from (`undefined`
   * for a move) and whether a move has been pulled.
   */
  drag: Held | undefined;
  /** Suppresses the context menu, since the right button resizes. */
  onContextMenu: (event: { preventDefault: () => void }) => void;
  /** Takes the press, from the element or handed from a client. */
  onPointerDown: (event: PressOn) => void;
};

type Options = {
  /** What it moves: a window, or a group. */
  dragged: Dragged;
  /** The window's box; the pointer's quarter picks the resize corner. */
  frame: Rect;
  /** Reports where a drop would land, for drawing. */
  onAim: (aim: Aim | undefined) => void;
  onDrop: () => void;
  onDropOn: (aim: Aim) => void;
  /** The window was taken hold of, to resize it or else to move it. */
  onGrab: (resizing: boolean) => void;
  /**
   * A move went {@link SLOP} from the press, so it moves the window. Once per
   * drag.
   */
  onPull: () => void;
  /** An edge dragged `by` pixels, rightwards or downwards. */
  onStretch: (edge: Direction, by: number) => void;
  /** Whether a drag started now resizes instead of moves. */
  resizes: boolean;
  /** What it can be dropped on, on every screen. */
  targets: DropTargets;
};

/**
 * Moves or resizes a tiled window by Meta+drag, like sway's
 * `floating_modifier` drag.
 *
 * A move retiles only on drop (see `aim.ts`), except a tab moving along its
 * strip, which moves at once. A resize drags the corner of the pointer's
 * quarter and updates the tree on each move. Escape cancels a pulled move, as
 * a canceled pointer does; it is grabbed, since a focused client or page would
 * get it otherwise. Listens on `window`, as `useFloatDrag` explains.
 */
export const useTileDrag = ({
  dragged,
  frame,
  onAim,
  onDrop,
  onDropOn,
  onGrab,
  onPull,
  onStretch,
  resizes,
  targets,
}: Options): TileDrag => {
  const { keyboard } = useDomicile();
  const running = useRef<Drag | undefined>(undefined);
  // The targets as drawn now: a tab moving along its strip moves the others.
  const targetsNow = useEffectEvent(() => targets);
  const [drag, setDrag] = useState<Held | undefined>(undefined);

  const held = drag !== undefined;
  const pulled = drag?.pulled === true;

  // Idempotent: one drag can get both a release and a cancel.
  const ended = useEffectEvent((end: (drag: Drag) => void) => {
    const started = running.current;
    if (started !== undefined) {
      running.current = undefined;
      setDrag(undefined);
      end(started);
    }
  });

  // Only while a drag runs, since every title bar has this hook. A layout
  // effect, so the listeners are up before the press's release can arrive.
  useLayoutEffect(() => {
    if (held) {
      const moved = (event: PointerEvent) => {
        const started = running.current;
        if (started !== undefined) {
          running.current = followed(
            started,
            targetsNow(),
            event.clientX,
            event.clientY,
          );
        }
      };
      const released = () => {
        ended(dropped);
      };
      const canceled = () => {
        ended(undone);
      };
      window.addEventListener("pointermove", moved);
      window.addEventListener("pointerup", released);
      window.addEventListener("pointercancel", canceled);
      return () => {
        window.removeEventListener("pointermove", moved);
        window.removeEventListener("pointerup", released);
        window.removeEventListener("pointercancel", canceled);
      };
    } else {
      return undefined;
    }
  }, [held]);

  useEffect(() => {
    if (pulled) {
      for (const chord of CANCEL_CHORDS) {
        keyboard.grab(chord, { whileInhibited: true });
      }
      const stop = keyboard.on("shortcut", ({ chord }) => {
        if (CANCEL_CHORDS.some((cancel) => cancel === chord)) {
          ended(undone);
        }
      });
      return () => {
        stop();
        for (const chord of CANCEL_CHORDS) {
          keyboard.ungrab(chord);
        }
      };
    } else {
      return undefined;
    }
  }, [keyboard, pulled]);

  return {
    drag,
    onContextMenu: (event) => {
      event.preventDefault();
    },
    onPointerDown: (event) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      const corner =
        resizes || event.button === SECONDARY_BUTTON
          ? cornerOf(frame, event.clientX, event.clientY)
          : undefined;
      running.current = {
        aim: undefined,
        corner,
        dragged,
        home: homeOf(targetsNow(), dragged),
        last: { x: event.clientX, y: event.clientY },
        onAim,
        onDrop,
        onDropOn,
        onPull: () => {
          setDrag({ corner, pulled: true });
          onPull();
        },
        onStretch,
        pulled: false,
        strayed: false,
      };
      setDrag({ corner, pulled: false });
      onGrab(corner !== undefined);
    },
  };
};

/** The drag with the pointer at `x`, `y`: resized, or re-aimed. */
const followed = (
  drag: Drag,
  targets: DropTargets,
  x: number,
  y: number,
): Drag => {
  const { corner } = drag;
  if (corner === undefined) {
    // `last` stays at the press until pulled, so this is measured from it.
    return drag.pulled || Math.hypot(x - drag.last.x, y - drag.last.y) >= SLOP
      ? aimed(drag, targets, x, y)
      : drag;
  } else {
    const dx = x - drag.last.x;
    const dy = y - drag.last.y;
    if (dx !== 0) {
      drag.onStretch(corner.horizontal, dx);
    }
    if (dy !== 0) {
      drag.onStretch(corner.vertical, dy);
    }
    return { ...drag, last: { x, y } };
  }
};

/** The move with the pointer at `x`, `y`, aimed at what is under it. */
const aimed = (
  drag: Drag,
  targets: DropTargets,
  x: number,
  y: number,
): Drag => {
  if (!drag.pulled) {
    drag.onPull();
  }
  const aim = aimAt(targets, drag.dragged, x, y);
  // Once per slot: the targets update only after the move renders.
  const strays = aim?.kind === AimKind.Strip && !landsAlike(aim, drag.aim);
  if (strays) {
    drag.onDropOn(aim);
  }
  // Report only changes, to avoid a redraw on every move.
  if (!landsAlike(pending(aim), pending(drag.aim))) {
    drag.onAim(pending(aim));
  }
  return {
    ...drag,
    aim,
    last: { x, y },
    pulled: true,
    strayed: drag.strayed || strays,
  };
};

/**
 * The drop a release would make, which the indicator shows. A strip move is
 * already made.
 */
const pending = (aim: Aim | undefined): Aim | undefined =>
  aim?.kind === AimKind.Strip ? undefined : aim;

/**
 * Whether two aims put the window in the same place. Each target and edge has
 * its own box, so comparing boxes compares aims.
 */
const landsAlike = (one: Aim | undefined, other: Aim | undefined): boolean =>
  one === undefined || other === undefined
    ? one === other
    : sameRect(one.rect, other.rect);

/** Ends a drag, dropping onto its aim if it has one. */
const dropped = (drag: Drag): void => {
  const aim = pending(drag.aim);
  if (aim !== undefined) {
    drag.onDropOn(aim);
  }
  finished(drag);
};

/**
 * Ends a canceled drag: it drops nothing, and a tab moved along its strip goes
 * back to its slot, as in Chrome's strip.
 */
const undone = (drag: Drag): void => {
  if (drag.strayed && drag.home !== undefined) {
    drag.onDropOn(drag.home);
  }
  finished(drag);
};

/** Clears a move's drop indicator, and says the drag is over. */
const finished = (drag: Drag): void => {
  if (drag.corner === undefined) {
    drag.onAim(undefined);
  }
  drag.onDrop();
};
