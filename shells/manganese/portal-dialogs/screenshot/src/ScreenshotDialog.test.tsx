import { describe, expect, it } from "bun:test";
import { Ok } from "@cprussin/option-result";
import type { BrowserWindow } from "@domicile-desktop/sdk/desktop/browser";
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
/** A desk the size of the test page. */
const PAGE_DESK: FrozenDesk = {
  ...DESK,
  desk: { position: [0, 0], size: [1024, 768] },
  height: 1536,
  width: 2048,
};

type Drawn = { crop: ShotRect; marks: readonly Mark[]; picture: string };

/**
 * The dialog over `desk`, the answers it gives and the marked-up shots it
 * draws, each drawn as `draw` answers. It offers the browser windows `open`
 * titles, which `show` changes.
 */
const dialog = (
  draw: () => Promise<string> = () => Promise.resolve("bWFya2Vk"),
  open: readonly string[] = [],
  desk: FrozenDesk = DESK,
) => {
  const answers: PortalAnswer[] = [];
  const drawn: Drawn[] = [];
  const offering = (titles: readonly string[]) => (
    <ScreenshotDialog
      answer={(answer) => {
        answers.push(answer);
      }}
      apps={() => ({ icon: undefined, name: "Kitty" })}
      asker={undefined}
      body={desk}
      browserWindows={titles.map(browserWindow)}
      drawMarkedUp={(picture, crop, marks) => {
        drawn.push({ crop, marks, picture });
        return draw();
      }}
      pageIcon={() => undefined}
      presence={{ onOpenChangeComplete: () => undefined, open: true }}
      previewWindow={() => Promise.resolve(Ok(PREVIEW))}
      screen={undefined}
      shownWindows={() => []}
    />
  );
  const { rerender } = render(offering(open));
  return {
    answers,
    drawn,
    show: (titles: readonly string[]) => {
      rerender(offering(titles));
    },
  };
};

