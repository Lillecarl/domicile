import { describe, expect, it } from "bun:test";

import { Axis, Direction } from "./direction";
import { FLOAT_STEP } from "./floating/float";
import { Layout, LayoutNode as Node, NodeKind, windowsIn } from "./tree/node";
import {
  focusedNodeOf,
  focusedWindowIn,
  windowsOf,
  withFocusOn,
} from "./tree/tiling";
import type { Workspace } from "./workspace";
import {
  childFocused,
  closed,
  containerLaidOut,
  containerSplit,
  emptyWorkspace,
  enteredBy,
  floatToggled,
  focusedOn,
  focusLeaves,
  focusStepped,
  fullscreenKept,
  fullscreenOn,
  fullscreenToggled,
  holds,
  modeToggled,
  nodeDropped,
  nodeLifted,
  opened,
  openedCentered,
  pageFullscreened,
  parentFocused,
  reached,
  sentOff,
  windowGrown,
  windowMoved,
  windowsOn,
} from "./workspace";

/** The screen a float is sized to fit. */
const SCREEN = { height: 1080, width: 1920, x: 0, y: 0 };

/** A workspace with these windows tiled on it, the last one focused. */
const tiling = (...ids: readonly string[]) =>
  ids.reduce((workspace, id) => opened(workspace, id), emptyWorkspace("1"));

/** One tiled window, "a", focused under two floats, "c" in front of "b". */
const underFloats = () =>
  ["b", "c"].reduce(
    (workspace, id) =>
      reached(floatToggled(opened(workspace, id), SCREEN), "a"),
    tiling("a"),
  );

describe("opened", () => {
  it("tiles the window and gives it the keyboard", () => {
    const workspace = tiling("a", "b");

    expect(windowsOn(workspace)).toEqual(["a", "b"]);
    expect(focusedOn(workspace)).toBe("b");
  });

  it("opens as a tab in a floated window's container", () => {
    const workspace = opened(floatToggled(tiling("a"), SCREEN), "b");

    expect(windowsOf(workspace.tiling)).toEqual([]);
    expect(workspace.floats.map(({ root }) => root)).toEqual([
      Node.Container(
        Layout.Tabbed,
        [Node.Window("a", 1), Node.Window("b", 2)],
        1,
      ),
    ]);
    expect(focusedOn(workspace)).toBe("b");
  });

  it("opens into the floating group the keyboard is in", () => {
    const workspace = opened(
      floatToggled(parentFocused(grouped()), SCREEN),
      "d",
    );

    expect(windowsOf(workspace.tiling)).toEqual(["a"]);
    expect(workspace.floats.map(({ root }) => windowsIn(root))).toEqual([
      ["b", "c", "d"],
    ]);
    expect(focusedOn(workspace)).toBe("d");
  });
});

describe("closed", () => {
  it("takes a tiled window out and leaves the focus on a survivor", () => {
    const workspace = closed(tiling("a", "b"), "b");

    expect(windowsOn(workspace)).toEqual(["a"]);
    expect(focusedOn(workspace)).toBe("a");
  });

  it("takes a floating window out and falls back to the tiling", () => {
    const workspace = closed(floatToggled(tiling("a", "b"), SCREEN), "b");

    expect(windowsOn(workspace)).toEqual(["a"]);
    expect(focusedOn(workspace)).toBe("a");
  });

  it("focuses the front float when the last tiled window goes", () => {
    expect(focusedOn(closed(underFloats(), "a"))).toBe("c");
  });

  it("gives up fullscreen with the window that was in it", () => {
    const full = fullscreenToggled(tiling("a", "b"), false);

    expect(closed(full, "b").fullscreen).toBeUndefined();
  });

  describe("in a fullscreen group", () => {
    const full = () => fullscreenToggled(parentFocused(grouped()), false);

    it("keeps the rest of the group fullscreen", () => {
      expect(closed(full(), "c").fullscreen).toEqual({
        global: false,
        id: "b",
        up: 1,
      });
    });

    it("keeps the group fullscreen when a window outside it closes", () => {
      expect(closed(full(), "a").fullscreen).toEqual(full().fullscreen);
    });

    it("gives up fullscreen with the group's last window", () => {
      expect(closed(closed(full(), "c"), "b").fullscreen).toBeUndefined();
    });
  });
});

