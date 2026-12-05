import { describe, expect, it } from "bun:test";
import type { FrozenDesk } from "@domicile-desktop/sdk/portal";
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

describe(SourcePicker, () => {
  it("keeps the pointer an area is dragged with, so letting go off the desk ends the drag", () => {
    render(
      <SourcePicker
        caption="Drag to pick an area"
        desk={DESK}
        label="Sources"
        multiple={false}
        onDrag={() => undefined}
        onPick={() => undefined}
        picked={[]}
        previewWindow={() => {
          throw new Error("no window is drawn alone");
        }}
        sections={[]}
      />,
    );
    const desk = screen.getByRole("group", { name: "Drag to pick an area" });

    fireEvent.pointerDown(desk, { pointerId: 7 });

    expect(desk.hasPointerCapture(7)).toBe(true);
  });
});
