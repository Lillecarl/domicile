import { describe, expect, it } from "bun:test";
import type {
  PortalAnswer as Answered,
  FrozenDesk,
} from "@domicile-desktop/sdk/portal";
import { PortalAnswer } from "@domicile-desktop/sdk/portal";
import { fireEvent, render, screen } from "@testing-library/react";

import { PickColorDialog } from "./PickColorDialog";

const DESK: FrozenDesk = {
  desk: { position: [0, 0], size: [150, 50] },
  frame: "data:image/png;base64,AA==",
  height: 100,
  monitors: [],
  width: 300,
  windows: [],
};

describe(PickColorDialog, () => {
  it("picks the pixel tapped, which no move comes before", () => {
    const answers: Answered[] = [];
    render(
      <PickColorDialog
        answer={(answer) => {
          answers.push(answer);
        }}
        asker="Paint"
        body={DESK}
        presence={{ onOpenChangeComplete: () => undefined, open: true }}
        screen={undefined}
      />,
    );
    const desk = screen.getByRole("button", { name: /^Pick the pixel/ });
    desk.getBoundingClientRect = () => new DOMRect(0, 0, 150, 50);

    fireEvent.pointerDown(desk, { button: 0, clientX: 5, clientY: 10 });
    fireEvent.click(desk);

    expect(answers).toStrictEqual([PortalAnswer.PickColor({ x: 10, y: 20 })]);
  });
});
