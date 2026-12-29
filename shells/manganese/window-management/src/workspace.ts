// One workspace: its tiling, the floats over it, and which layer has the
// keyboard.
//
// As in sway, floats are not in the tree, so the workspace tracks the tree's
// focus and the focused float separately. Keyed commands go through here to
// reach the layer with the keyboard. See
// `shells/manganese/window-management/docs/WINDOW-MANAGEMENT.md`.

import type { Axis } from "./direction";
import { Direction } from "./direction";
import type { Float } from "./floating/float";
import {
  floatAskedFor,
  floatCenteredFor,
  floatFor,
  floatHolds,
  grown,
  movedTo,
  retiled,
  scratchpadFloatFor,
  shifted,
  sizedTo,
} from "./floating/float";
import { INNER_GAP, tiledAreaOf } from "./gaps";
import type { Rect } from "./rect";
import { TITLE_BAR } from "./rect";
import { arrivedOn, Beside, droppedOn } from "./tree/drop";
import { enteredFrom, focusMoved, leavesBy } from "./tree/focus-direction";
import type { HeldTabs } from "./tree/frames";
import { grouped, groupedBelowRoot, groupedRef } from "./tree/grouped";
import { inserted, insertedNode } from "./tree/insert";
import { laidOut, split, splitToggled, subgrouped } from "./tree/layout";
import { movedBy, pushedOff, pushedOn } from "./tree/move";
import type { LayoutNode } from "./tree/node";
import {
  Layout,
  LayoutNode as Node,
  NodeKind,
  showsOneChild,
  windowsIn,
} from "./tree/node";
import type { NodeRef } from "./tree/path";
import { nodeAt, pathTo, pathToRef, reaches } from "./tree/path";
import { removed, removedAt } from "./tree/remove";
import { resized } from "./tree/resize";
import { stretched } from "./tree/stretch";
import type { Tiling } from "./tree/tiling";
import {
  focusChainOf,
  focusedChild,
  focusedIdOf,
  focusedNodeOf,
  focusedParent,
  focusedWindowIn,
  focusPathOf,
  NOTHING_TILED,
  selects,
  shownOver,
  tabsOver,
  windowsOf,
  withCommandsOn,
  withCommandsOnWindow,
  withFocusOn,
} from "./tree/tiling";

/**
 * A window or group filling the screen, and how much of the desktop it fills.
 * A group is named by a window inside it, as a {@link NodeRef}.
 */
export type Fullscreen = NodeRef & {
  /**
   * Whether the window's page or client is fullscreen, such as a video, so it
   * draws no title bar. See {@link pageFullscreened}.
   */
  bare?: true;
  /**
   * Whether the window's page or client asked for it, so its leaving
   * fullscreen ends it. See {@link pageFullscreened}.
   */
  byPage?: true;
  /**
   * The fullscreen group the window's page or client went fullscreen in, which
   * its leaving goes back to. See {@link pageFullscreened}.
   */
  inGroup?: NodeRef & { global: boolean };
  /** Whether it covers every screen rather than the one it is on. */
  global: boolean;
};

export type Workspace = {
  /** The floating windows in stacking order, back to front. */
  floats: readonly Float[];
  /**
   * The floating window with the keyboard, or `undefined` while the tiling
   * has it.
   *
   * A window id, not a layer flag, because a floating group holds several
   * windows.
   */
  floatFocus: string | undefined;
  /** The window or group filling the screen, or `undefined` when none is. */
  fullscreen: Fullscreen | undefined;
  /**
   * The tab strip a close from the pointer holds the tab widths of, until the
   * pointer leaves it. See `HeldTabs`.
   */
  heldTabs: HeldTabs | undefined;
  /** The workspace's name in the config, `1` through `10`. */
  name: string;
  tiling: Tiling;
};

export const emptyWorkspace = (name: string): Workspace => ({
  floatFocus: undefined,
  floats: [],
  fullscreen: undefined,
  heldTabs: undefined,
  name,
  tiling: NOTHING_TILED,
});

/**
 * The workspace with every window in a tab group (see `tree/grouped.ts`): the
 * tiling, and each float holding more than a bare window. A fullscreen group
 * stays fullscreen. The same object when nothing changes.
 */
export const groupedOn = (workspace: Workspace): Workspace => {
  const tiling = grouped(workspace.tiling);
  const floats = workspace.floats.map((float) =>
    retiled(float, groupedBelowRoot),
  );
  const { fullscreen } = workspace;
  if (
    tiling === workspace.tiling &&
    floats.every((float, at) => float === workspace.floats[at])
  ) {
    return workspace;
  } else {
    return {
      ...workspace,
      floats,
      fullscreen:
        fullscreen === undefined
          ? undefined
          : {
              ...groupedNode(workspace, fullscreen),
              ...(fullscreen.inGroup !== undefined && {
                inGroup: groupedNode(workspace, fullscreen.inGroup),
              }),
            },
      tiling,
    };
  }
};

/** `node` of `workspace`, as {@link groupedRef} names it once grouped. */
const groupedNode = <Node extends NodeRef>(
  workspace: Workspace,
  node: Node,
): Node => ({
  ...node,
  ...groupedRef(rootHolding(workspace, node.id), node),
});

/** Every window on the workspace: the tiled ones, then the floating ones. */
export const windowsOn = (workspace: Workspace): readonly string[] => [
  ...windowsOf(workspace.tiling),
  ...workspace.floats.flatMap(({ root }) => windowsIn(root)),
];

/** Whether this workspace is where the window `id` is. */
export const holds = (workspace: Workspace, id: string): boolean =>
  windowsOn(workspace).includes(id);

/** The focused float or tiled window, or `undefined` for an empty workspace. */
export const focusedOn = (workspace: Workspace): string | undefined =>
  workspace.floatFocus ?? focusedIdOf(workspace.tiling);

