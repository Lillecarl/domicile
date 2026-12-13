import { jest } from "bun:test";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/** How long the pointer rests on a trigger before its tooltip opens: Base UI's default. */
const TOOLTIP_DELAY_MS = 600;

/**
 * Rests the pointer on `trigger` for `restMs`, long enough for its tooltip to
 * open: Base UI's default unless the tooltip sets its own delay. Runs on fake
 * timers, so the test waits on no clock, and puts the real ones back after.
 */
export const restOn = async (
  trigger: Element,
  restMs = TOOLTIP_DELAY_MS,
): Promise<void> => {
  jest.useFakeTimers();
  try {
    await userEvent
      .setup({ advanceTimers: jest.advanceTimersByTime })
      .hover(trigger);
    act(() => {
      jest.advanceTimersByTime(restMs);
    });
    // Positioning the tooltip resolves in a promise.
    await act(() => Promise.resolve());
    // Run what that scheduled for now. Switching back to real timers drops
    // fake ones left pending, and happy-dom batches every zero-delay timeout
    // behind the first one pending: dropping that one would leave every later
    // `setTimeout(…, 0)` in the run waiting forever.
    act(() => {
      jest.advanceTimersByTime(0);
    });
  } finally {
    jest.useRealTimers();
  }
};
