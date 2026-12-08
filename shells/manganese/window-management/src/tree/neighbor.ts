// The node a window sits beside in the layout tree, so a window put back
// lands where it was.

import { Axis, Direction } from "../direction";
import type { LayoutNode } from "./node";
import { axisOf } from "./node";
import type { Ancestor, NodeRef } from "./path";
import { ancestorsOf, pathTo } from "./path";
import { focusedWindowIn } from "./tiling";

/** A node to drop a window on, and the side of it. */
export type Neighbor = { edge: Direction; target: NodeRef };

/**
 * Where window `id` sits: on the far side of the node before it in the
 * innermost container it shares with another node, else on the near side of
 * the node after it. A group holding only `id` goes with it. `undefined` when
 * `id` is alone in the tree.
 *
 * Throws if `id` is not in `root`.
 */
export const neighborOf = (
  root: LayoutNode,
  id: string,
): Neighbor | undefined => {
  const path = pathTo(root, id);
  if (path === undefined) {
    throw new Error(`layout tree: no window ${id} to find beside`);
  } else {
    const shared = ancestorsOf(root, path).find(
      ({ container }) => container.children.length > 1,
    );
    return shared === undefined ? undefined : besideIn(shared, id);
  }
};

/** Where window `id` sits in `container`, the innermost it shares. */
const besideIn = ({ container, index }: Ancestor, id: string): Neighbor => {
  const axis = axisOf(container.layout);
  const before = container.children[index - 1];
  const after = container.children[index + 1];
  if (before !== undefined) {
    return { edge: forwardOn(axis), target: refTo(before) };
  } else if (after === undefined) {
    // A container of more than one child has a child on one side.
    throw new Error(`layout tree: ${id} has no node beside it`);
  } else {
    return { edge: backwardOn(axis), target: refTo(after) };
  }
};

/** The node, named by the window it shows. */
const refTo = (node: LayoutNode): NodeRef => {
  const id = focusedWindowIn(node);
  const path = pathTo(node, id);
  if (path === undefined) {
    throw new Error(`layout tree: ${id} is not in the node that shows it`);
  } else {
    return { id, up: path.length };
  }
};

const forwardOn = (axis: Axis): Direction =>
  axis === Axis.Horizontal ? Direction.Right : Direction.Down;

const backwardOn = (axis: Axis): Direction =>
  axis === Axis.Horizontal ? Direction.Left : Direction.Up;
