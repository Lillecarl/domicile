import { describe, expect, it } from "bun:test";
import { Ok } from "@cprussin/option-result";
import type {
  FrozenDesk,
  PortalAnswer,
  ShotRect,
} from "@domicile-desktop/sdk/portal";
import { PortalAnswer as Answer } from "@domicile-desktop/sdk/portal";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { Mark } from "./markup/marks";
import { Mark as Marks } from "./markup/marks";
import { ScreenshotDialog } from "./ScreenshotDialog";

// A 3x2 PNG's signature and header, as a window's preview starts.
const PREVIEW = `data:image/png;base64,${Buffer.from(
  Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48,
    0x44, 0x52, 0, 0, 0, 30, 0, 0, 0, 20, 8, 6, 0, 0, 0,
  ]),
).toString("base64")}`;

/** A 300x100 frame of a desk 150x50 logical pixels big, with one window. */
const DESK: FrozenDesk = {
  desk: { position: [0, 0], size: [150, 50] },
  frame: "data:image/png;base64,AA==",
  height: 100,
  monitors: [],
  width: 300,
  windows: [{ appId: "kitty", id: "app-3", title: "~/src" }],
};

/** What a drawn marked-up shot was drawn from. */
type Drawn = { crop: ShotRect; marks: readonly Mark[]; picture: string };

/**
 * The dialog, the answers it gives and the marked-up shots it draws, each
 * drawn as `draw` answers.
 */
const dialog = (
  draw: () => Promise<string> = () => Promise.resolve("bWFya2Vk"),
) => {
  const answers: PortalAnswer[] = [];
  const drawn: Drawn[] = [];
  render(
    <ScreenshotDialog
      answer={(answer) => {
        answers.push(answer);
      }}
      apps={() => ({ icon: undefined, name: "Kitty" })}
      asker={undefined}
      body={DESK}
      browserWindows={[]}
      drawMarkedUp={(picture, crop, marks) => {
        drawn.push({ crop, marks, picture });
        return draw();
      }}
      pageIcon={() => undefined}
      presence={{ onOpenChangeComplete: () => undefined, open: true }}
      previewWindow={() => Promise.resolve(Ok(PREVIEW))}
      screen={undefined}
      shownWindows={() => []}
    />,
  );
  return { answers, drawn };
};

/** `element` as if shown at `box` in the page, taking the pointer. */
const placed = (
  element: Element,
  box: { height: number; left: number; top: number; width: number },
) =>
  Object.assign(element, {
    getBoundingClientRect: () => box,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
  });

/** Drags on `element` from `from` to `to`, in page pixels. */
const drag = (
  element: Element,
  from: readonly [number, number],
  to: readonly [number, number],
) => {
  fireEvent.pointerDown(element, {
    button: 0,
    clientX: from[0],
    clientY: from[1],
    pointerId: 1,
  });
  fireEvent.pointerMove(element, {
    clientX: to[0],
    clientY: to[1],
    pointerId: 1,
  });
  fireEvent.pointerUp(element, {
    clientX: to[0],
    clientY: to[1],
    pointerId: 1,
  });
};

const surface = () =>
  screen.getByRole("application", { name: "Screenshot to mark up" });

