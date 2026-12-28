import { useEffect, useRef } from "react";

/**
 * Cancels every press still held as the desktop locks, so nothing is dragged
 * under the lock screen or once it unlocks. Every drag in the shell ends at a
 * `pointercancel`, or when it loses the pointer it captured.
 */
export const usePressesEndAsItLocks = (locked: boolean): void => {
  // Each pointer held down, and what cancels its press.
  const held = useRef(new Map<number, () => void>());

  // In the capture phase, so nothing that stops the event hides it.
  useEffect(() => {
    const presses = held.current;
    const taken = (event: PointerEvent) => {
      presses.set(event.pointerId, () => {
        cancel(event);
      });
    };
    const ended = ({ pointerId }: PointerEvent) => {
      presses.delete(pointerId);
    };
    document.addEventListener("pointerdown", taken, true);
    document.addEventListener("gotpointercapture", taken, true);
    window.addEventListener("pointerup", ended, true);
    window.addEventListener("pointercancel", ended, true);
    return () => {
      document.removeEventListener("pointerdown", taken, true);
      document.removeEventListener("gotpointercapture", taken, true);
      window.removeEventListener("pointerup", ended, true);
      window.removeEventListener("pointercancel", ended, true);
    };
  }, []);

  useEffect(() => {
    if (locked) {
      for (const cancelPress of [...held.current.values()]) {
        cancelPress();
      }
    }
  }, [locked]);
};

const cancel = ({ pointerId, target }: PointerEvent): void => {
  const canceled = new PointerEvent("pointercancel", {
    bubbles: true,
    pointerId,
  });
  if (target instanceof Element && target.isConnected) {
    target.dispatchEvent(canceled);
  } else {
    // A drag outlives its element, listening on `window` (see `useFloatDrag`).
    window.dispatchEvent(canceled);
  }
  if (target instanceof Element && target.hasPointerCapture(pointerId)) {
    target.releasePointerCapture(pointerId);
  }
};