describe("sentOff", () => {
  it("focuses the front float when the last tiled window goes", () => {
    const left = sentOff(underFloats());

    expect(left === undefined ? undefined : focusedOn(left.rest)).toBe("c");
  });
});

describe("nodeLifted", () => {
  it("focuses the front float when the last tiled window goes", () => {
    const { rest } = nodeLifted(underFloats(), { id: "a", up: 0 });

    expect(focusedOn(rest)).toBe("c");
  });
});

describe("floatToggled", () => {
  it("takes the window being worked in out of the tiling", () => {
    const workspace = floatToggled(tiling("a", "b"), SCREEN);

    expect(windowsOf(workspace.tiling)).toEqual(["a"]);
    expect(workspace.floats.flatMap(({ root }) => windowsIn(root))).toEqual([
      "b",
    ]);
    expect(focusedOn(workspace)).toBe("b");
  });

  it("floats a lone window in a tabbed container", () => {
    const workspace = floatToggled(tiling("a", "b"), SCREEN);

    expect(workspace.floats.map(({ root }) => root)).toEqual([
      Node.Container(Layout.Tabbed, [Node.Window("b", 2)]),
    ]);
  });

  it("puts it back where the tiling focus is, without its tabbed container", () => {
    const workspace = floatToggled(
      floatToggled(tiling("a", "b"), SCREEN),
      SCREEN,
    );

    expect(workspace.floats).toEqual([]);
    expect(workspace.tiling.root).toMatchObject({
      children: [{ id: "a" }, { id: "b" }],
    });
    expect(focusedOn(workspace)).toBe("b");
  });

  it("floats the whole container `focus parent` selected", () => {
    // `mod+a` then `mod+Shift+Tab`, as in sway: the group floats as one,
    // keeping its internal layout.
    const workspace = floatToggled(parentFocused(grouped()), SCREEN);

    expect(windowsOf(workspace.tiling)).toEqual(["a"]);
    expect(workspace.floats.map(({ root }) => root)).toEqual([
      focusedNodeOf(parentFocused(grouped()).tiling),
    ]);
    expect(focusedOn(workspace)).toBe("c");
  });

  it("puts the whole group back, still a group", () => {
    const workspace = floatToggled(
      floatToggled(parentFocused(grouped()), SCREEN),
      SCREEN,
    );

    expect(workspace.floats).toEqual([]);
    expect(windowsOf(workspace.tiling)).toEqual(["a", "b", "c"]);
    expect(focusedOn(workspace)).toBe("c");
    expect(focusedNodeOf(parentFocused(workspace).tiling)).toMatchObject({
      kind: NodeKind.Container,
      layout: Layout.SplitV,
    });
  });
});

/** What the commands are pointed at in the one float on `workspace`. */
const selectedIn = (workspace: Workspace) => {
  const [float] = workspace.floats;
  if (float === undefined) {
    throw new Error("test: nothing is floating");
  } else {
    return focusedNodeOf(float);
  }
};

/** `a` tiled beside `b` and `c`, which share a vertical split; `c` focused. */
const grouped = (): Workspace => ({
  ...emptyWorkspace("1"),
  tiling: withFocusOn(
    {
      depth: 0,
      root: Node.Container(Layout.Tabbed, [
        Node.Window("a"),
        Node.Container(Layout.SplitV, [Node.Window("b"), Node.Window("c")]),
      ]),
    },
    "c",
  ),
});

