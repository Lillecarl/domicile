import { describe, expect, it, mock } from "bun:test";
import { fireEvent, renderHook } from "@testing-library/react";

import { capturingElement } from "./captured-element.fixture";
import { usePressesEndAsItLocks } from "./usePressesEndAsItLocks";

/** The hook on an open desktop, and an element that hears cancels. */
const pressable = () => {
  const { rerender } = renderHook(
    (locked: boolean) => {
      usePressesEndAsItLocks(locked);
    },
    { initialProps: false },
  );
  const element = capturingElement();
  document.body.append(element);
  const canceled = mock((_pointerId: number) => undefined);
  element.addEventListener("pointercancel", ({ pointerId }) => {
    canceled(pointerId);
  });
  return { canceled, element, rerender };
};

describe("usePressesEndAsItLocks", () => {
  it("cancels a held press, and lets go of its pointer, as it locks", () => {
    const { canceled, element, rerender } = pressable();
    fireEvent.pointerDown(element, { pointerId: 7 });
    element.setPointerCapture(7);
    expect(canceled).not.toHaveBeenCalled();

    rerender(true);

    expect(canceled.mock.calls).toEqual([[7]]);
    expect(element.hasPointerCapture(7)).toBe(false);
  });

  it("leaves a released press alone", () => {
    const { canceled, element, rerender } = pressable();
    fireEvent.pointerDown(element, { pointerId: 7 });
    fireEvent.pointerUp(document, { pointerId: 7 });

    rerender(true);

    expect(canceled).not.toHaveBeenCalled();
  });

  it("leaves a press on the lock screen alone", () => {
    const { canceled, element, rerender } = pressable();
    rerender(true);
    fireEvent.pointerDown(element, { pointerId: 7 });

    rerender(false);

    expect(canceled).not.toHaveBeenCalled();
  });

  // A client's own title bar hands its press to an element of the shell's.
  it("cancels where the pointer was captured since the press", () => {
    const { canceled, element, rerender } = pressable();
    fireEvent.pointerDown(document.body, { pointerId: 7 });
    element.setPointerCapture(7);
    fireEvent(
      element,
      new PointerEvent("gotpointercapture", { bubbles: true, pointerId: 7 }),
    );

    rerender(true);

    expect(canceled.mock.calls).toEqual([[7]]);
  });

  it("cancels on the window once the pressed element is gone", () => {
    const { element, rerender } = pressable();
    const canceled = mock(() => undefined);
    window.addEventListener(
      "pointercancel",
      () => {
        canceled();
      },
      { once: true },
    );
    fireEvent.pointerDown(element, { pointerId: 7 });
    element.remove();

    rerender(true);

    expect(canceled).toHaveBeenCalledTimes(1);
  });
});
