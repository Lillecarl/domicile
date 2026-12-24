import { describe, expect, it } from "bun:test";
import type { FrozenDesk, ShotRect } from "@domicile-desktop/sdk/portal";
import { fireEvent, render, screen } from "@testing-library/react";

import { SourcePicker } from "./SourcePicker";

const DESK: FrozenDesk = {
  desk: { position: [0, 0], size: [1920, 1080] },
  frame: "data:image/png;base64,",
  height: 1080,
  monitors: [],
  width: 1920,
  windows: [],
};

/** The picker over {@link DESK}, its picture, and the areas dragged. */
const picker = () => {
  const areas: ShotRect[] = [];
  render(
    <SourcePicker
      caption="Drag to pick an area"
      desk={DESK}
      label="Sources"
      multiple={false}
      onDrag={(area) => {
        areas.push(area);
      }}
      onPick={() => undefined}
      picked={[]}
      previewWindow={() => {
        throw new Error("no window is drawn alone");
      }}
      sections={[]}
    />,
  );
  const desk = screen.getByRole("group", { name: "Drag to pick an area" });
  desk.getBoundingClientRect = () => new DOMRect(0, 0, 192, 108);
  return { areas, desk };
};

describe(SourcePicker, () => {
  it("keeps the pointer an area is dragged with, so letting go off the desk ends the drag", () => {
    const { desk } = picker();

    fireEvent.pointerDown(desk, { button: 0, pointerId: 7 });

    expect(desk.hasPointerCapture(7)).toBe(true);
  });

  it("picks the area dragged over", () => {
    const { areas, desk } = picker();

    fireEvent.pointerDown(desk, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(desk, { clientX: 20, clientY: 30 });

    expect(areas).toStrictEqual([{ height: 201, width: 101, x: 100, y: 100 }]);
  });

  it("picks nothing from a click, or a right button's drag", () => {
    const { areas, desk } = picker();

    fireEvent.pointerDown(desk, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(desk, { clientX: 10, clientY: 10 });
    fireEvent.pointerUp(desk, { clientX: 10, clientY: 10 });
    fireEvent.pointerDown(desk, { button: 2, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(desk, { clientX: 20, clientY: 30 });

    expect(areas).toStrictEqual([]);
  });
});