describe(ScreenshotDialog, () => {
  describe("marking up in the dialog", () => {
    it("saves the pick with the marks drawn on it", async () => {
      const { answers, drawn } = dialog();
      await userEvent.click(screen.getByRole("button", { name: "Mark up" }));
      await userEvent.click(screen.getByRole("button", { name: "Box" }));
      // The whole frame, shown at 150x50 page pixels.
      drag(
        placed(surface(), { height: 50, left: 0, top: 0, width: 150 }),
        [10, 10],
        [20, 30],
      );
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(drawn).toStrictEqual([
        {
          crop: { height: 100, width: 300, x: 0, y: 0 },
          marks: [Marks.Box([20, 20], [40, 60], "#ef4444", 8)],
          picture: DESK.frame,
        },
      ]);
      expect(answers).toMatchObject([{ copy: false, png: "bWFya2Vk" }]);
    });

    it("copies the pick as it is when nothing is drawn", async () => {
      const { answers, drawn } = dialog();
      await userEvent.click(screen.getByRole("button", { name: "Mark up" }));
      await userEvent.keyboard("{Control>}c{/Control}");

      expect(drawn).toStrictEqual([]);
      expect(answers).toStrictEqual([
        expect.objectContaining({
          area: { height: 100, width: 300, x: 0, y: 0 },
          copy: true,
        }),
      ]);
    });

    it("marks up a window on its own frame", async () => {
      const { drawn } = dialog();
      await userEvent.click(
        screen.getByRole("radio", { name: "Kitty: ~/src" }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Mark up" }));
      await userEvent.click(screen.getByRole("button", { name: "Pen" }));
      drag(
        placed(
          await screen.findByRole("application", {
            name: "Screenshot to mark up",
          }),
          { height: 20, left: 0, top: 0, width: 30 },
        ),
        [1, 1],
        [2, 2],
      );
      await userEvent.click(screen.getByRole("button", { name: "Copy" }));

      expect(drawn).toMatchObject([
        { crop: { height: 20, width: 30, x: 0, y: 0 }, picture: PREVIEW },
      ]);
    });

    it("goes back to picking, and forgets the marks once the pick changes", async () => {
      const { drawn } = dialog();
      await userEvent.click(screen.getByRole("button", { name: "Mark up" }));
      await userEvent.click(screen.getByRole("button", { name: "Box" }));
      drag(
        placed(surface(), { height: 50, left: 0, top: 0, width: 150 }),
        [10, 10],
        [20, 30],
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Back to picking" }),
      );
      await userEvent.click(
        screen.getByRole("radio", { name: "Kitty: ~/src" }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Mark up" }));
      await screen.findByRole("application", { name: "Screenshot to mark up" });
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(drawn).toStrictEqual([]);
    });
  });

  it("keeps the marks back to picking while the pick stays", async () => {
    const { answers, drawn } = dialog();
    await userEvent.click(screen.getByRole("button", { name: "Mark up" }));
    await userEvent.click(screen.getByRole("button", { name: "Box" }));
    drag(
      placed(surface(), { height: 50, left: 0, top: 0, width: 150 }),
      [10, 10],
      [20, 30],
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Back to picking" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Copy" }));

    expect(drawn).toMatchObject([
      { marks: [Marks.Box([20, 20], [40, 60], "#ef4444", 8)] },
    ]);
    expect(answers).toMatchObject([{ copy: true, png: "bWFya2Vk" }]);
  });

  it("answers once when canceled while the marked-up shot draws", async () => {
    let drawnAs: (png: string) => void = () => undefined;
    const { answers } = dialog(
      () =>
        new Promise((resolve) => {
          drawnAs = resolve;
        }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Mark up" }));
    await userEvent.click(screen.getByRole("button", { name: "Box" }));
    drag(
      placed(surface(), { height: 50, left: 0, top: 0, width: 150 }),
      [10, 10],
      [20, 30],
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    drawnAs("bWFya2Vk");
    await Promise.resolve();

    expect(answers).toMatchObject([{ kind: Answer.Canceled().kind }]);
  });

  describe("marking up on screen", () => {
    it("undoes only the marks being drawn", async () => {
      const { drawn } = dialog();
      await userEvent.click(screen.getByRole("button", { name: "Mark up" }));
      await userEvent.click(screen.getByRole("button", { name: "Box" }));
      drag(
        placed(surface(), { height: 50, left: 0, top: 0, width: 150 }),
        [10, 10],
        [20, 30],
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Back to picking" }),
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Select on screen" }),
      );
      await userEvent.keyboard("{Control>}z{/Control}");
      await userEvent.keyboard("{Escape}");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(drawn).toMatchObject([
        { marks: [Marks.Box([20, 20], [40, 60], "#ef4444", 8)] },
      ]);
    });

    it("draws on the area selected and saves it marked up", async () => {
      const { answers, drawn } = dialog();
      await userEvent.click(
        screen.getByRole("button", { name: "Select on screen" }),
      );
      drag(
        screen.getByRole("application", { name: "Drag to select an area" }),
        [10, 10],
        [60, 40],
      );
      await userEvent.click(screen.getByRole("button", { name: "Arrow" }));
      drag(
        placed(surface(), { height: 30, left: 10, top: 10, width: 50 }),
        [20, 20],
        [30, 30],
      );
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(drawn).toStrictEqual([
        {
          crop: { height: 60, width: 100, x: 20, y: 20 },
          marks: [Marks.Arrow([40, 40], [60, 60], "#ef4444", 8)],
          picture: DESK.frame,
        },
      ]);
      expect(answers).toMatchObject([{ copy: false, png: "bWFya2Vk" }]);
    });

    it("draws where the pointer is on an area that runs off the desk", async () => {
      const { drawn } = dialog();
      await userEvent.click(
        screen.getByRole("button", { name: "Select on screen" }),
      );
      drag(
        screen.getByRole("application", { name: "Drag to select an area" }),
        [100, 30],
        [200, 80],
      );
      await userEvent.click(screen.getByRole("button", { name: "Arrow" }));
      drag(
        placed(surface(), { height: 50, left: 100, top: 30, width: 100 }),
        [110, 40],
        [120, 45],
      );
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(drawn).toStrictEqual([
        {
          // Only what is on the desk is kept.
          crop: { height: 40, width: 100, x: 200, y: 60 },
          marks: [Marks.Arrow([220, 80], [240, 90], "#ef4444", 8)],
          picture: DESK.frame,
        },
      ]);
    });

    it("saves the area as it is when nothing is drawn", async () => {
      const { answers, drawn } = dialog();
      await userEvent.click(
        screen.getByRole("button", { name: "Select on screen" }),
      );
      drag(
        screen.getByRole("application", { name: "Drag to select an area" }),
        [10, 10],
        [60, 40],
      );
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(drawn).toStrictEqual([]);
      expect(answers).toMatchObject([
        { area: { height: 60, width: 100, x: 20, y: 20 }, copy: false },
      ]);
    });
  });
});
