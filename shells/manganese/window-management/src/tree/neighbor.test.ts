import { describe, expect, it } from "bun:test";

import { Direction } from "../direction";
import { neighborOf } from "./neighbor";
import { Layout, LayoutNode } from "./node";

const tabs = (...ids: readonly string[]) =>
  LayoutNode.Container(
    Layout.Tabbed,
    ids.map((id) => LayoutNode.Window(id)),
  );

describe("neighborOf", () => {
  it("names the tab before a tab, on its right", () => {
    expect(neighborOf(tabs("a", "b", "c"), "b")).toEqual({
      edge: Direction.Right,
      target: { id: "a", up: 0 },
    });
  });

  it("names the tab after the first tab, on its left", () => {
    expect(neighborOf(tabs("a", "b"), "a")).toEqual({
      edge: Direction.Left,
      target: { id: "b", up: 0 },
    });
  });

  it("runs down a stack", () => {
    const stack = LayoutNode.Container(Layout.Stacking, [
      LayoutNode.Window("a"),
      LayoutNode.Window("b"),
    ]);

    expect(neighborOf(stack, "b")).toEqual({
      edge: Direction.Down,
      target: { id: "a", up: 0 },
    });
  });

  // A group of one goes with its window, so its neighbor is the next group,
  // named by the window it shows.
  it("names the group beside a window's group of one", () => {
    const root = LayoutNode.Container(Layout.SplitH, [
      LayoutNode.Container(
        Layout.Tabbed,
        [LayoutNode.Window("a"), LayoutNode.Window("b")],
        1,
      ),
      tabs("c"),
    ]);

    expect(neighborOf(root, "c")).toEqual({
      edge: Direction.Right,
      target: { id: "b", up: 1 },
    });
  });

  it("names nothing for a window alone on its workspace", () => {
    expect(neighborOf(tabs("a"), "a")).toBeUndefined();
  });

  it("throws for a window not in the tree", () => {
    expect(() => neighborOf(tabs("a"), "z")).toThrow();
  });
});