/** Every window in the node commands target, as `kill` closes them. */
export const commandedWindowsOn = (workspace: Workspace): readonly string[] => {
  const node = commandedOn(workspace);
  return node === undefined ? [] : windowsUnder(workspace, node);
};

/** Every window in the node `ref` names, tiled or floating. */
export const windowsUnder = (
  workspace: Workspace,
  ref: NodeRef,
): readonly string[] => {
  const root = rootHolding(workspace, ref.id);
  return windowsIn(nodeAt(root, pathToRef(root, ref)));
};

/** The box the floating window `id` sits in, or `undefined` when it is tiled. */
export const floatOn = (workspace: Workspace, id: string): Float | undefined =>
  workspace.floats.find((float) => floatHolds(float, id));

/**
 * The window a pointer over `id` is in: `id`, or the open tab when its
 * container hides it (see `shownOver`). Hovering a hidden tab does not select
 * it; clicking does. A fullscreen window always counts as shown.
 */
export const pointedOn = (workspace: Workspace, id: string): string => {
  const root = floatOn(workspace, id)?.root ?? workspace.tiling.root;
  if (workspace.fullscreen?.id === id) {
    return id;
  } else if (root === undefined) {
    throw new Error(`workspace ${workspace.name}: no window ${id} to point at`);
  } else {
    return shownOver(root, id);
  }
};

/** The open tabs hiding the window `id`, as {@link tabsOver} lists them. */
export const hiding = (workspace: Workspace, id: string): readonly string[] =>
  tabsOver(rootHolding(workspace, id), id);

/**
 * Opens and focuses a window: into the focused floating group if there is
 * one, otherwise tiled beside the focus (as in sway, even over a lone float).
 */
export const opened = (workspace: Workspace, id: string): Workspace => {
  const floating = workspace.floatFocus;
  if (floating === undefined) {
    return tiledIn(workspace, id);
  } else {
    const float = floatHolding(workspace, floating);
    return float.root.kind === NodeKind.Container
      ? {
          ...withFloat(workspace, floating, () =>
            retiled(float, (tiling) => inserted(tiling, id)),
          ),
          floatFocus: id,
        }
      : tiledIn(workspace, id);
  }
};

/** A window arriving in the tiling beside its focus, and focused. */
const tiledIn = (workspace: Workspace, id: string): Workspace => ({
  ...workspace,
  floatFocus: undefined,
  floats: onWindows(workspace.floats),
  tiling: inserted(workspace.tiling, id),
});

/** The same for a whole node, such as a group sent from another workspace. */
export const nodeTiledIn = (
  workspace: Workspace,
  node: LayoutNode,
): Workspace => ({
  ...workspace,
  floatFocus: undefined,
  floats: onWindows(workspace.floats),
  tiling: insertedNode(workspace.tiling, node),
});

/** What {@link sentOff} takes off a workspace. */
type Sent = {
  /** What of `node` filled the screen, if anything did. */
  fullscreen: Fullscreen | undefined;
  node: LayoutNode;
};

/**
 * A node sent from another workspace, tiled and focused. As in sway, one that
 * filled the screen there fills it here, in place of what did.
 */
export const sentTo = (
  workspace: Workspace,
  { fullscreen, node }: Sent,
): Workspace => {
  const arrived = nodeTiledIn(workspace, node);
  return fullscreen === undefined ? arrived : filledBy(arrived, fullscreen);
};

/**
 * `move container to workspace <name>`: the node leaving and the workspace
 * without it. A `focus parent` selection leaves whole; a float leaves as its
 * focused window. `undefined` on an empty workspace.
 */
export const sentOff = (
  workspace: Workspace,
): (Sent & { rest: Workspace }) | undefined => {
  const { floatFocus, tiling } = workspace;
  if (floatFocus !== undefined) {
    const node = Node.Window(floatFocus);
    return {
      fullscreen: fullscreenWithin(workspace, node),
      node,
      rest: closed(workspace, floatFocus),
    };
  } else if (tiling.root === undefined) {
    return undefined;
  } else {
    const node = focusedNodeOf(tiling);
    return {
      fullscreen: fullscreenWithin(workspace, node),
      node,
      rest: fullscreenKept(
        workspace,
        focusKept({
          ...workspace,
          tiling: removedAt(
            tiling.root,
            focusPathOf(tiling.root, tiling.depth),
          ),
        }),
      ),
    };
  }
};

/**
 * What fills `workspace`'s screen, when `node` of it holds all of that. A page
 * fullscreen in a group `node` doesn't hold leaves the group behind.
 */
const fullscreenWithin = (
  workspace: Workspace,
  node: LayoutNode,
): Fullscreen | undefined => {
  const { fullscreen } = workspace;
  if (fullscreen === undefined || !reaches(node, fullscreen)) {
    return undefined;
  } else {
    const { inGroup, ...alone } = fullscreen;
    return inGroup === undefined || reaches(node, inGroup) ? fullscreen : alone;
  }
};

/**
 * The workspace without the window `id`, wherever it was.
 *
 * Keeps the rest of a fullscreen group fullscreen (see {@link keptFrom}), and
 * moves the keyboard to a window that still exists.
 */
export const closed = (workspace: Workspace, id: string): Workspace => {
  const from = floatOn(workspace, id);
  const left = from === undefined ? undefined : floatWithout(from, id);
  const floats = workspace.floats
    .map((float) => (float === from ? left : float))
    .filter((float) => float !== undefined);
  const rest = {
    ...workspace,
    // Focus the rest of its group, else the front float, else the tiling.
    floatFocus:
      workspace.floatFocus === id
        ? focusIn(left ?? frontOf({ ...workspace, floats }))
        : workspace.floatFocus,
    floats,
    tiling: removed(workspace.tiling, id),
  };
  return fullscreenKept(workspace, focusKept(rest));
};

