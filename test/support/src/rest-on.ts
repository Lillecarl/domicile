import { jest } from "bun:test";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/** How long the pointer rests on a trigger before its tooltip opens: Base UI's default. */
const TOOLTIP_DELAY_MS = 600;

/**
 * Rests the pointer on `trigger` until its tooltip opens. Runs on fake timers,
 * so the test waits on no clock, and puts the real ones back after.
 */
export const restOn = async (trigger: Element): Promise<void> => {
  jest.useFakeTimers();
  try {
    await userEvent
      .setup({ advanceTimers: jest.advanceTimersByTime })
      .hover(trigger);
    act(() => {
      jest.advanceTimersByTime(TOOLTIP_DELAY_MS);
    });
    // Positioning the tooltip resolves in a promise.
    await act(() => Promise.resolve());
  } finally {
    jest.useRealTimers();
  }
};