describe("a floating group", () => {
  const floated = () => floatToggled(parentFocused(grouped()), SCREEN);

  it("keeps floating what is left when one of its windows closes", () => {
    const workspace = closed(floated(), "c");

    expect(workspace.floats.map(({ root }) => windowsIn(root))).toEqual([
      ["b"],
    ]);
    expect(focusedOn(workspace)).toBe("b");
  });

  it("moves the focus through the group", () => {
    expect(focusedOn(focusStepped(floated(), Direction.Up))).toBe("b");
  });

  it("selects the group with `focus parent`, and comes back down", () => {
    const selected = parentFocused(floated());

    expect(selectedIn(selected)).toMatchObject({ kind: NodeKind.Container });
    expect(selectedIn(childFocused(selected))).toMatchObject({
      id: "c",
      kind: NodeKind.Window,
    });
  });

  it("lays out the container the focus is in", () => {
    const workspace = containerLaidOut(floated(), Layout.Tabbed);

    expect(workspace.floats[0]?.root).toMatchObject({ layout: Layout.Tabbed });
  });

  it("moves a window through the group rather than the box", () => {
    const before = floated();
    const workspace = windowMoved(before, Direction.Up);

    expect(workspace.floats.flatMap(({ root }) => windowsIn(root))).toEqual([
      "c",
      "b",
    ]);
    expect(workspace.floats[0]?.x).toBe(before.floats[0]?.x);
  });

  it("moves the whole box once the group is selected", () => {
    const selected = parentFocused(floated());

    expect(windowMoved(selected, Direction.Right).floats[0]?.x).toBe(
      (selected.floats[0]?.x ?? 0) + FLOAT_STEP,
    );
  });

  it("keeps the group selected while the pointer rests in it", () => {
    // Focus follows the cursor, so the focused window is reported again
    // constantly; that must not undo `focus parent`.
    const selected = parentFocused(floated());

    expect(selectedIn(reached(selected, "c"))).toMatchObject({
      kind: NodeKind.Container,
    });
  });

  it("gives the keyboard to the window in it that is reached", () => {
    const workspace = reached(floated(), "b");

    expect(focusedOn(workspace)).toBe("b");
    expect(workspace.floats.map(({ root }) => focusedWindowIn(root))).toEqual([
      "b",
    ]);
  });
});

describe("modeToggled", () => {
  it("swaps the keyboard between the floating and tiled windows", () => {
    const workspace = floatToggled(tiling("a", "b"), SCREEN);

    expect(focusedOn(modeToggled(workspace))).toBe("a");
    expect(focusedOn(modeToggled(modeToggled(workspace)))).toBe("b");
  });

  it("has nowhere to swap to with nothing floating", () => {
    const workspace = tiling("a");

    expect(modeToggled(workspace)).toBe(workspace);
  });
});

/** Two floats over a tiled window: `b` behind, `c` in front and focused. */
const cascaded = () =>
  floatToggled(
    reached(floatToggled(tiling("a", "b", "c"), SCREEN), "b"),
    SCREEN,
  );

describe("reached", () => {
  it("changes nothing when the window being worked in is reached again", () => {
    // `AppWindow` relies on this for presses in the focused window, which is
    // most presses. Refocusing would also undo `focus parent`.
    const selected = parentFocused(tiling("a", "b"));

    expect(reached(selected, "b")).toBe(selected);
  });

  it("brings a floating window to the front", () => {
    const workspace = reached(cascaded(), "c");

    expect(workspace.floats.flatMap(({ root }) => windowsIn(root))).toEqual([
      "b",
      "c",
    ]);
    expect(focusedOn(workspace)).toBe("c");
  });

  it("makes a tiled window the one being worked in", () => {
    expect(focusedOn(reached(cascaded(), "a"))).toBe("a");
  });
});

describe("focusLeaves", () => {
  it("is off the edge of the tiling", () => {
    expect(focusLeaves(tiling("a", "b"), Direction.Right)).toBe(true);
    expect(focusLeaves(tiling("a", "b"), Direction.Left)).toBe(false);
  });

  it("is every way out of a window filling the screen", () => {
    // Matches sway: the tiling behind it is hidden.
    const full = fullscreenToggled(tiling("a", "b"), false);

    expect(focusLeaves(full, Direction.Left)).toBe(true);
  });

  it("is no way out of a window filling every screen", () => {
    // Matches sway: there is no other screen to move to.
    const global = fullscreenToggled(tiling("a", "b"), true);

    expect(focusLeaves(global, Direction.Right)).toBe(false);
  });

  it("is never from a floating window", () => {
    // Matches sway: `focus <direction>` stays among the workspace's floats.
    expect(
      focusLeaves(floatToggled(tiling("a"), SCREEN), Direction.Right),
    ).toBe(false);
  });
});

describe("enteredBy", () => {
  it("puts the keyboard on the near edge of the tiling", () => {
    const split = containerLaidOut(tiling("a", "b"), Layout.SplitH);

    expect(focusedOn(enteredBy(split, Direction.Right))).toBe("a");
  });

  it("puts the commands back on a window", () => {
    // Matches sway: returning focus lands on a window, not an earlier
    // `focus parent` selection.
    const selected = parentFocused(
      containerLaidOut(tiling("a", "b"), Layout.SplitH),
    );

    const entered = enteredBy(selected, Direction.Left);

    expect(focusedOn(entered)).toBe("b");
    expect(focusedNodeOf(entered.tiling).kind).toBe(NodeKind.Window);
  });

  it("leaves it on a window filling the screen", () => {
    const full = fullscreenToggled(tiling("a", "b"), false);

    expect(enteredBy(full, Direction.Right)).toBe(full);
  });

  it("leaves an empty workspace as it is", () => {
    const empty = emptyWorkspace("1");

    expect(enteredBy(empty, Direction.Right)).toBe(empty);
  });
});