/**
 * The front float the user can see. With something still filling the screen,
 * that is one over it, or else the float it is in.
 */
const frontOf = (workspace: Workspace): Float | undefined => {
  const { floats, fullscreen } = workspace;
  return fullscreen === undefined || !holds(workspace, fullscreen.id)
    ? floats.at(-1)
    : (floats.findLast((float) => showsOverFullscreen(workspace, float)) ??
        floatOn(workspace, fullscreen.id));
};

/**
 * `workspace`, which a window left, with its front float focused when nothing
 * is tiled: as in sway, the keyboard stays with a window while there is one.
 */
const focusKept = (workspace: Workspace): Workspace =>
  workspace.tiling.root === undefined && workspace.floatFocus === undefined
    ? { ...workspace, floatFocus: focusIn(workspace.floats.at(-1)) }
    : workspace;

/**
 * Focuses the window `id` after a click, a tab press or the pointer entering
 * it. A float is also raised.
 */
export const reached = (workspace: Workspace, id: string): Workspace => {
  if (floatOn(workspace, id) === undefined) {
    return focusedTiled(workspace, id);
  } else {
    const focused = floatFocused(workspace, id);
    return {
      ...focused,
      floats: [
        ...focused.floats.filter((float) => !floatHolds(float, id)),
        ...focused.floats.filter((float) => floatHolds(float, id)),
      ],
    };
  }
};

/**
 * {@link reached}, with commands on the window alone: a click on a window or
 * one of its title bar's buttons ends a `focus parent` selection around it.
 * Returns the same object when nothing changed.
 */
export const picked = (workspace: Workspace, id: string): Workspace => {
  const found = reached(workspace, id);
  if (floatOn(found, id) === undefined) {
    const tiling = withCommandsOnWindow(found.tiling);
    return tiling === found.tiling ? found : { ...found, tiling };
  } else {
    return withFloat(found, id, (float) =>
      retiled(float, withCommandsOnWindow),
    );
  }
};

/**
 * `floating toggle`: floats the focused window or `focus parent` selection, or
 * tiles the focused float. A new float is sized to fit `screen` (see
 * `floatFor`).
 */
export const floatToggled = (workspace: Workspace, screen: Rect): Workspace => {
  const { floatFocus, tiling } = workspace;
  if (floatFocus !== undefined) {
    const float = floatHolding(workspace, floatFocus);
    return {
      ...workspace,
      floatFocus: undefined,
      floats: workspace.floats.filter((found) => found !== float),
      tiling: insertedNode(tiling, untabbed(float.root)),
    };
  } else if (tiling.root === undefined) {
    return workspace;
  } else {
    const node = focusedNodeOf(tiling);
    return {
      ...workspace,
      floatFocus: focusedWindowIn(node),
      floats: [
        ...workspace.floats,
        floatedOver(
          workspace,
          floatFor(tabbed(node), workspace.floats.length, screen),
        ),
      ],
      // Not {@link floatFocused}: `removedAt` already leaves the tiling's
      // focus on a window.
      tiling: removedAt(tiling.root, focusPathOf(tiling.root, tiling.depth)),
    };
  }
};

/**
 * The float button on window `id`'s title bar: {@link floatToggled}, except
 * that a window in a floating group of several tiles alone, leaving the rest
 * floating.
 */
export const windowFloatToggled = (
  workspace: Workspace,
  id: string,
  screen: Rect,
): Workspace => {
  const float = floatOn(workspace, id);
  if (float === undefined || windowsIn(float.root).length === 1) {
    return floatToggled(workspace, screen);
  } else {
    const rest = removedAt(float.root, pathToRef(float.root, { id, up: 0 }));
    return {
      ...workspace,
      floatFocus: undefined,
      floats: workspace.floats.map((found) =>
        found === float ? retiled(found, () => rest) : found,
      ),
      tiling: insertedNode(workspace.tiling, Node.Window(id)),
    };
  }
};

/** `node` as a float's root: a lone window goes in a tabbed container. */
const tabbed = (node: LayoutNode): LayoutNode =>
  node.kind === NodeKind.Window ? Node.Container(Layout.Tabbed, [node]) : node;

/** A float's root going back to the tiling, out of a one-child container. */
const untabbed = (node: LayoutNode): LayoutNode => {
  if (node.kind === NodeKind.Container) {
    const [only, ...others] = node.children;
    return only !== undefined && others.length === 0 ? only : node;
  } else {
    return node;
  }
};

/** Shows a scratchpad window as the front float. See `scratchpadFloatFor`. */
export const shown = (
  workspace: Workspace,
  id: string,
  screen: Rect,
): Workspace => ({
  ...floatFocused(workspace, id),
  floats: [
    ...workspace.floats,
    floatedOver(workspace, scratchpadFloatFor(Node.Window(id), screen)),
  ],
});

/**
 * Opens a window as the focused front float at its requested size (see
 * `floatAskedFor`).
 */
export const openedFloating = (
  workspace: Workspace,
  id: string,
  screen: Rect,
  width: number,
  height: number,
): Workspace =>
  floatFocused(
    {
      ...workspace,
      floats: [
        ...workspace.floats,
        floatedOver(
          workspace,
          floatAskedFor(
            Node.Window(id),
            workspace.floats.length,
            screen,
            width,
            height,
          ),
        ),
      ],
    },
    id,
  );

/**
 * Opens a window as the focused front float of exactly `width` by `height`,
 * in the middle of `screen` (see `floatCenteredFor`).
 */
