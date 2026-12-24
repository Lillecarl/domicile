import { useRef } from "react";

/** The scroll, in pixels, that is a step: under one notch of any wheel. */
const STEP = 50;

/**
 * Takes each `deltaY` of a wheel, and calls `onStep` with 1 as it turns up and
 * -1 as it turns down: once a notch, or once for every {@link STEP} a touchpad
 * scrolls. A sideways scroll does nothing.
 */
export const useWheelSteps = (onStep: (direction: -1 | 1) => void) => {
  const scrolled = useRef(0);
  return (deltaY: number) => {
    const isTurning = Math.sign(deltaY) === -Math.sign(scrolled.current);
    scrolled.current = (isTurning ? 0 : scrolled.current) + deltaY;
    if (Math.abs(scrolled.current) >= STEP) {
      onStep(scrolled.current < 0 ? 1 : -1);
      scrolled.current = 0;
    }
  };
};