describe("the keyed commands", () => {
  it("moves the focus through the tiling", () => {
    expect(focusedOn(focusStepped(tiling("a", "b"), Direction.Left))).toBe("a");
  });

  it("keeps the focus in a dialog over a fullscreen window", () => {
    const dialog = openedCentered(
      fullscreenToggled(tiling("a", "b"), false),
      "dialog",
      SCREEN,
      200,
      100,
      false,
    );

    expect(focusedOn(focusStepped(dialog, Direction.Left))).toBe("dialog");
  });

  it("moves a tiled window through the tree", () => {
    const workspace = windowMoved(tiling("a", "b"), Direction.Left);

    expect(windowsOf(workspace.tiling)).toEqual(["b", "a"]);
  });

  it("shifts a floating window by a step instead of retiling it", () => {
    const floated = floatToggled(tiling("a", "b"), SCREEN);

    expect(windowMoved(floated, Direction.Right).floats[0]?.x).toBe(
      (floated.floats[0]?.x ?? 0) + FLOAT_STEP,
    );
  });

  it("resizes whichever window is being worked in", () => {
    const floated = floatToggled(tiling("a", "b"), SCREEN);

    expect(windowGrown(floated, Direction.Right).floats[0]?.width).toBe(
      (floated.floats[0]?.width ?? 0) + FLOAT_STEP,
    );
    expect(
      windowGrown(
        containerLaidOut(tiling("a", "b"), Layout.SplitH),
        Direction.Right,
      ).tiling.root,
    ).toMatchObject({ fractions: [0.48, 0.52] });
  });

  it("rearranges the container the focus is in", () => {
    expect(
      containerLaidOut(tiling("a", "b"), Layout.Tabbed).tiling.root,
    ).toMatchObject({ layout: Layout.Tabbed });
  });

  it("leaves the tiling alone while a float has the keyboard", () => {
    // `focus parent` acts on the focused layer, and a float has no parent
    // container.
    const floating = floatToggled(tiling("a", "b", "c"), SCREEN);

    expect(parentFocused(floating).tiling).toBe(floating.tiling);
  });

  it("takes the commands out of the tiling with the keyboard", () => {
    // Matches sway's `mode_toggle`: returning to the tiling lands on a
    // window, not on the container selected before leaving.
    const floated = floatToggled(tiling("a", "b", "c"), SCREEN);
    const selected = parentFocused(modeToggled(floated));

    const away = modeToggled(selected);

    expect(focusedNodeOf(away.tiling)).toMatchObject({ kind: NodeKind.Window });
  });

  it("takes them out of it when the pointer crosses a float, too", () => {
    // Focus follows the cursor, so this is the usual way to leave the tiling.
    const floated = floatToggled(tiling("a", "b", "c"), SCREEN);
    const selected = parentFocused(modeToggled(floated));

    const crossed = reached(selected, "c");

    expect(focusedNodeOf(crossed.tiling)).toMatchObject({
      kind: NodeKind.Window,
    });
  });

  it("splits the focused window out of its group", () => {
    expect(
      containerSplit(tiling("a", "b"), Axis.Vertical).tiling.root,
    ).toMatchObject({ layout: Layout.SplitV });
  });
});

describe("fullscreenToggled", () => {
  it("fills the screen with the window being worked in, and stops", () => {
    const full = fullscreenToggled(tiling("a", "b"), false);

    expect(full.fullscreen).toEqual({ global: false, id: "b", up: 0 });
    expect(fullscreenToggled(full, false).fullscreen).toBeUndefined();
  });

  it("fills the screen with a `focus parent` selection, and stops", () => {
    const full = fullscreenToggled(parentFocused(grouped()), false);

    expect(full.fullscreen).toEqual({ global: false, id: "c", up: 1 });
    expect(fullscreenToggled(full, false).fullscreen).toBeUndefined();
  });

  it("stops for the group after focus moved inside it", () => {
    const full = fullscreenToggled(parentFocused(grouped()), false);

    expect(
      fullscreenToggled(parentFocused(reached(full, "b")), false).fullscreen,
    ).toBeUndefined();
  });

  it("fills every screen when asked globally", () => {
    expect(fullscreenToggled(tiling("a"), true).fullscreen).toEqual({
      global: true,
      id: "a",
      up: 0,
    });
  });

  it("moves fullscreen to whichever window asks for it", () => {
    const full = fullscreenToggled(tiling("a", "b"), false);

    expect(fullscreenToggled(reached(full, "a"), false).fullscreen).toEqual({
      global: false,
      id: "a",
      up: 0,
    });
  });
});

