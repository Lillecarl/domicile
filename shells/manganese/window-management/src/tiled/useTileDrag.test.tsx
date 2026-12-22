import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { FakeDomicileHost } from "@domicile-desktop/sdk/fake-host";
import { FakeDomicile } from "@domicile-desktop/sdk-react/fake-domicile";
import { act, fireEvent, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";

import { Direction } from "../direction";
import { Layout } from "../tree/node";
import { Aim } from "./aim";
import { useTileDrag } from "./useTileDrag";

const DRAGGED = { frame: { height: 400, width: 500, x: 0, y: 0 }, id: "a" };
const OTHER = { frame: { height: 400, width: 500, x: 500, y: 0 }, id: "b" };
/** A drop on the left half of {@link OTHER}. */
const LEFT_OF_OTHER = Aim.Window(OTHER.id, Direction.Left, {
  height: 400,
  width: 250,
  x: 500,
  y: 0,
});

/** A press with only the pointer-event fields the hook reads. */
const press = (x: number, y: number, button = 0) =>
  ({
    button,
    clientX: x,
    clientY: y,
    currentTarget: { setPointerCapture: () => undefined },
    pointerId: 1,
    // biome-ignore lint/suspicious/noExplicitAny: a stand-in for the fields read
  }) as any;

/** The secondary button, which resizes. */
const SECONDARY = 2;

const moveTo = (x: number, y: number): void => {
  fireEvent.pointerMove(document, { clientX: x, clientY: y, pointerId: 1 });
};
const release = (): void => {
  fireEvent.pointerUp(document, { pointerId: 1 });
};
const cancel = (): void => {
  fireEvent.pointerCancel(document, { pointerId: 1 });
};

/** The key grabs and releases `fake` was asked for, in order. */
const grabsOf = ({ calls }: FakeDomicileHost) =>
  calls.filter(
    ([method]) => method === "grabShortcut" || method === "ungrabShortcut",
  );

/** Hands a hook `fake`'s desktop. */
const on =
  (fake: FakeDomicileHost) =>
  ({ children }: { children: ReactNode }) => (
    <FakeDomicile fake={fake}>{children}</FakeDomicile>
  );

const dragging = (resizes = false) => {
  const fake = new FakeDomicileHost();
  const calls = {
    onAim: mock((_aim: Aim | undefined) => undefined),
    onDrop: mock(() => undefined),
    onDropOn: mock((_aim: Aim) => undefined),
    onGrab: mock((_resizing: boolean) => undefined),
    onPull: mock(() => undefined),
    onStretch: mock((_edge: Direction, _by: number) => undefined),
  };
  const { result } = renderHook(
    () =>
      useTileDrag({
        dragged: { node: { id: DRAGGED.id, up: 0 }, windows: [DRAGGED.id] },
        frame: DRAGGED.frame,
        resizes,
        targets: {
          floats: [],
          screens: [],
          tabs: [],
          windows: [DRAGGED, OTHER],
        },
        ...calls,
      }),
    { wrapper: on(fake) },
  );
  const grab = (x: number, y: number, button = 0) => {
    act(() => {
      result.current.onPointerDown(press(x, y, button));
    });
  };
  return { calls, fake, grab, result };
};

afterEach(() => {
  mock.restore();
});

describe("useTileDrag", () => {
  // Every title bar has the hook, so only a drag listens to the page.
  it("listens for the pointer only while a drag runs", () => {
    const added = spyOn(window, "addEventListener");
    const removed = spyOn(window, "removeEventListener");
    const moves = (spy: typeof added) =>
      spy.mock.calls.filter(([type]) => type === "pointermove").length;
    const { grab } = dragging();
    expect(moves(added)).toBe(0);

    grab(100, 100);
    expect(moves(added)).toBe(1);

    act(() => {
      release();
    });
    expect(moves(removed)).toBe(1);
  });

  describe("moving", () => {
    it("grabs the window as soon as it is pressed", () => {
      const { calls, grab } = dragging();
      grab(100, 100);
      expect(calls.onGrab.mock.calls).toEqual([[false]]);
    });

    it("aims at the window under the pointer, and drops it there", () => {
      const { calls, grab } = dragging();
      grab(100, 100);
      act(() => {
        moveTo(520, 200);
      });
      expect(calls.onAim).toHaveBeenLastCalledWith(LEFT_OF_OTHER);
      act(() => {
        release();
      });
      expect(calls.onDropOn).toHaveBeenCalledWith(LEFT_OF_OTHER);
      expect(calls.onDrop).toHaveBeenCalledTimes(1);
      expect(calls.onAim).toHaveBeenLastCalledWith(undefined);
    });

    it("says where it would land only when that changes", () => {
      // Only changes are reported, to avoid a redraw on every move.
      const { calls, grab } = dragging();
      grab(100, 100);
      act(() => {
        moveTo(750, 200);
        moveTo(760, 210);
        moveTo(200, 200);
        moveTo(210, 210);
      });
      expect(calls.onAim.mock.calls).toEqual([
        [Aim.Window(OTHER.id, undefined, OTHER.frame)],
        [undefined],
      ]);
    });

    it("drops it nowhere when let go of over nothing to drop it on", () => {
      const { calls, grab } = dragging();
      grab(100, 100);
      act(() => {
        moveTo(200, 200);
        release();
      });
      expect(calls.onDropOn).not.toHaveBeenCalled();
      expect(calls.onDrop).toHaveBeenCalledTimes(1);
    });

    // The shell shows a grabbing pointer from then on, so a click shows none.
    it("is pulled once the pointer moves past a click's jitter", () => {
      const { calls, grab, result } = dragging();
      grab(520, 200);
      act(() => {
        moveTo(523, 203);
      });
      expect(calls.onPull).not.toHaveBeenCalled();
      expect(result.current.drag).toEqual({ corner: undefined, pulled: false });

      act(() => {
        moveTo(750, 200);
        moveTo(760, 200);
      });
      expect(calls.onPull).toHaveBeenCalledTimes(1);
      expect(result.current.drag).toEqual({ corner: undefined, pulled: true });
    });

    it("drops nowhere when the pointer barely moves, as in a click", () => {
      // A tab's strip is inside the open tab's window, so a click's jitter
      // would otherwise drop the tab beside it.
      const { calls, grab } = dragging();
      grab(520, 200);
      act(() => {
        moveTo(523, 203);
        release();
      });
      // Only the drop's clearing of the aim.
      expect(calls.onAim.mock.calls).toEqual([[undefined]]);
      expect(calls.onDropOn).not.toHaveBeenCalled();
      expect(calls.onDrop).toHaveBeenCalledTimes(1);
    });

    it("keeps aiming once pulled away, even back where it was pressed", () => {
      const { calls, grab } = dragging();
      grab(520, 200);
      act(() => {
        moveTo(750, 200);
        moveTo(520, 200);
        release();
      });
      expect(calls.onDropOn).toHaveBeenCalledWith(LEFT_OF_OTHER);
    });

    // A canceled pointer, such as a touch taken over by a gesture, is not a
    // drop.
    it("drops nothing when the drag is canceled", () => {
      const { calls, grab } = dragging();
      grab(100, 100);
      act(() => {
        moveTo(520, 200);
        cancel();
      });
      expect(calls.onDropOn).not.toHaveBeenCalled();
      expect(calls.onDrop).toHaveBeenCalledTimes(1);
      expect(calls.onAim).toHaveBeenLastCalledWith(undefined);
    });

    // Meta is held for a drag from inside the window, and a chord matches its
    // modifiers exactly.
    it.each(["Escape", "Meta+Escape"])("drops nothing on %s", (chord) => {
      const { calls, fake, grab } = dragging();
      grab(100, 100);
      act(() => {
        moveTo(520, 200);
      });
      act(() => {
        fake.dispatch("shortcut", { chord });
      });
      act(() => {
        release();
      });
      expect(calls.onDropOn).not.toHaveBeenCalled();
      expect(calls.onDrop).toHaveBeenCalledTimes(1);
      expect(calls.onAim).toHaveBeenLastCalledWith(undefined);
    });

    it("goes on past any other chord", () => {
      const { calls, fake, grab } = dragging();
      grab(100, 100);
      act(() => {
        moveTo(520, 200);
      });
      act(() => {
        fake.dispatch("shortcut", { chord: "Meta+Return" });
      });
      act(() => {
        release();
      });
      expect(calls.onDropOn).toHaveBeenCalledWith(LEFT_OF_OTHER);
    });

    // Otherwise Escape is the focused window's. A window that holds the
    // desk's shortcuts, as a VM viewer does, must not keep it from the drag.
    it("takes Escape only while the window is pulled", () => {
      const { fake, grab } = dragging();
      grab(100, 100);
      expect(grabsOf(fake)).toEqual([]);
      act(() => {
        moveTo(520, 200);
      });
      expect(grabsOf(fake)).toEqual([
        ["grabShortcut", "Escape", true],
        ["grabShortcut", "Meta+Escape", true],
      ]);
      act(() => {
        release();
      });
      expect(grabsOf(fake).slice(2)).toEqual([
        ["ungrabShortcut", "Escape"],
        ["ungrabShortcut", "Meta+Escape"],
      ]);
    });

    it("drops only once when a release and a cancel both arrive", () => {
      const { calls, grab } = dragging();
      grab(100, 100);
      act(() => {
        moveTo(750, 200);
        release();
        cancel();
      });
      expect(calls.onDropOn).toHaveBeenCalledTimes(1);
      expect(calls.onDrop).toHaveBeenCalledTimes(1);
    });
  });

  describe("moving a tab along its strip", () => {
    const STRIP = { height: 30, width: 1000, x: 0, y: 0 };
    const tabAt = (id: string, at: number) => ({
      at,
      depth: 0,
      node: { id, up: 0 },
      rect: { height: 30, width: 200, x: 200 * at, y: 0 },
      strip: STRIP,
      tabbed: Layout.Tabbed as const,
      windows: [id],
    });
    const targetsOf = (tabs: readonly string[]) => ({
      floats: [],
      screens: [],
      tabs: tabs.map(tabAt),
      windows: [],
    });

    const draggingTab = () => {
      const onAim = mock((_aim: Aim | undefined) => undefined);
      const onDropOn = mock((_aim: Aim) => undefined);
      const fake = new FakeDomicileHost();
      const { rerender, result } = renderHook(
        ({ targets }) =>
          useTileDrag({
            dragged: { node: { id: "a", up: 0 }, windows: ["a"] },
            frame: DRAGGED.frame,
            onAim,
            onDrop: () => undefined,
            onDropOn,
            onGrab: () => undefined,
            onPull: () => undefined,
            onStretch: () => undefined,
            resizes: false,
            targets,
          }),
        {
          initialProps: { targets: targetsOf(["a", "b"]) },
          wrapper: on(fake),
        },
      );
      act(() => {
        result.current.onPointerDown(press(100, 10));
      });
      return { fake, onAim, onDropOn, rerender };
    };

    it("moves it at once, with no drop indicator", () => {
      const { onAim, onDropOn } = draggingTab();
      act(() => {
        moveTo(300, 10);
      });
      expect(onDropOn.mock.calls).toEqual([
        [Aim.Strip({ id: "b", up: 0 }, Direction.Right, tabAt("b", 1).rect)],
      ]);
      act(() => {
        release();
      });
      expect(onDropOn).toHaveBeenCalledTimes(1);
      expect(onAim.mock.calls).toEqual([[undefined]]);
    });

    it("puts it back where it was when the drag is canceled", () => {
      const { onDropOn, rerender } = draggingTab();
      act(() => {
        moveTo(300, 10);
      });
      rerender({ targets: targetsOf(["b", "a"]) });
      act(() => {
        cancel();
      });
      expect(onDropOn).toHaveBeenLastCalledWith(
        Aim.Strip({ id: "b", up: 0 }, Direction.Left, tabAt("b", 1).rect),
      );
    });

    it("puts it back where it was on Escape", () => {
      const { fake, onDropOn, rerender } = draggingTab();
      act(() => {
        moveTo(300, 10);
      });
      rerender({ targets: targetsOf(["b", "a"]) });
      act(() => {
        fake.dispatch("shortcut", { chord: "Escape" });
      });
      expect(onDropOn).toHaveBeenLastCalledWith(
        Aim.Strip({ id: "b", up: 0 }, Direction.Left, tabAt("b", 1).rect),
      );
    });

    it("moves nothing back when a canceled drag never moved it", () => {
      const { onDropOn } = draggingTab();
      act(() => {
        moveTo(100, 200);
        cancel();
      });
      expect(onDropOn).not.toHaveBeenCalled();
    });

    it("aims at the tabs where they are after the move", () => {
      const { onDropOn, rerender } = draggingTab();
      act(() => {
        moveTo(300, 10);
      });
      rerender({ targets: targetsOf(["b", "a"]) });
      act(() => {
        moveTo(100, 10);
      });
      expect(onDropOn).toHaveBeenLastCalledWith(
        Aim.Strip({ id: "b", up: 0 }, Direction.Left, tabAt("b", 0).rect),
      );
    });
  });

  describe("resizing", () => {
    it("drags the edges of the quarter it took hold of, move by move", () => {
      // Deltas are per move: the tree stores shares, so a delta from the press
      // would be applied to a tree already stretched.
      const { calls, grab } = dragging(true);
      grab(400, 300);
      act(() => {
        moveTo(430, 320);
      });
      act(() => {
        moveTo(440, 320);
      });
      expect(calls.onStretch.mock.calls).toEqual([
        [Direction.Right, 30],
        [Direction.Down, 20],
        [Direction.Right, 10],
      ]);
      expect(calls.onAim).not.toHaveBeenCalled();
    });

    it("grabs the window as a resize, so it does not fade like a move", () => {
      const { calls, grab } = dragging(true);
      grab(400, 300);
      expect(calls.onGrab.mock.calls).toEqual([[true]]);
    });

    it("says which corner it is resizing from, for the cursor over it", () => {
      const { grab, result } = dragging(true);
      grab(10, 390);
      expect(result.current.drag).toStrictEqual({
        corner: { horizontal: Direction.Left, vertical: Direction.Down },
        pulled: false,
      });
    });

    it("resizes when taken hold of with the secondary button", () => {
      const { calls, grab } = dragging();
      grab(100, 100, SECONDARY);
      act(() => {
        moveTo(90, 100);
      });
      expect(calls.onStretch).toHaveBeenCalledWith(Direction.Left, -10);
    });

    it("drops nothing on the window it ends over", () => {
      const { calls, grab } = dragging(true);
      grab(400, 300);
      act(() => {
        moveTo(750, 200);
        release();
      });
      expect(calls.onDropOn).not.toHaveBeenCalled();
      expect(calls.onDrop).toHaveBeenCalledTimes(1);
    });
  });

  it("ignores a move that follows no grab", () => {
    const { calls } = dragging();
    act(() => {
      moveTo(750, 200);
      release();
    });
    expect(calls.onAim).not.toHaveBeenCalled();
    expect(calls.onDrop).not.toHaveBeenCalled();
  });
});
