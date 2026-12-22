import { describe, expect, it, mock } from "bun:test";
import { FakeDomicile } from "@domicile-desktop/sdk-react/fake-domicile";
import { fireEvent, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { Direction } from "./direction";
import { grabCursorStyles } from "./grab-cursor-styles";
import { StripEnd } from "./StripEnd";
import { Aim } from "./tiled/aim";
import { Layout, LayoutNode } from "./tree/node";
import { GrabCursor } from "./useGrabCursor";

/** The empty end of a strip over "a" and "b", which a third of it shows. */
const END = { height: 30, width: 400, x: 200, y: 0 };
const GROUP_FRAME = { height: 400, width: 600, x: 0, y: 0 };

/** A tiled window beside the group, to drop it on. */
const OTHER = { frame: { height: 400, width: 600, x: 600, y: 0 }, id: "c" };

const MIDDLE_BUTTON = 1;

/** The group floating, at (100, 100). */
const FLOAT = {
  bare: false,
  depth: 1,
  height: 400,
  root: LayoutNode.Container(Layout.Tabbed, [
    LayoutNode.Window("a"),
    LayoutNode.Window("b"),
  ]),
  scratchpad: false,
  width: 600,
  x: 100,
  y: 100,
};

const nothing = () => undefined;

const endProps = {
  float: undefined,
  fullscreen: false,
  group: {
    moves: { id: "a", up: 1 },
    node: { id: "a", up: 1 },
    wells: 0,
    windows: ["a", "b"],
  },
  onAim: nothing,
  onDrop: nothing,
  onDropOn: nothing,
  onGrab: nothing,
  onMove: nothing,
  onPull: nothing,
  rect: END,
  targets: {
    floats: [],
    screens: [],
    tabs: [],
    windows: [{ frame: GROUP_FRAME, id: "a" }, OTHER],
  },
} as const;

const endOf = (container: HTMLElement): Element => {
  const element = container.firstElementChild;
  if (element === null) {
    throw new Error("test: the strip end rendered no element");
  } else {
    return element;
  }
};

/** Presses the end, moves to `x`, `y` and lets go. */
const dragTo = (container: HTMLElement, x: number, y: number): void => {
  fireEvent.pointerDown(endOf(container), {
    button: 0,
    clientX: 300,
    clientY: 10,
    pointerId: 1,
  });
  fireEvent.pointerMove(document, { clientX: x, clientY: y, pointerId: 1 });
  fireEvent.pointerUp(document, { pointerId: 1 });
};

/** Draws it on a desktop, which its drag takes Escape from. */
const renderOnDesk = (element: ReactElement) =>
  render(element, { wrapper: FakeDomicile });

describe("StripEnd", () => {
  describe("a tiled group", () => {
    it("is dropped where it is aimed", () => {
      const onDropOn = mock((_aim: Aim) => undefined);
      const { container } = renderOnDesk(
        <StripEnd {...endProps} onDropOn={onDropOn} />,
      );
      dragTo(container, 900, 200);
      expect(onDropOn).toHaveBeenCalledWith(
        Aim.Window(OTHER.id, undefined, OTHER.frame),
      );
    });

    it("shows a grabbing pointer once the group moves, not on a press", () => {
      const { container } = renderOnDesk(<StripEnd {...endProps} />);
      const grabbing = () =>
        endOf(container).className.includes(
          grabCursorStyles[GrabCursor.Grabbing],
        );
      fireEvent.pointerDown(endOf(container), {
        button: 0,
        clientX: 300,
        clientY: 10,
        pointerId: 1,
      });
      expect(grabbing()).toBe(false);

      fireEvent.pointerMove(document, {
        clientX: 700,
        clientY: 200,
        pointerId: 1,
      });
      expect(grabbing()).toBe(true);
    });

    it("is not dropped on a window inside it", () => {
      const onDropOn = mock((_aim: Aim) => undefined);
      const { container } = renderOnDesk(
        <StripEnd {...endProps} onDropOn={onDropOn} />,
      );
      dragTo(container, 300, 200);
      expect(onDropOn).not.toHaveBeenCalled();
    });

    it("is not picked up by the middle button", () => {
      const onGrab = mock(nothing);
      const { container } = renderOnDesk(
        <StripEnd {...endProps} onGrab={onGrab} />,
      );
      fireEvent.pointerDown(endOf(container), {
        button: MIDDLE_BUTTON,
        pointerId: 1,
      });
      expect(onGrab).not.toHaveBeenCalled();
    });
  });

  it("does not pick up a fullscreen group", () => {
    const onGrab = mock(nothing);
    const { container } = renderOnDesk(
      <StripEnd {...endProps} fullscreen onGrab={onGrab} />,
    );
    fireEvent.pointerDown(endOf(container), { button: 0, pointerId: 1 });
    expect(onGrab).not.toHaveBeenCalled();
  });

  describe("a floating strip", () => {
    /** A tab in a tiled strip, right of the float. */
    const TILED_TAB = {
      at: 0,
      depth: 0,
      node: { id: "t", up: 0 },
      rect: { height: 30, width: 200, x: 700, y: 0 },
      strip: { height: 30, width: 600, x: 700, y: 0 },
      tabbed: Layout.Tabbed as const,
      windows: ["t"],
    };

    /** Drags the end of a float of `windows` onto the start of `TILED_TAB`. */
    const droppedOnTab = (windows: readonly string[]) => {
      const onDropOn = mock((_aim: Aim) => undefined);
      const lone = windows.length === 1;
      const { container } = renderOnDesk(
        <StripEnd
          {...endProps}
          float={{
            ...FLOAT,
            root: LayoutNode.Container(
              Layout.Tabbed,
              windows.map((id) => LayoutNode.Window(id)),
            ),
          }}
          group={{
            moves: { id: "a", up: lone ? 0 : 1 },
            node: { id: "a", up: 1 },
            wells: 0,
            windows,
          }}
          onDropOn={onDropOn}
          targets={{ ...endProps.targets, tabs: [TILED_TAB] }}
        />,
      );
      dragTo(container, 720, 10);
      return onDropOn;
    };

    it("puts its lone tab beside a tab it is let go over, as the tab's bar does", () => {
      expect(droppedOnTab(["a"])).toHaveBeenCalledWith(
        Aim.Tab(
          TILED_TAB.node,
          Direction.Left,
          { ...TILED_TAB.rect, width: 4, x: 698 },
          0,
        ),
      );
    });

    it("keeps a group of several whole", () => {
      expect(droppedOnTab(["a", "b"])).not.toHaveBeenCalled();
    });
  });

  it("moves a floating group's whole box", async () => {
    const moved = await new Promise<readonly number[]>((resolve) => {
      const { container } = renderOnDesk(
        <StripEnd
          {...endProps}
          float={FLOAT}
          onMove={(x, y) => {
            resolve([x, y]);
          }}
        />,
      );
      dragTo(container, 350, 60);
    });
    expect(moved).toEqual([150, 150]);
  });
});