describe("pageFullscreened", () => {
  it("fills the screen with the window while its page is fullscreen", () => {
    const full = pageFullscreened(tiling("a", "b"), "a", true);

    expect(full.fullscreen).toEqual({
      bare: true,
      byPage: true,
      global: false,
      id: "a",
      up: 0,
    });
    expect(pageFullscreened(full, "a", false).fullscreen).toBeUndefined();
  });

  it("drops the bar of a window the user made fullscreen while its page is", () => {
    const full = fullscreenToggled(tiling("a", "b"), false);
    const page = pageFullscreened(full, "b", true);

    expect(page.fullscreen).toEqual({
      bare: true,
      global: false,
      id: "b",
      up: 0,
    });
    expect(pageFullscreened(page, "b", false).fullscreen).toEqual(
      full.fullscreen,
    );
  });

  // The page reports its fullscreen each time its window mounts.
  it("changes nothing when the page repeats itself", () => {
    const full = fullscreenToggled(tiling("a", "b"), false);
    const page = pageFullscreened(full, "b", true);

    expect(pageFullscreened(full, "b", false)).toBe(full);
    expect(pageFullscreened(page, "b", true)).toBe(page);
  });

  it("stays a fullscreen page over every screen and back", () => {
    const page = pageFullscreened(tiling("a", "b"), "b", true);
    const global = fullscreenToggled(page, true);

    expect(global.fullscreen).toEqual({
      bare: true,
      byPage: true,
      global: true,
      id: "b",
      up: 0,
    });
    expect(fullscreenToggled(global, false).fullscreen).toEqual(
      page.fullscreen,
    );
    expect(pageFullscreened(global, "b", false).fullscreen).toBeUndefined();
  });

  it("fullscreens a group around a fullscreen page with its bars", () => {
    const page = pageFullscreened(tiling("a", "b"), "b", true);

    expect(fullscreenToggled(parentFocused(page), false).fullscreen).toEqual({
      global: false,
      id: "b",
      up: 1,
    });
  });

  it("goes back to the fullscreen group the page is in when it leaves", () => {
    const group = fullscreenToggled(parentFocused(grouped()), false);
    const page = pageFullscreened(group, "c", true);

    expect(page.fullscreen).toMatchObject({ bare: true, id: "c", up: 0 });
    expect(pageFullscreened(page, "c", false).fullscreen).toEqual(
      group.fullscreen,
    );
  });

  it("leaves nothing fullscreen for a group gone since", () => {
    const group = fullscreenToggled(parentFocused(grouped()), false);
    const page = pageFullscreened(group, "c", true);
    const alone = {
      ...page,
      tiling: { depth: 0, root: Node.Window("c") },
    };

    expect(pageFullscreened(alone, "c", false).fullscreen).toBeUndefined();
  });

  it("keeps another window fullscreen when a page leaves", () => {
    const full = pageFullscreened(tiling("a", "b"), "a", true);

    expect(pageFullscreened(full, "b", false)).toBe(full);
  });
});

describe("fullscreenKept", () => {
  /** The group of "b" and "c", fullscreen with "c" focused in it. */
  const full = () =>
    childFocused(fullscreenToggled(parentFocused(grouped()), false));
  const groupOf = (workspace: Workspace) =>
    windowsIn(fullscreenOn(workspace)?.tiling.root ?? Node.Window("none"));

  it("follows a fullscreen group through a split inside it", () => {
    const before = full();
    const after = fullscreenKept(
      before,
      containerSplit(before, Axis.Horizontal),
    );

    expect(groupOf(after)).toEqual(["b", "c"]);
  });

  it("goes back to the group when the page's window closes", () => {
    const before = pageFullscreened(full(), "c", true);

    expect(groupOf(fullscreenKept(before, closed(before, "c")))).toEqual(["b"]);
  });

  it("keeps a fullscreen window as long as it is there", () => {
    const before = fullscreenToggled(tiling("a", "b"), false);

    expect(fullscreenKept(before, opened(before, "c"))).toMatchObject({
      fullscreen: { id: "b", up: 0 },
    });
  });
});