export const openedCentered = (
  workspace: Workspace,
  id: string,
  screen: Rect,
  width: number,
  height: number,
  bare: boolean,
): Workspace =>
  floatFocused(
    {
      ...workspace,
      floats: [
        ...workspace.floats,
        floatedOver(
          workspace,
          floatCenteredFor(Node.Window(id), screen, width, height, bare),
        ),
      ],
    },
    id,
  );

/**
 * `float`, new on `workspace`, marked to show over the window filling its
 * screen, if any. Under it, the float would take the keyboard unseen.
 */
const floatedOver = (workspace: Workspace, float: Float): Float =>
  workspace.fullscreen === undefined
    ? float
    : { ...float, overFullscreen: true };

/**
 * `focus mode_toggle`: moves the keyboard between tiling and floats, or
 * between what fills the screen and the floats over it.
 */
export const modeToggled = (workspace: Workspace): Workspace => {
  const full = fullscreenOn(workspace);
  if (full?.tiling.root !== undefined) {
    const filling = focusedWindowIn(full.tiling.root);
    const over = workspace.floats.findLast((float) =>
      showsOverFullscreen(workspace, float),
    );
    return over !== undefined && focusedOn(workspace) === filling
      ? floatFocused(workspace, focusedWindowIn(over.root))
      : reached(workspace, filling);
  } else if (workspace.floatFocus === undefined) {
    // The front float is the one last raised.
    const front = focusIn(workspace.floats.at(-1));
    return front === undefined ? workspace : floatFocused(workspace, front);
  } else {
    // Back to the tiling, if it has any windows.
    return focusedIdOf(workspace.tiling) === undefined
      ? workspace
      : {
          ...workspace,
          floatFocus: undefined,
          floats: onWindows(workspace.floats),
        };
  }
};

/**
 * `focus <direction>` within the tiling or the focused floating group, or
 * within what is fullscreen, which hides the rest but the floats over it.
 */
export const focusStepped = (
  workspace: Workspace,
  direction: Direction,
): Workspace => {
  const full = fullscreenOn(workspace);
  const { floatFocus } = workspace;
  const float =
    floatFocus === undefined ? undefined : floatOn(workspace, floatFocus);
  if (
    full === undefined ||
    (float !== undefined && showsOverFullscreen(workspace, float))
  ) {
    return inLayer(workspace, (tiling) => focusMoved(tiling, direction));
  } else {
    const id = focusedIdOf(focusMoved(full.tiling, direction));
    return id === undefined ? workspace : reached(workspace, id);
  }
};

/**
 * Whether `focus <direction>` leaves this workspace for the next screen (see
 * `tree/focus-direction.ts`).
 *
 * From a fullscreen window or the edge of a fullscreen group, never from a
 * global fullscreen one, and never from a float (as in sway).
 */
export const focusLeaves = (
  workspace: Workspace,
  direction: Direction,
): boolean => {
  const full = fullscreenOn(workspace);
  if (full === undefined) {
    return (
      workspace.floatFocus === undefined &&
      leavesBy(workspace.tiling, direction)
    );
  } else {
    return !full.global && leavesBy(full.tiling, direction);
  }
};

/**
 * The workspace after `focus <direction>` enters it from a neighboring
 * screen.
 *
 * A fullscreen window keeps the keyboard. Otherwise, as in sway, focus lands
 * on a window rather than an earlier `focus parent` selection.
 */
export const enteredBy = (
  workspace: Workspace,
  direction: Direction,
): Workspace => {
  const id = enteredFrom(workspace.tiling, direction);
  if (workspace.fullscreen !== undefined || id === undefined) {
    return workspace;
  } else {
    return {
      ...workspace,
      floatFocus: undefined,
      floats: onWindows(workspace.floats),
      tiling: withFocusOn(workspace.tiling, id),
    };
  }
};

/**
 * `focus parent` and `focus child`, in the tiling or in a floating group. A
 * lone floating window has no container around it, so there they do nothing.
 */
export const parentFocused = (workspace: Workspace): Workspace =>
  inLayer(workspace, focusedParent);

export const childFocused = (workspace: Workspace): Workspace =>
  inLayer(workspace, focusedChild);

/** `move <direction>`: through the tree, or a float by ten pixels. */
export const windowMoved = (
  workspace: Workspace,
  direction: Direction,
): Workspace =>
  reshaped(
    workspace,
    (float) => shifted(float, direction),
    (tiling) => movedBy(tiling, direction),
  );

/**
 * `move <direction>` off the workspace's edge: the focused tiled node and the
 * workspace without it. `undefined` when it moves within the tiling, or a
 * float or fullscreen window has the keyboard.
 */
export const pushedOffBy = (
  workspace: Workspace,
  direction: Direction,
): { node: LayoutNode; rest: Workspace } | undefined => {
  const leaving =
    workspace.floatFocus === undefined && workspace.fullscreen === undefined
      ? pushedOff(workspace.tiling, direction)
      : undefined;
  return leaving === undefined
    ? undefined
    : {
        node: leaving.node,
        rest: focusKept({ ...workspace, tiling: leaving.rest }),
      };
};

/**
 * The workspace with `node`, pushed off a neighboring screen's workspace
 * moving `direction`, tiled and focused.
 */
export const pushedOnBy = (
  workspace: Workspace,
  node: LayoutNode,
  direction: Direction,
): Workspace => ({
  ...workspace,
  floatFocus: undefined,
  floats: onWindows(workspace.floats),
  tiling: pushedOn(workspace.tiling, node, direction),
});

/** `resize`: a tiled window's share, or a float's box by ten pixels. */
export const windowGrown = (
  workspace: Workspace,
  direction: Direction,
): Workspace =>
  reshaped(
    workspace,
    (float) => grown(float, direction),
    (tiling) => resized(tiling, direction),
  );

/** `splith` / `splitv`: moves the focus out of its tab group. */
export const containerSplit = (workspace: Workspace, axis: Axis): Workspace =>
  inLayer(workspace, (tiling) => split(tiling, axis));

