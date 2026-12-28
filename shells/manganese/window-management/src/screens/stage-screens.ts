// The per-screen data the stage draws: the screen's rectangles, its workspace
// and where that workspace's windows go.

import { TOP_BAR } from "@domicile-desktop/manganese-bar/TopBar";
import type { Display } from "@domicile-desktop/sdk-component-library/display-source";
import type { Float } from "../floating/float";
import { onScreen } from "../floating/float";
import type { Geometry, Screenful } from "../placement";
import { placementsOf } from "../placement";
import type { Rect } from "../rect";
import { NodeKind, windowsIn } from "../tree/node";
import type { WindowState } from "../window-state";
import type { Workspace } from "../workspace";
import { fullscreenOn } from "../workspace";
import type { ScreenBoxes } from "./desk-place";
import { sharedWith } from "./structural-sharing";

/** One screen, as the stage draws windows on it. */
export type StageScreen = {
  /** The workspace shown; switches are detected against it. */
  current: string;
  /**
   * The boxes of its floating windows (each holding a window or a group), in
   * page pixels. Floats store positions in their own screen's coordinates, and
   * moves and resizes are converted back.
   */
  floats: readonly Float[];
  /**
   * The fullscreen window or group: whether it is a group, and every window
   * in it. `undefined` if none.
   */
  fullscreen: { group: boolean; windows: readonly string[] } | undefined;
  geometry: Geometry;
  /** The layout of every window on it, and the tabs of any container. */
  screenful: Screenful;
};

/** Screens already laid out. */
export type LaidOut = {
  /**
   * By desk, then the workspace shown, then screen name and the floats under
   * the screen's (see `floatsUnder`). By desk because every screen's geometry
   * depends on every display.
   */
  byDesk: WeakMap<
    readonly Display[],
    WeakMap<Workspace, Map<string, StageScreen>>
  >;
  /**
   * The last screen laid out on each display of the desk, which the next
   * shares with.
   */
  last: Map<string, StageScreen>;
};

/**
 * Every screen the desktop state has, one render after the host describes it. A
 * screen drawn before the state reducer runs would have no workspace.
 *
 * A screen whose workspace is unchanged comes from `laidOut`, the same object
 * as before, so the stage redraws only the screens that changed. A screen laid
 * out again keeps every part equal to the display's last screen, so a focus
 * change or a float drag redraws only the windows whose placement changed.
 */
export const stageScreensOf = (
  {
    focused,
    screens,
    workspaces,
  }: Pick<WindowState, "focused" | "screens" | "workspaces">,
  desk: readonly Display[],
  laidOut: LaidOut,
): readonly StageScreen[] => {
  const shown = new Map(screens.map(({ current, name }) => [name, current]));
  const named = new Map(workspaces.map((found) => [found.name, found]));
  const showing = desk.flatMap((display) => {
    const current = shown.get(display.name);
    const workspace = current === undefined ? undefined : named.get(current);
    if (current === undefined) {
      return [];
    } else if (workspace === undefined) {
      throw new Error(`shell: no workspace ${current}`);
    } else {
      return [{ display, workspace }];
    }
  });
  // A display gone may never return: a dock names each anew at every plug.
  for (const name of laidOut.last.keys()) {
    if (!desk.some((display) => display.name === name)) {
      laidOut.last.delete(name);
    }
  }
  return showing.map(({ display, workspace }, at) =>
    stageScreenOn(
      display,
      desk,
      workspace,
      floatsUnder(showing, at, focused),
      laidOut,
    ),
  );
};

/**
 * Every window fullscreen by itself, on a hidden workspace too: a page told
 * its window left fullscreen leaves it as well.
 */
export const fullscreenAlone = (
  workspaces: readonly Workspace[],
): ReadonlySet<string> =>
  new Set(
    workspaces
      .map(fullscreenOf)
      .flatMap((full) =>
        full === undefined || full.group ? [] : full.windows,
      ),
  );

/** Each of `screens`' boxes, by name. */
export const screenBoxesOf = (screens: readonly StageScreen[]): ScreenBoxes =>
  Object.fromEntries(
    screens.map(({ geometry: { name, screen } }) => [name, screen]),
  );

/** Each of `screens`' workspaces' boxes, by the screen's name. */
export const workspaceBoxesOf = (
  screens: readonly StageScreen[],
): ScreenBoxes =>
  Object.fromEntries(
    screens.map(({ geometry: { name, workspace } }) => [name, workspace]),
  );

/**
 * How many floats the other screens stack under the floats of screen `at`.
 *
 * The screen with the keyboard stacks over every other, so a float dragged
 * across an edge covers the next screen's floats. The others stack in desk
 * order.
 */
const floatsUnder = (
  showing: readonly { display: Display; workspace: Workspace }[],
  at: number,
  focused: string,
): number => {
  const onTop = showing[at]?.display.name === focused;
  return showing
    .filter(
      ({ display }, other) =>
        other !== at && display.name !== focused && (onTop || other < at),
    )
    .reduce((sum, { workspace }) => sum + workspace.floats.length, 0);
};

/** Screen `display` showing `workspace`, from `laidOut` when it has it. */
const stageScreenOn = (
  display: Display,
  desk: readonly Display[],
  workspace: Workspace,
  below: number,
  laidOut: LaidOut,
): StageScreen => {
  const onDesk =
    laidOut.byDesk.get(desk) ??
    new WeakMap<Workspace, Map<string, StageScreen>>();
  const byScreen = onDesk.get(workspace) ?? new Map<string, StageScreen>();
  const key = `${display.name}/${below}`;
  const found = byScreen.get(key);
  if (found === undefined) {
    const geometry = geometryOf(display, desk);
    const screen = sharedWith(laidOut.last.get(display.name), {
      current: workspace.name,
      floats: workspace.floats.map((float) => onScreen(float, geometry.screen)),
      fullscreen: fullscreenOf(workspace),
      geometry,
      screenful: placementsOf(workspace, geometry, below),
    });
    // A cache, so mutated in place.
    laidOut.byDesk.set(desk, onDesk.set(workspace, byScreen.set(key, screen)));
    laidOut.last.set(display.name, screen);
    return screen;
  } else {
    return found;
  }
};

const fullscreenOf = (workspace: Workspace): StageScreen["fullscreen"] => {
  const full = fullscreenOn(workspace);
  return full?.tiling.root === undefined
    ? undefined
    : {
        group: full.tiling.root.kind === NodeKind.Container,
        windows: windowsIn(full.tiling.root),
      };
};

/**
 * The rectangles a window can fill on a screen: the workspace (screen minus the
 * bar), `fullscreen` (the whole screen) and `fullscreen global` (every screen).
 */
const geometryOf = (display: Display, desk: readonly Display[]): Geometry => {
  const screen = rectOf(display);
  return {
    desktop: boundingBox(desk),
    name: display.name,
    screen,
    workspace: {
      ...screen,
      height: screen.height - TOP_BAR,
      y: screen.y + TOP_BAR,
    },
  };
};

const rectOf = (display: Display): Rect => ({
  height: display.size[1],
  width: display.size[0],
  x: display.position[0],
  y: display.position[1],
});

/** The union of every screen, which `fullscreen global` fills. */
const boundingBox = (desk: readonly Display[]): Rect => {
  const rects = desk.map((display) => rectOf(display));
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  return {
    height: Math.max(...rects.map((rect) => rect.y + rect.height)) - y,
    width: Math.max(...rects.map((rect) => rect.x + rect.width)) - x,
    x,
    y,
  };
};