describe("holds", () => {
  it("knows its own windows, tiled or floating", () => {
    const workspace = floatToggled(tiling("a", "b"), SCREEN);

    expect(holds(workspace, "a")).toBe(true);
    expect(holds(workspace, "b")).toBe(true);
    expect(holds(workspace, "z")).toBe(false);
  });
});

describe("nodeDropped", () => {
  /** A tabbed group of `ids`, the last focused. */
  const tabsOf = (ids: readonly string[]) =>
    Node.Container(
      Layout.Tabbed,
      ids.map((id) => Node.Window(id)),
      ids.length - 1,
    );

  /**
   * A workspace with `tiled` in one tab group and each of `floating` in a
   * floating one, the last float focused.
   */
  const desk = (
    tiled: readonly string[],
    ...floating: readonly (readonly string[])[]
  ): Workspace => {
    const root = tiled.length === 0 ? undefined : tabsOf(tiled);
    return {
      ...emptyWorkspace("1"),
      floatFocus: floating.at(-1)?.at(-1),
      floats: floating.map((ids, at) => ({
        bare: false,
        depth: 1,
        height: 400,
        root: tabsOf(ids),
        scratchpad: false,
        width: 600,
        x: 40 * at,
        y: 40 * at,
      })),
      tiling: { depth: root === undefined ? 0 : 1, root },
    };
  };

  const tiled = (workspace: Workspace) => windowsOf(workspace.tiling);
  const floating = (workspace: Workspace) =>
    workspace.floats.map(({ root }) => windowsIn(root));

  it("moves a floating tab into a tiled group", () => {
    const workspace = nodeDropped(
      desk(["a"], ["b", "c"]),
      { id: "c", up: 0 },
      { id: "a", up: 0 },
      Direction.Right,
    );

    expect(tiled(workspace)).toEqual(["a", "c"]);
    expect(floating(workspace)).toEqual([["b"]]);
    expect(focusedOn(workspace)).toBe("c");
    expect(workspace.floatFocus).toBeUndefined();
  });

  it("moves a tiled tab into a floating group, raising it", () => {
    const workspace = nodeDropped(
      desk(["a", "b"], ["c", "d"], ["e"]),
      { id: "a", up: 0 },
      { id: "c", up: 0 },
      Direction.Left,
    );

    expect(tiled(workspace)).toEqual(["b"]);
    expect(floating(workspace)).toEqual([["e"], ["a", "c", "d"]]);
    expect(focusedOn(workspace)).toBe("a");
  });

  it("takes a lone float into a group, and its box goes", () => {
    const workspace = nodeDropped(
      desk(["a"], ["b"]),
      { id: "b", up: 0 },
      { id: "a", up: 0 },
      Direction.Left,
    );

    expect(tiled(workspace)).toEqual(["b", "a"]);
    expect(workspace.floats).toEqual([]);
  });

  it("moves a tab from one floating group to another", () => {
    const workspace = nodeDropped(
      desk([], ["b", "c"], ["d", "e"]),
      { id: "b", up: 0 },
      { id: "e", up: 0 },
      Direction.Right,
    );

    expect(floating(workspace)).toEqual([["c"], ["d", "e", "b"]]);
    expect(focusedOn(workspace)).toBe("b");
  });

  it("moves a tab along a floating group's strip", () => {
    const workspace = nodeDropped(
      desk(["a"], ["b", "c"]),
      { id: "c", up: 0 },
      { id: "b", up: 0 },
      Direction.Left,
    );

    expect(floating(workspace)).toEqual([["c", "b"]]);
    expect(focusedOn(workspace)).toBe("c");
  });

  it("tabs a floating window into a tiled one it is dropped in the middle of", () => {
    const workspace = nodeDropped(
      desk(["a"], ["b", "c"]),
      { id: "c", up: 0 },
      { id: "a", up: 0 },
      undefined,
    );

    expect(tiled(workspace)).toEqual(["a", "c"]);
    expect(floating(workspace)).toEqual([["b"]]);
    expect(focusedOn(workspace)).toBe("c");
  });
});