/**
 * Window `id` out of its tab group, on the group's right, as `split h` moves
 * the focused one. Unchanged when it is in no group with other tabs.
 */
export const tabSplitOut = (workspace: Workspace, id: string): Workspace => {
  const moving = { id, up: 0 };
  const root = rootOfLayer(workspace, floatOn(workspace, id), moving);
  const path = pathToRef(root, moving);
  const group = path.length === 0 ? root : nodeAt(root, path.slice(0, -1));
  return group.kind === NodeKind.Container &&
    showsOneChild(group.layout) &&
    group.children.length > 1
    ? nodeDropped(
        workspace,
        moving,
        { id, up: 1 },
        Direction.Right,
        Beside.Apart,
      )
    : workspace;
};

/** `group`: turns the focused tab into a group of its own. */
export const tabSubgrouped = (workspace: Workspace): Workspace =>
  inLayer(workspace, subgrouped);

/** `layout tabbed` / `layout stacking` on the container around the focus. */
export const containerLaidOut = (
  workspace: Workspace,
  layout: Layout,
): Workspace => inLayer(workspace, (tiling) => laidOut(tiling, layout));

/** `layout toggle split`. */
export const splitFlipped = (workspace: Workspace): Workspace =>
  inLayer(workspace, splitToggled);

/**
 * `fullscreen` / `fullscreen toggle global` on the focused window or
 * `focus parent` selection.
 */
export const fullscreenToggled = (
  workspace: Workspace,
  global: boolean,
): Workspace => {
  const target = commandedOn(workspace);
  return target === undefined
    ? workspace
    : nodeFullscreenToggled(workspace, target, global);
};

/**
 * {@link fullscreenToggled} on the node `target` names, wherever the
 * selection is, as a tab group's strip buttons fill the screen with it.
 */
export const nodeFullscreenToggled = (
  workspace: Workspace,
  target: NodeRef,
  global: boolean,
): Workspace => {
  const was = workspace.fullscreen;
  if (
    was !== undefined &&
    was.global === global &&
    sameNode(workspace, was, target)
  ) {
    return { ...workspace, fullscreen: undefined };
  } else {
    // A fullscreen page stays one when it spreads to every screen and back.
    const same = was !== undefined && sameNode(workspace, was, target);
    return same
      ? { ...workspace, fullscreen: { ...was, ...target, global } }
      : filledBy(workspace, { ...target, global });
  }
};

/**
 * `workspace` with `fullscreen` newly filling the screen, over every float
 * there is.
 */
const filledBy = (workspace: Workspace, fullscreen: Fullscreen): Workspace => ({
  ...workspace,
  floats: workspace.floats.map(({ overFullscreen: _, ...float }) => float),
  fullscreen,
});

/**
 * Window `id`'s page or client entered or left fullscreen, as a video's
 * fullscreen button does. The window fills its screen while its page or
 * client is fullscreen, without its bar. A window the user made fullscreen
 * stays so, with its bar, when its page or client leaves, and so does a
 * fullscreen group the window is in.
 */
export const pageFullscreened = (
  workspace: Workspace,
  id: string,
  fullscreen: boolean,
): Workspace => {
  const was = workspace.fullscreen;
  const own = was !== undefined && was.id === id && was.up === 0;
  if (!own) {
    return fullscreen
      ? filledBy(workspace, {
          bare: true,
          byPage: true,
          global: false,
          id,
          up: 0,
          ...(was !== undefined &&
            windowsUnder(workspace, was).includes(id) && {
              inGroup: was,
            }),
        })
      : workspace;
  } else if (fullscreen === (was.bare === true)) {
    return workspace;
  } else if (fullscreen) {
    return { ...workspace, fullscreen: { ...was, bare: true } };
  } else if (was.byPage === true) {
    const { inGroup } = was;
    return {
      ...workspace,
      fullscreen:
        inGroup !== undefined && names(workspace, inGroup)
          ? inGroup
          : undefined,
    };
  } else {
    const { bare: _, ...barred } = was;
    return { ...workspace, fullscreen: barred };
  }
};

/** Whether `float` shows over the window or group filling the screen. */
export const showsOverFullscreen = (
  { fullscreen }: Workspace,
  float: Float,
): boolean =>
  fullscreen !== undefined &&
  float.overFullscreen === true &&
  !floatHolds(float, fullscreen.id);

/**
 * `workspace` with nothing filling the screen over window `id`: as in sway,
 * going to a window behind a fullscreen one ends the fullscreen. The same
 * object when nothing hides it.
 */
export const uncovered = (workspace: Workspace, id: string): Workspace => {
  const full = fullscreenOn(workspace);
  const float = floatOn(workspace, id);
  return full === undefined ||
    (full.tiling.root !== undefined &&
      windowsIn(full.tiling.root).includes(id)) ||
    (float !== undefined && showsOverFullscreen(workspace, float))
    ? workspace
    : { ...workspace, fullscreen: undefined };
};

/**
 * The fullscreen window or group as a tiling of its own, and whether it fills
 * every screen. `undefined` when none is fullscreen. Commands target inside it
 * as they do in its tiling or float.
 */
export const fullscreenOn = (
  workspace: Workspace,
): { global: boolean; tiling: Tiling } | undefined => {
  const { fullscreen } = workspace;
  if (fullscreen === undefined) {
    return undefined;
  } else {
    const layer = floatOn(workspace, fullscreen.id) ?? workspace.tiling;
    const root = rootHolding(workspace, fullscreen.id);
    const path = pathToRef(root, fullscreen);
    const node = nodeAt(root, path);
    // Whether the keyboard is inside it, so a selection inside it carries over.
    const focused =
      focusChainOf(root).slice(0, path.length).join() === path.join();
    return {
      global: fullscreen.global,
      tiling: {
        // A selection above it selects all of it.
        depth: focused
          ? Math.max(0, layer.depth - path.length)
          : focusChainOf(node).length,
        root: node,
      },
    };
  }
};