/** Browser window `title`, whose id is its title. */
const browserWindow = (title: string): BrowserWindow => ({
  agent: undefined,
  appId: "",
  extensionWindow: undefined,
  height: 0,
  id: title,
  ignoresPointer: false,
  isApp: false,
  isCaptured: false,
  isDiscarded: false,
  isHidden: false,
  isPrivate: false,
  isShared: false,
  menu: undefined,
  menuBarAutoHide: false,
  menuBarVisible: true,
  messageBox: undefined,
  opener: undefined,
  parent: undefined,
  partition: "",
  pid: undefined,
  popupMenu: undefined,
  popupWindow: undefined,
  profile: "default",
  shape: undefined,
  title,
  toplevelId: undefined,
  urgent: false,
  url: "https://example.com",
  wantsFullscreen: false,
  wantsMaximized: false,
  wantsMinimized: false,
  width: 0,
  x: 0,
  y: 0,
});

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

    it("copies on the C key of a layout that types no Latin letters", () => {
      const { answers } = dialog();
      fireEvent.keyDown(document.activeElement ?? document.body, {
        code: "KeyC",
        ctrlKey: true,
        key: "с",
      });

      expect(answers).toMatchObject([{ copy: true }]);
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

    it("draws where the pointer is on an area dragged past the desk's end", async () => {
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
        placed(surface(), { height: 20, left: 100, top: 30, width: 50 }),
        [110, 40],
        [120, 45],
      );
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(drawn).toStrictEqual([
        {
          // The area stops at the desk's end.
          crop: { height: 40, width: 100, x: 200, y: 60 },
          marks: [Marks.Arrow([220, 80], [240, 90], "#ef4444", 8)],
          picture: DESK.frame,
        },
      ]);
    });

    it("leaves the area where it is when dragging in the text typed", async () => {
      dialog();
      await userEvent.click(
        screen.getByRole("button", { name: "Select on screen" }),
      );
      drag(
        screen.getByRole("application", { name: "Drag to select an area" }),
        [10, 10],
        [60, 40],
      );
      const area = screen.getByRole("group", { name: "Selected area" });
      await userEvent.click(screen.getByRole("button", { name: "Text" }));
      fireEvent.pointerDown(
        placed(surface(), { height: 30, left: 10, top: 10, width: 50 }),
        { button: 0, clientX: 20, clientY: 20 },
      );
      drag(screen.getByRole("textbox", { name: "Text" }), [25, 22], [45, 32]);

      expect(area).toHaveStyle({ left: "10px", top: "10px" });
    });

    describe("from the keyboard", () => {
      /** The picker of an area, with the keyboard, and the area it selects. */
      const selecting = async (desk = PAGE_DESK) => {
        const { answers } = dialog(undefined, undefined, desk);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        return {
          answers,
          picker: screen.getByRole("application", {
            name: "Drag to select an area",
          }),
          selected: () => screen.getByRole("group", { name: "Selected area" }),
        };
      };

      it("selects an area, moves it, sizes it and saves it", async () => {
        const { answers, selected } = await selecting();
        await userEvent.keyboard("{ArrowRight}");
        // The middle of a page of 1024 by 768.
        expect(selected()).toHaveStyle({
          height: "384px",
          left: "256px",
          top: "192px",
          width: "512px",
        });
        await userEvent.keyboard("{ArrowRight}{Shift>}{ArrowUp}{/Shift}");
        await userEvent.keyboard(
          "{Control>}{ArrowLeft}{Shift>}{ArrowDown}{/Shift}{/Control}",
        );
        expect(selected()).toHaveStyle({
          height: "394px",
          left: "257px",
          top: "182px",
          width: "511px",
        });
        expect(screen.getByRole("status")).toHaveTextContent(
          "511 by 394 selected, 257 from the left, 182 from the top",
        );
        await userEvent.keyboard(
          "{Shift>}{ArrowLeft>30}{ArrowUp>30}{/Shift}{Enter}",
        );
        expect(answers).toMatchObject([{ area: { x: 0, y: 0 }, copy: false }]);
      });

      it("takes nothing while Enter is still held from the button", async () => {
        const { picker } = await selecting();
        fireEvent.keyDown(picker, { key: "Enter", repeat: true });
        expect(
          screen.queryByRole("group", { name: "Selected area" }),
        ).toBeNull();
      });

      it("keeps the area on the desk", async () => {
        const { selected } = await selecting();
        await userEvent.keyboard("{Enter}{Shift>}{ArrowLeft>40}{/Shift}");
        expect(selected()).toHaveStyle({ left: "0px", width: "512px" });
        await userEvent.keyboard(
          "{Control>}{Shift>}{ArrowRight>90}{ArrowUp>90}{/Shift}{/Control}",
        );
        expect(selected()).toHaveStyle({ height: "1px", width: "1024px" });
      });

      it("selects on the desk as it froze when a screen joined since", async () => {
        const { answers, selected } = await selecting({
          ...PAGE_DESK,
          desk: { position: [1024, 0], size: [200, 100] },
        });
        await userEvent.keyboard("{Enter}");
        expect(selected()).toHaveStyle({ left: "1074px", width: "100px" });
        await userEvent.keyboard("{Enter}");
        expect(answers).toHaveLength(1);
      });

      it("takes nothing while an area is being drawn", async () => {
        const { answers, picker } = await selecting();
        fireEvent.pointerDown(picker, { clientX: 10, clientY: 10 });
        await userEvent.keyboard("{Enter}{Control>}c{/Control}");
        expect(answers).toStrictEqual([]);
      });

      it("keeps Tab in the picker", async () => {
        const { picker } = await selecting();
        await userEvent.tab();
        expect(picker).toHaveFocus();
        await userEvent.keyboard("{Enter}");
        await userEvent.tab({ shift: true });
        expect(screen.getByRole("button", { name: "Save" })).toHaveFocus();
        await userEvent.tab();
        expect(picker).toHaveFocus();
        await userEvent.tab();
        expect(picker).toContainElement(document.activeElement as HTMLElement);
        expect(picker).not.toHaveFocus();
        await userEvent.tab({ shift: true });
        expect(picker).toHaveFocus();
      });
    });

    it("keeps an area dragged past the frozen desk on it", async () => {
      const { answers } = dialog();
      await userEvent.click(
        screen.getByRole("button", { name: "Select on screen" }),
      );
      const picker = screen.getByRole("application", {
        name: "Drag to select an area",
      });
      // Drawn on a screen that joined since the desk froze.
      drag(picker, [300, 10], [400, 40]);
      expect(screen.queryByRole("group", { name: "Selected area" })).toBeNull();

      drag(picker, [10, 10], [60, 40]);
      drag(
        screen.getByRole("group", { name: "Selected area" }),
        [20, 20],
        [400, 400],
      );
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(answers).toMatchObject([
        { area: { height: 60, width: 100, x: 200, y: 40 }, copy: false },
      ]);
    });

    it("shows the frozen desk at its size when a monitor goes", async () => {
      dialog();
      await userEvent.click(
        screen.getByRole("button", { name: "Select on screen" }),
      );
      // The page narrows, and the shell's reset holds pictures to its width.
      expect(screen.getByRole("img", { name: "The desk" })).toHaveStyle({
        maxWidth: "none",
      });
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

  describe("when a browser window closes", () => {
    it("still saves the window picked when one before it closes", async () => {
      const { answers, show } = dialog(undefined, ["Mail", "Docs", "Bank"]);
      await userEvent.click(
        screen.getByRole("radio", { name: "Browser: Docs" }),
      );
      show(["Docs", "Bank"]);

      expect(
        screen.getByRole("radio", { name: "Browser: Docs" }),
      ).toBeChecked();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(answers).toStrictEqual([
        Answer.ScreenshotBrowserWindow("Docs", false),
      ]);
    });

    it("saves and copies nothing once the window picked closes", async () => {
      const { answers, show } = dialog(undefined, ["Docs", "Bank"]);
      await userEvent.click(
        screen.getByRole("radio", { name: "Browser: Docs" }),
      );
      fireEvent.load(await screen.findByRole("img", { name: "Browser: Docs" }));
      const stage = screen.getByRole("figure");
      drag(
        placed(
          screen.getByRole("group", {
            name: "Drag to pick a part of the window",
          }),
          { height: 20, left: 0, top: 0, width: 30 },
        ),
        [1, 1],
        [2, 2],
      );
      expect(stage).toHaveTextContent("A part of the window");
      show(["Bank"]);

      expect(stage).toHaveTextContent("Drag over the desk to pick an area.");
      expect(
        screen.queryByRole("radio", { checked: true }),
      ).not.toBeInTheDocument();
      for (const name of ["Mark up", "Copy", "Save"]) {
        expect(screen.getByRole("button", { name })).toBeDisabled();
      }
      await userEvent.keyboard("{Control>}c{/Control}");
      expect(answers).toStrictEqual([]);
    });

    it("goes back to picking once the window being marked up closes", async () => {
      const { answers, show } = dialog(undefined, ["Docs", "Bank"]);
      await userEvent.click(
        screen.getByRole("radio", { name: "Browser: Docs" }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Mark up" }));
      show(["Bank"]);
      await userEvent.click(
        screen.getByRole("radio", { name: "Browser: Bank" }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(answers).toStrictEqual([
        Answer.ScreenshotBrowserWindow("Bank", false),
      ]);
    });
  });
});