/**
 * `after`, a change to `before`, with the fullscreen it kept. See
 * {@link keptFrom}. A fullscreen `after` set itself is kept as is.
 */
export const fullscreenKept = (
  before: Workspace,
  after: Workspace,
): Workspace => {
  const was = before.fullscreen;
  const kept =
    was === undefined || after.fullscreen !== was
      ? after.fullscreen
      : fullscreenFrom(before, after, was);
  // The same object when nothing changed, so React skips re-rendering.
  return kept === after.fullscreen ? after : { ...after, fullscreen: kept };
};

/**
 * `was` of `before` as it stands in `after`, with the group a page is
 * fullscreen in. The group is fullscreen itself once the page's window goes.
 */
const fullscreenFrom = (
  before: Workspace,
  after: Workspace,
  was: Fullscreen,
): Fullscreen | undefined => {
  const kept = keptFrom(before, after, was);
  if (was.inGroup === undefined) {
    return kept;
  } else {
    const inGroup = keptFrom(before, after, was.inGroup);
    if (kept === undefined || inGroup === undefined) {
      return inGroup;
    } else {
      return inGroup === was.inGroup ? kept : { ...kept, inGroup };
    }
  }
};

/** A floating window dragged to a new corner of the desktop. */
export const floatMoved = (
  workspace: Workspace,
  id: string,
  x: number,
  y: number,
): Workspace => withFloat(workspace, id, (float) => movedTo(float, x, y));

/**
 * Removes the whole float containing `id` after it is dragged to another
 * screen. Focus moves to the front float, or to the tiling if none is left.
 */
export const floatLifted = (workspace: Workspace, id: string): Workspace => {
  const float = floatHolding(workspace, id);
  const floats = workspace.floats.filter((found) => found !== float);
  const focus = workspace.floatFocus;
  return {
    ...workspace,
    floatFocus:
      focus !== undefined && floatHolds(float, focus)
        ? focusIn(floats.at(-1))
        : focus,
    floats,
  };
};

/** Adds a float dragged in from another screen as the focused front float. */
export const floatLanded = (workspace: Workspace, float: Float): Workspace =>
  floatFocused(
    {
      ...workspace,
      floats: [...workspace.floats, floatedOver(workspace, float)],
    },
    focusedWindowIn(float.root),
  );

/** How much of a float's width has to show for the user to find and drag it. */
const GRIP = 100;

/**
 * Every float with too little of its title bar on a screen of `box`'s size to
 * drag, moved back onto it, with as much of the float as fits. The same object
 * when there is none.
 */
export const floatsKeptOn = (
  workspace: Workspace,
  { height, width }: Rect,
): Workspace => {
  const lost = (float: Float) =>
    float.x > width - Math.min(GRIP, float.width) ||
    float.y > height - TITLE_BAR;
  return workspace.floats.some(lost)
    ? {
        ...workspace,
        floats: workspace.floats.map((float) =>
          lost(float)
            ? movedTo(
                float,
                Math.max(0, Math.min(float.x, width - float.width)),
                Math.max(0, Math.min(float.y, height - float.height)),
              )
            : float,
        ),
      }
    : workspace;
};

/** A floating window resized by dragging a corner. */
export const floatSized = (
  workspace: Workspace,
  id: string,
  { height, width, x, y }: Rect,
): Workspace =>
  withFloat(workspace, id, (float) =>
    sizedTo(movedTo(float, x, y), width, height),
  );

/**
 * Focuses the node `held` names, tiled or floating, with commands on it, as
 * `focus parent` would select it.
 */
export const nodeHeld = (workspace: Workspace, held: NodeRef): Workspace => {
  const float = floatOn(workspace, held.id);
  if (float === undefined) {
    return {
      ...workspace,
      floatFocus: undefined,
      tiling: withCommandsOn(workspace.tiling, tiledNodeOf(workspace, held)),
    };
  } else {
    const node = nodeAt(float.root, pathToRef(float.root, held));
    return withFloat(
      floatFocused(workspace, focusedWindowIn(node)),
      held.id,
      (focused) => retiled(focused, (tiling) => withCommandsOn(tiling, node)),
    );
  }
};

/**
 * `after` with the `focus parent` selection `before` had, following its
 * windows as a fullscreen group does. As it is when `before` had none.
 */
export const selectionKept = (
  before: Workspace,
  after: Workspace,
): Workspace => {
  const was = commandedOn(before);
  const kept =
    was === undefined || was.up === 0
      ? undefined
      : keptFrom(before, after, was);
  return kept === undefined || kept.up === 0 ? after : nodeHeld(after, kept);
};

/**
 * {@link reached} for the window the node `held` names last focused, tiled or
 * floating. A selection already on or around that window stays.
 */
export const nodeReached = (workspace: Workspace, held: NodeRef): Workspace =>
  reached(
    workspace,
    focusedWindowIn(nodeIn(workspace, floatOn(workspace, held.id), held)),
  );

/**
 * A window or group dragged onto a window or its group and let go: onto its
 * `edge`, or its middle where that is `undefined` — see `tree/drop.ts`. Either
 * may be tiled or floating. Focus goes with the moved node, and a float it
 * lands in comes to the front. A float left empty goes.
 */
export const nodeDropped = (
  workspace: Workspace,
  moving: NodeRef,
  target: NodeRef,
  edge: Direction | undefined,
  beside: Beside = Beside.InStrip,
): Workspace => {
  const from = floatOn(workspace, moving.id);
  const to = floatOn(workspace, target.id);
  const node = nodeIn(workspace, from, moving);
  if (from === to) {
    return landedIn(
      inLayerOf(workspace, from, (tiling) =>
        droppedOn(tiling, moving, target, edge, beside),
      ),
      to,
      node,
    );
  } else {
    const { rest, selected } = nodeLifted(workspace, moving);
    return nodeArrived(rest, node, selected, target, edge, beside);
  }
};

/**
 * The node `moving` names, tiled or floating, taken out to drop elsewhere,
 * whether it was selected, and the workspace without it. A float left empty
 * goes.
 */
export const nodeLifted = (
  workspace: Workspace,
  moving: NodeRef,
): { node: LayoutNode; rest: Workspace; selected: boolean } => {
  const from = floatOn(workspace, moving.id);
  const root = rootOfLayer(workspace, from, moving);
  const path = pathToRef(root, moving);
  const rest = inLayerOf(workspace, from, () => removedAt(root, path));
  return {
    node: nodeAt(root, path),
    rest:
      from === undefined
        ? focusKept(rest)
        : {
            ...rest,
            floatFocus:
              rest.floatFocus !== undefined &&
              windowsOn(rest).includes(rest.floatFocus)
                ? rest.floatFocus
                : focusIn(rest.floats.at(-1)),
          },
    selected: selects(from ?? workspace.tiling, path),
  };
};

/**
 * `node`, dragged in from elsewhere, dropped on `target`'s `edge`, or its
 * middle when `edge` is `undefined` — see `arrivedOn`. The target may be tiled
 * or floating. A `selected` node stays selected.
 */
export const nodeArrived = (
  workspace: Workspace,
  node: LayoutNode,
  selected: boolean,
  target: NodeRef,
  edge: Direction | undefined,
  beside: Beside = Beside.InStrip,
): Workspace => {
  const to = floatOn(workspace, target.id);
  return landedIn(
    inLayerOf(workspace, to, (tiling) =>
      arrivedOn(tiling, node, selected, target, edge, beside),
    ),
    to,
    node,
  );
};

/**
 * A tiled window's `edge` dragged `by` pixels, on a workspace laid out in
 * `area`, and the pixels it did not go. See `tree/stretch.ts`.
 */
export const tiledStretched = (
  workspace: Workspace,
  id: string,
  edge: Direction,
  by: number,
  area: Rect,
): { rest: number; workspace: Workspace } => {
  const { rest, tiling } = stretched(
    workspace.tiling,
    id,
    edge,
    by,
    tiledAreaOf(area),
    INNER_GAP,
  );
  return { rest, workspace: { ...workspace, tiling } };
};

// Focuses a floating window. Clears any `focus parent` selection in the tiling
// and other floats. Moves the group's own focus to the window, unless it is
// already there, so hovering does not undo `focus parent`.
const floatFocused = (workspace: Workspace, id: string): Workspace => ({
  ...workspace,
  floatFocus: id,
  floats: workspace.floats.map((float) => {
    if (!floatHolds(float, id)) {
      return retiled(float, withCommandsOnWindow);
    } else if (workspace.floatFocus === id) {
      return float;
    } else {
      return retiled(float, (tiling) => withFocusOn(tiling, id));
    }
  }),
  tiling: withCommandsOnWindow(workspace.tiling),
});

/**
 * Focuses a tiled window, taking the keyboard from any float.
 *
 * Returns the same object when the window already has focus. Refocusing would
 * undo `focus parent`, and clicks, `focusApp` replies and reconfigures all
 * refocus the current window often.
 */
const focusedTiled = (workspace: Workspace, id: string): Workspace =>
  workspace.floatFocus === undefined && focusedIdOf(workspace.tiling) === id
    ? workspace
    : {
        ...workspace,
        floatFocus: undefined,
        floats: onWindows(workspace.floats),
        tiling: withFocusOn(workspace.tiling, id),
      };

// Routes a keyed command to the focused layer: the float's box when a whole
// float is selected, otherwise the tree it is in.
const reshaped = (
  workspace: Workspace,
  float: (float: Float) => Float,
  tiling: (tiling: Tiling) => Tiling,
): Workspace => {
  const floating = workspace.floatFocus;
  if (floating === undefined) {
    return { ...workspace, tiling: tiling(workspace.tiling) };
  } else {
    const box = floatHolding(workspace, floating);
    return box.depth === 0 || windowsIn(box.root).length === 1
      ? withFloat(workspace, floating, float)
      : inLayer(workspace, tiling);
  }
};

// Applies a tree command to the tiling or to the focused float's tree.
const inLayer = (
  workspace: Workspace,
  into: (tiling: Tiling) => Tiling,
): Workspace => {
  const floating = workspace.floatFocus;
  if (floating === undefined) {
    return { ...workspace, tiling: into(workspace.tiling) };
  } else {
    const changed = retiled(floatHolding(workspace, floating), into);
    return {
      ...withFloat(workspace, floating, () => changed),
      floatFocus: focusedWindowIn(changed.root),
    };
  }
};

// Clears every float's `focus parent` selection once the keyboard leaves them.
const onWindows = (floats: readonly Float[]): readonly Float[] =>
  floats.map((float) => retiled(float, withCommandsOnWindow));

const withFloat = (
  workspace: Workspace,
  id: string,
  into: (float: Float) => Float,
): Workspace => {
  const held = floatHolding(workspace, id);
  return {
    ...workspace,
    floats: workspace.floats.map((float) =>
      float === held ? into(float) : float,
    ),
  };
};

/**
 * The node commands target, in the float with the keyboard or else the
 * tiling. `undefined` on an empty workspace.
 */
const commandedOn = (workspace: Workspace): NodeRef | undefined => {
  const { floatFocus } = workspace;
  const { depth, root } =
    floatFocus === undefined
      ? workspace.tiling
      : floatHolding(workspace, floatFocus);
  return root === undefined
    ? undefined
    : {
        id: focusedWindowIn(root),
        up: focusChainOf(root).length - focusPathOf(root, depth).length,
      };
};

/** Whether `a` and `b` name one node, tiled or floating. */
const sameNode = (workspace: Workspace, a: NodeRef, b: NodeRef): boolean => {
  const root = rootHolding(workspace, a.id);
  return (
    root === rootHolding(workspace, b.id) &&
    pathToRef(root, a).join() === pathToRef(root, b).join()
  );
};

/** Whether `ref` still names a node, as its windows come and go. */
const names = (workspace: Workspace, ref: NodeRef): boolean =>
  holds(workspace, ref.id) && reaches(rootHolding(workspace, ref.id), ref);

/** The root of the tiling or float the window `id` is in. */
const rootHolding = (workspace: Workspace, id: string): LayoutNode => {
  const root = floatOn(workspace, id)?.root ?? workspace.tiling.root;
  if (root === undefined) {
    throw new Error(`workspace ${workspace.name}: no window ${id}`);
  } else {
    return root;
  }
};

/**
 * The node `was` of `before`, fullscreen or selected, as it stands in `after`.
 *
 * A window stays while it is on the workspace. A group keeps the
 * highest node over one of its windows that holds no window but its own and
 * any opened since, so it follows its windows through splits, moves and
 * closes. It ends with its last window.
 */
const keptFrom = <Node extends NodeRef>(
  before: Workspace,
  after: Workspace,
  was: Node,
): Node | undefined => {
  const present = windowsOn(after);
  if (was.up === 0) {
    return present.includes(was.id) ? was : undefined;
  } else {
    const root = rootHolding(before, was.id);
    const opened = present.filter((id) => !holds(before, id));
    const own = [...windowsIn(nodeAt(root, pathToRef(root, was))), ...opened];
    const left = own.filter((id) => present.includes(id));
    const anchor = left.includes(was.id) ? was.id : left[0];
    if (anchor === undefined) {
      return undefined;
    } else {
      const up = ownedAbove(rootHolding(after, anchor), anchor, left);
      return anchor === was.id && up === was.up
        ? was
        : { ...was, id: anchor, up };
    }
  }
};

/**
 * How many levels above window `id` the highest node is that holds only
 * windows in `own`.
 */
const ownedAbove = (
  root: LayoutNode,
  id: string,
  own: readonly string[],
): number => {
  const path = pathTo(root, id);
  if (path === undefined) {
    throw new Error(`layout tree: no window ${id}`);
  } else {
    // The window itself when no container qualifies.
    const top =
      [...path.keys()].find((length) =>
        windowsIn(nodeAt(root, path.slice(0, length))).every((inside) =>
          own.includes(inside),
        ),
      ) ?? path.length;
    return path.length - top;
  }
};

/** The box the window `id` floats in. Throws for a window that is tiled. */
const floatHolding = (workspace: Workspace, id: string): Float => {
  const float = floatOn(workspace, id);
  if (float === undefined) {
    throw new Error(`workspace: window ${id} is not floating`);
  } else {
    return float;
  }
};

/** The float without the window `id`, or `undefined` when it held no other. */
const floatWithout = (float: Float, id: string): Float | undefined => {
  const { depth, root } = removed(float, id);
  return root === undefined ? undefined : { ...float, depth, root };
};

/** The window a float's own focus is on, or `undefined` for no float. */
const focusIn = (float: Float | undefined): string | undefined =>
  float === undefined ? undefined : focusedWindowIn(float.root);

/** The tiled node `ref` names. Throws if it is not tiled here. */
const tiledNodeOf = (workspace: Workspace, ref: NodeRef): LayoutNode => {
  const root = tiledRootOf(workspace, ref);
  return nodeAt(root, pathToRef(root, ref));
};

const tiledRootOf = (workspace: Workspace, ref: NodeRef): LayoutNode => {
  const { root } = workspace.tiling;
  if (root === undefined) {
    throw new Error(`workspace ${workspace.name}: nothing tiled at ${ref.id}`);
  } else {
    return root;
  }
};

/**
 * The workspace with `into` applied to the tiling, or to `float`'s tree. A
 * float `into` empties goes.
 */
const inLayerOf = (
  workspace: Workspace,
  float: Float | undefined,
  into: (tiling: Tiling) => Tiling,
): Workspace => {
  if (float === undefined) {
    return { ...workspace, tiling: into(workspace.tiling) };
  } else {
    const { depth, root } = into(float);
    return {
      ...workspace,
      floats: workspace.floats.flatMap((found) => {
        if (found === float) {
          return root === undefined ? [] : [{ ...float, depth, root }];
        } else {
          return [found];
        }
      }),
    };
  }
};

/** The tiling's root, or `float`'s. Throws for an empty tiling. */
const rootOfLayer = (
  workspace: Workspace,
  float: Float | undefined,
  ref: NodeRef,
): LayoutNode => float?.root ?? tiledRootOf(workspace, ref);

/** The node `ref` names in the tiling or in `float`. */
const nodeIn = (
  workspace: Workspace,
  float: Float | undefined,
  ref: NodeRef,
): LayoutNode => {
  const root = rootOfLayer(workspace, float, ref);
  return nodeAt(root, pathToRef(root, ref));
};

/**
 * Gives the keyboard to `node`, just dropped in the tiling or in the float
 * that was `float`, which comes to the front.
 */
const landedIn = (
  workspace: Workspace,
  float: Float | undefined,
  node: LayoutNode,
): Workspace => {
  const id = focusedWindowIn(node);
  return float === undefined
    ? {
        ...workspace,
        floatFocus: undefined,
        floats: onWindows(workspace.floats),
      }
    : reached(workspace, id);
};
