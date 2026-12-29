// The desktop's window state and the pure reducer that updates it.
//
// Windows, workspaces, screens and the binding mode change together, so they
// share one state. `useWindows` feeds host events and keystrokes into it.
//
// Most actions are sway commands parsed by `keyboard/command.ts`, and most
// reducer arms delegate to `workspace.ts`. See
// `shells/manganese/window-management/docs/WINDOW-MANAGEMENT.md`.

import type { CursorShape } from "@domicile-desktop/sdk/cursor-shape";
import type { BrowserWindow as ListedBrowserWindow } from "@domicile-desktop/sdk/desktop/browser";
import type { InhibitorAction } from "@domicile-desktop/sdk/inhibitor-action";
import type { KeymapChoice } from "@domicile-desktop/sdk/keymap-choice";
import { AddressBarChange } from "./address-bar-change";
import type { Direction, Stretch } from "./direction";
import { Axis, axisOf } from "./direction";
import type { Float } from "./floating/float";
import {
  floatCenteredFor,
  floatHolds,
  limitedTo,
  movedTo,
  sizeAround,
  sizeAroundPage,
  sizedTo,
} from "./floating/float";
import type { MediaKey } from "./keyboard/media-key";
import { treeLoaded } from "./load-tree";
import type { Popup } from "./popup";
import type { ClosedWindow, Reopening, Slot } from "./recently-closed";
import {
  ClosedKind,
  closedWindowOf,
  passedOver,
  remembered,
  reopenedIn,
} from "./recently-closed";
import type { Rect } from "./rect";
import type { SavedTree } from "./saved-tree";
import { readingOrder } from "./screens/reading-order";
import type { PlacedScreen } from "./screens/screen-toward";
import { screenToward } from "./screens/screen-toward";
import { Beside } from "./tree/drop";
import type { HeldTabs } from "./tree/frames";
import type { Layout } from "./tree/node";
import { windowsIn } from "./tree/node";
import type { NodeRef } from "./tree/path";
import { pathTo, reaches } from "./tree/path";
import type { ClientWindow, ShellWindow, SizeLimit } from "./window";
import {
  appWindowId,
  browserIdOf,
  browserWindowId,
  ShellWindow as Window,
  WindowKind,
} from "./window";
import type { Workspace } from "./workspace";
import {
  childFocused,
  closed,
  commandedWindowsOn,
  containerLaidOut,
  containerSplit,
  emptyWorkspace,
  enteredBy,
  floatLanded,
  floatLifted,
  floatMoved,
  floatOn,
  floatSized,
  floatsKeptOn,
  floatToggled,
  focusedOn,
  focusLeaves,
  focusStepped,
  fullscreenKept,
  fullscreenToggled,
  groupedOn,
  hiding,
  holds,
  modeToggled,
  nodeArrived,
  nodeDropped,
  nodeFullscreenToggled,
  nodeHeld,
  nodeLifted,
  nodeReached,
  nodeTiledIn,
  opened,
  openedCentered,
  openedFloating,
  pageFullscreened,
  parentFocused,
  picked,
  pointedOn,
  pushedOffBy,
  pushedOnBy,
  reached,
  selectionKept,
  sentOff,
  sentTo,
  shown,
  splitFlipped,
  tabSplitOut,
  tabSubgrouped,
  tiledStretched,
  uncovered,
  windowFloatToggled,
  windowGrown,
  windowMoved,
  windowsOn,
  windowsUnder,
} from "./workspace";

/**
 * The workspace names the config binds keys to.
 *
 * All ten always exist, unlike sway's. The bar only lists non-empty ones, so
 * the user sees the same thing.
 */
export const WORKSPACES: readonly string[] = [
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
];

/**
 * The screen name used before the host describes any screens.
 *
 * No real display has this name, so nothing draws it. It gives windows that
 * open before the first description somewhere to live.
 */
export const UNDESCRIBED_SCREEN = "";

/** The empty box for {@link UNDESCRIBED_SCREEN}. */
const NOWHERE: Rect = { height: 0, width: 0, x: 0, y: 0 };

/** One screen of the desk, and the workspace it is showing. */
export type DeskScreen = PlacedScreen & {
  /** The workspace shown on it. No two screens show the same one. */
  current: string;
};

/** What a screen had when it was unplugged. */
type UnpluggedScreen = {
  name: string;
  /** The workspace shown on it. */
  current: string;
  /** Every workspace that belonged to it, with {@link current}. */
  workspaces: readonly string[];
};

export type WindowState = {
  /**
   * The desk's screens, in order, and the workspace each shows. Never empty
   * (see {@link UNDESCRIBED_SCREEN}).
   *
   * As in sway, selecting a workspace already on screen moves the keyboard
   * there. No two screens may show the same workspace: embedding a window
   * twice takes the first embedding's pixels away.
   */
  screens: readonly DeskScreen[];
  /**
   * The screen with the keyboard, where windows open and keyed commands act.
   */
  focused: string;
  /**
   * The screen each workspace belongs to, whose bar lists it.
   *
   * As with sway's outputs, selecting a workspace shows it on its home
   * screen. A hidden workspace keeps its last screen, or moves to the focused
   * screen if that one is gone. An empty hidden workspace has no home, so it
   * opens on the focused screen next time.
   */
  homes: Readonly<Partial<Record<string, string>>>;
  /** What each screen unplugged had, by name, for it to get back. */
  unplugged: Readonly<Partial<Record<string, UnpluggedScreen>>>;
  /**
   * The floating window being dragged, or `undefined`.
   *
   * Kept here because it styles the window, and because releasing the
   * modifier mid-drag must not drop it.
   */
  draggingId: string | undefined;
  /**
   * How many pixels past its limit the pointer has dragged a tiled edge, by
   * the edge's axis. The edge waits there until the pointer is back.
   */
  edgeRest: Readonly<Record<Axis, number>>;
  /**
   * The app with compositor keyboard focus, or `undefined` when the chrome
   * has it.
   *
   * Can differ from the shell's focused window, for example after a click.
   */
  focusedId: string | undefined;
  /**
   * Whether the replay to a newly bound page has ended.
   *
   * The compositor's first word about the keyboard ends it and says where the
   * user was typing, so the shell follows it. That holds when it names the
   * chrome too, as on a fresh session. Later reports answer the shell's own
   * asks. Following one that lands late would undo a newer choice, such as a
   * window opened from the launcher or a workspace switched to.
   */
  replayed: boolean;
  /**
   * Whether the launcher is open.
   *
   * Kept here because key commands open it and launches close it.
   */
  launcherOpen: boolean;
  /**
   * What the launcher's box starts with, such as `!t ` to pick an open page,
   * or `""`. Kept while it closes, so its box holds still.
   */
  launcherLine: string;
  /**
   * Where the next browser window opens: beside the tab a page's text, link
   * or image was dropped on (`TabDropped`). `undefined` opens it beside the
   * focus.
   */
  newTabAt: { target: NodeRef; edge: Direction } | undefined;
  /**
   * The workspace the overview's keys are on, or `undefined` for the shown
   * one. Kept here because `focus` and `move` commands step it.
   */
  overviewAim: string | undefined;
  /**
   * Which card each overview tile shows, by tile name, or the tile's own
   * when missing. Swaps trade them, so a card follows its windows. Never
   * dealt afresh: every card looks alike, and a reset would slide cards
   * still drawn. Kept here because the overview's keys swap workspaces.
   */
  overviewCards: Readonly<Record<string, string>>;
  /**
   * Whether the overview, each screen's workspaces at once, is open.
   * Kept here because key commands and gestures open it.
   */
  overviewOpen: boolean;
  /**
   * Whether the clipboard history is open. Kept here because key commands
   * open it.
   */
  clipboardOpen: boolean;
  /**
   * The binding mode: `default`, or one the config declares such as `resize`.
   *
   * Shared across the desk because consecutive keys can land on different
   * monitors' pages. Each page passes it to the SDK.
   */
  mode: string;
  /**
   * The workspace each agent chose as its own, by seat id
   * (`DomicileSeat.id`): the windows it opens open there.
   */
  agentWorkspaces: Readonly<Partial<Record<string, string>>>;
  /**
   * The agents, by seat id, whose windows open beside the user's wherever
   * they are, rather than on a workspace of the agent's own.
   */
  agentsWithUser: readonly string[];
  /**
   * The workspace the keyboard was on before this one, for
   * `workspaceAutoBackAndForth`. See `leftNoted`.
   */
  previous: string | undefined;
  /**
   * Client popups such as menus and tooltips, oldest first. See `popup.ts`.
   */
  popups: readonly Popup[];
  /**
   * The browser window `browser pick` last ran on, with a count so each run
   * is told from the one before. The window turns its pick mode on or off.
   */
  pickAsk: PickAsk | undefined;
  /**
   * The browser window a tab's menu last reloaded, with a count so each time
   * is told from the one before. The window reloads its page.
   */
  reloadAsk: PickAsk | undefined;
  /**
   * How many commands keys have run, and focus requests granted.
   *
   * `usePointerWarp` moves the pointer after each one. A counter lets each
   * monitor tell new presses from ones it has handled.
   */
  pressed: number;
  /**
   * The open windows that have had the focus, latest first, over every
   * workspace. The launcher lists windows in this order.
   */
  recent: readonly string[];
  /** The scratchpad windows, next to show first. */
  scratchpad: readonly string[];
  /**
   * The windows closed lately, newest first, for `reopen`. See
   * `recently-closed.ts`.
   */
  closed: readonly ClosedWindow[];
  /**
   * The windows `reopen` brought back that have yet to open, to put back
   * where they closed from when they do.
   */
  reopening: readonly Reopening[];
  /**
   * The windows of apps that run in the background, such as an inbox's. Each
   * opens hidden, shows when it asks to be in front, and hides when closed,
   * so its page keeps running.
   */
  background: readonly string[];
  windows: readonly ShellWindow[];
  workspaces: readonly Workspace[];
};

/** See {@link WindowState.pickAsk} and {@link WindowState.reloadAsk}. */
export type PickAsk = { count: number; id: string };

/** The initial state: no windows open. */
export const NO_WINDOWS: WindowState = {
  agentsWithUser: [],
  agentWorkspaces: {},
  background: [],
  clipboardOpen: false,
  closed: [],
  draggingId: undefined,
  edgeRest: { [Axis.Horizontal]: 0, [Axis.Vertical]: 0 },
  focused: UNDESCRIBED_SCREEN,
  focusedId: undefined,
  homes: { "1": UNDESCRIBED_SCREEN },
  launcherLine: "",
  launcherOpen: false,
  mode: "default",
  newTabAt: undefined,
  overviewAim: undefined,
  overviewCards: {},
  overviewOpen: false,
  pickAsk: undefined,
  popups: [],
  pressed: 0,
  previous: undefined,
  recent: [],
  reloadAsk: undefined,
  reopening: [],
  replayed: false,
  scratchpad: [],
  screens: [{ box: NOWHERE, current: "1", name: UNDESCRIBED_SCREEN }],
  unplugged: {},
  windows: [],
  workspaces: WORKSPACES.map((name) => emptyWorkspace(name)),
};

/**
 * The workspace `screen` is showing. Throws for an unknown screen, which is a
 * wiring bug.
 */
export const workspaceOn = (state: WindowState, screen: string): Workspace =>
  workspaceNamed(state, currentOn(state, screen));

/** The workspace with the keyboard, which keyed commands act on. */
export const workspaceHere = (state: WindowState): Workspace =>
  workspaceOn(state, state.focused);

/** The workspace `screen` is showing. */
export const currentOn = (state: WindowState, screen: string): string =>
  screenNamed(state, screen).current;

/** The workspace on the focused screen. */
export const currentHere = (state: WindowState): string =>
  currentOn(state, state.focused);

/** The focused screen's box on the desk. */
const screenHere = (state: WindowState): Rect =>
  screenNamed(state, state.focused).box;

/** The screen called `name`. Throws for an unknown screen. */
const screenNamed = (state: WindowState, name: string): DeskScreen => {
  const found = state.screens.find((screen) => screen.name === name);
  if (found === undefined) {
    throw new Error(`shell: no screen ${name}`);
  } else {
    return found;
  }
};

/** The screen showing `workspace`, or `undefined` while none is. */
export const screenShowing = (
  state: Pick<WindowState, "screens">,
  workspace: string,
): string | undefined =>
  state.screens.find(({ current }) => current === workspace)?.name;

/** The workspaces `screen`'s bar lists, in order. */
export const workspacesOn = (
  { homes }: Pick<WindowState, "homes">,
  screen: string,
): readonly string[] => WORKSPACES.filter((name) => homes[name] === screen);

/** A window's title, as a workspace's card in the bar lists it. */
export type ListedTitle = {
  /** The window's id. */
  id: string;
  /**
   * Whether it is a private browser window's, which an agent's screenshot
   * blacks out.
   */
  isPrivate: boolean;
  title: string;
};

/**
 * The titles of each workspace's windows, by workspace name: the tiled ones,
 * then the floating ones, as {@link windowsOn} orders them. A workspace's
 * card in the bar lists them.
 */
export const titlesByWorkspace = (
  state: Pick<WindowState, "windows" | "workspaces">,
): Readonly<Partial<Record<string, readonly ListedTitle[]>>> =>
  Object.fromEntries(
    state.workspaces.map((workspace) => [
      workspace.name,
      windowsOn(workspace).flatMap((id) => {
        const window = state.windows.find((found) => found.id === id);
        return window === undefined ? [] : [listedTitle(window)];
      }),
    ]),
  );

/** `window`'s title, as a workspace's card lists it. */
const listedTitle = (window: ShellWindow): ListedTitle => ({
  id: window.id,
  isPrivate: window.kind === WindowKind.Browser && window.isPrivate,
  title: window.title,
});

/** The workspace called `name`. Throws for an unknown name. */
export const workspaceNamed = (
  state: Pick<WindowState, "workspaces">,
  name: string,
): Workspace => {
  const workspace = state.workspaces.find((found) => found.name === name);
  if (workspace === undefined) {
    throw new Error(`shell: no workspace ${name}`);
  } else {
    return workspace;
  }
};

/** The workspace the window `id` is on, or `undefined` for a hidden one. */
export const workspaceHolding = (
  state: Pick<WindowState, "workspaces">,
  id: string,
): Workspace | undefined =>
  state.workspaces.find((workspace) => holds(workspace, id));

/**
 * The window on a workspace that seats and a command's `--window` name `name`:
 * a client's by its app id, or a browser window's by the engine's id for it.
 * `undefined` when no workspace holds one, as in the scratchpad.
 */
export const windowNamed = (
  state: Pick<WindowState, "workspaces">,
  name: string,
): string | undefined =>
  [appWindowId(name), browserWindowId(name)].find(
    (id) => workspaceHolding(state, id) !== undefined,
  );

/**
 * The screen showing the client `appId`'s window, or `undefined` while none
 * is.
 */
export const screenOfApp = (
  state: Pick<WindowState, "screens" | "workspaces">,
  appId: string,
): string | undefined => {
  const workspace = workspaceHolding(state, appWindowId(appId));
  return workspace === undefined
    ? undefined
    : screenShowing(state, workspace.name);
};

/**
 * The screen window `id`'s workspace belongs to: the one showing it, or else
 * its home. `undefined` for a window on no workspace.
 */
export const screenHolding = (
  state: Pick<WindowState, "homes" | "screens" | "workspaces">,
  id: string,
): string | undefined => {
  const workspace = workspaceHolding(state, id);
  return workspace === undefined
    ? undefined
    : (screenShowing(state, workspace.name) ?? state.homes[workspace.name]);
};

/** The focused window, or `undefined` on an empty workspace. */
export const activeIdOf = (state: WindowState): string | undefined =>
  focusedOn(workspaceHere(state));

/** The windows `kill` closes: every window in the node commands target. */
export const killedIdsOf = (state: WindowState): readonly string[] =>
  commandedWindowsOn(workspaceHere(state));

/**
 * The windows shown as closed, though their pages keep running: background
 * windows off every workspace and the scratchpad (see
 * {@link WindowState.background}), and the windows their apps hid.
 */
export const shutIdsOf = (state: WindowState): readonly string[] => [
  ...state.background.filter(
    (id) =>
      workspaceHolding(state, id) === undefined &&
      !state.scratchpad.includes(id),
  ),
  ...state.windows.flatMap((window) =>
    window.kind === WindowKind.Browser && window.isHidden ? [window.id] : [],
  ),
];

/** The engine's ids of the windows {@link shutIdsOf} names. */
export const closedBrowsersOf = (state: WindowState): readonly string[] =>
  shutIdsOf(state).map(engineIdOf);

/**
 * Of `ids`, the windows a close request closes: all but a background app's,
 * which hide instead. See {@link WindowState.background}.
 */
export const closedIdsOf = (
  state: WindowState,
  ids: readonly string[],
): readonly string[] => ids.filter((id) => !state.background.includes(id));

/** Every window in the group `group` names. Throws for one no workspace holds. */
export const windowsInGroup = (
  state: WindowState,
  group: NodeRef,
): readonly string[] => {
  const workspace = workspaceHolding(state, group.id);
  if (workspace === undefined) {
    throw new Error(`windows: no workspace holds group ${group.id}`);
  } else {
    return windowsUnder(workspace, group);
  }
};

/** The window `id`, or `undefined` for one that has closed. */
export const windowOf = (
  state: WindowState,
  id: string,
): ShellWindow | undefined => state.windows.find((window) => window.id === id);

/** Whether the active window is a private browser window. */
export const activeIsPrivate = (state: WindowState): boolean => {
  const id = activeIdOf(state);
  const active = id === undefined ? undefined : windowOf(state, id);
  return active?.kind === WindowKind.Browser && active.isPrivate;
};

export enum WindowActionKind {
  AddressBarSwitched,
  AgentStaysWithUser,
  AgentWorkspaceChosen,
  AppAppeared,
  AppAppearedFloating,
  AppClosed,
  AppCursorChanged,
  AppDesktopIdChanged,
  AppFrameSynced,
  AppMaxSize,
  AppMinSize,
  AppTitled,
  AppLaunched,
  BrowserDescribed,
  BrowserIconChanged,
  BrowserOpened,
  BrowserUrgent,
  BrowserWindowsListed,
  ChildFocused,
  ClipboardDismissed,
  ClipboardSearched,
  ClipboardToggled,
  ContainerSplit,
  DeskLocked,
  DictationStarted,
  DictationStopped,
  FileOpened,
  FloatToggled,
  FocusChanged,
  FocusRequested,
  FocusStepped,
  FullscreenToggled,
  GroupClosed,
  GroupDroppedOn,
  GroupDroppedOnScreen,
  GroupFloated,
  GroupFullscreened,
  GroupGrabbed,
  GrownToFit,
  HintsToggled,
  IdleInhibitorToggled,
  KeymapSelected,
  KeyPressed,
  LauncherDismissed,
  LauncherToggled,
  LauncherWindowPicked,
  LayerLowered,
  LayerRaised,
  LayoutSet,
  MediaKeyPressed,
  ModeSet,
  ModeSwapped,
  NewTabRun,
  NewTabPressed,
  LoginFillToggled,
  NightLightToggled,
  NotificationsCleared,
  NotificationsToggled,
  OverviewAimed,
  OverviewDismissed,
  OverviewPicked,
  OverviewShown,
  OverviewToggled,
  OverviewWindowPicked,
  PageFullscreened,
  PagePickToggled,
  ParentFocused,
  PopupPlaced,
  ReopenExpired,
  ReopenStarted,
  ReopenTaken,
  ScratchpadBrought,
  ScratchpadDismissed,
  ScratchpadHidden,
  ScratchpadShown,
  ScreenHovered,
  ScreenshotTaken,
  ScreensDescribed,
  ShortcutsInhibitorSwitched,
  SplitToggled,
  TabDropped,
  TabDuplicated,
  TabReloaded,
  TabStripLeft,
  TabSubgrouped,
  TerminalOpened,
  TourStarted,
  TreeLoaded,
  VirtualMonitorAdded,
  VirtualMonitorRemoved,
  WindowActedOn,
  WindowBarPressed,
  WindowClosed,
  WindowDropped,
  WindowDroppedOn,
  WindowDroppedOnScreen,
  WindowFloated,
  WindowFullscreened,
  WindowGrabbed,
  WindowGrown,
  WindowHovered,
  WindowKilled,
  WindowMoved,
  WindowMovedToWorkspace,
  WindowReopened,
  WindowResized,
  WindowSelected,
  WindowSentToScratchpad,
  WindowSentToWorkspace,
  WindowStepped,
  WindowStretched,
  WorkspaceSelected,
  WorkspacesSwapped,
  WorkspaceStepped,
}

export const WindowAction = {
  /**
   * `address-bar toggle|show|hide`: show or hide the focused browser
   * window's address bar on the same page.
   */
  AddressBarSwitched: (change: AddressBarChange) => ({
    change,
    kind: WindowActionKind.AddressBarSwitched as const,
  }),

  /**
   * Agent `agent` (a seat id) asked for the windows it opens to open beside
   * the user's, wherever they are (`withUser`), or back on a workspace of its
   * own.
   */
  AgentStaysWithUser: (agent: string, withUser: boolean) => ({
    agent,
    kind: WindowActionKind.AgentStaysWithUser as const,
    withUser,
  }),

  /**
   * Agent `agent` (a seat id) chose workspace `name` as its own: the windows
   * it opens open there, and the user's screens stay as they are.
   */
  AgentWorkspaceChosen: (agent: string, name: string) => ({
    agent,
    kind: WindowActionKind.AgentWorkspaceChosen as const,
    name,
  }),

  /**
   * The host announced a Wayland client, a dialog for client `opener` if
   * given. `agent` is the seat holding it: an agent opened it, so it opens
   * on the agent's workspace, or without taking the user's focus.
   */
  AppAppeared: (
    appId: string,
    title: string | undefined,
    opener: string | undefined = undefined,
    agent: string | undefined = undefined,
  ) => ({
    agent,
    appId,
    kind: WindowActionKind.AppAppeared as const,
    opener,
    title,
  }),

  /**
   * The host announced a Wayland client that opens floating, at the `size` it
   * drew. `bare` drops the title bar for a client that draws its own frame.
   * `opener` is the client it is a dialog for, if any. `agent` is as for
   * {@link WindowAction.AppAppeared}.
   */
  AppAppearedFloating: (
    appId: string,
    title: string | undefined,
    size: readonly [width: number, height: number],
    bare: boolean,
    opener: string | undefined = undefined,
    agent: string | undefined = undefined,
  ) => ({
    agent,
    appId,
    bare,
    kind: WindowActionKind.AppAppearedFloating as const,
    opener,
    size,
    title,
  }),

  /** The host says the client is gone. */
  AppClosed: (appId: string) => ({
    appId,
    kind: WindowActionKind.AppClosed as const,
  }),

  /**
   * The client asked for a cursor to be shown over its window: a shape, or
   * `image`, the CSS cursor for one it drew itself.
   */
  AppCursorChanged: (
    appId: string,
    cursor: CursorShape,
    image?: string | undefined,
  ) => ({
    appId,
    cursor,
    image,
    kind: WindowActionKind.AppCursorChanged as const,
  }),

  /**
   * The client named its desktop entry (`set_app_id`), which the shell draws
   * its icon from.
   */
  AppDesktopIdChanged: (appId: string, desktopId: string) => ({
    appId,
    desktopId,
    kind: WindowActionKind.AppDesktopIdChanged as const,
  }),

  /**
   * The compositor synced a frame of the client's window, which its `<app>`
   * shows from the same render.
   */
  AppFrameSynced: (appId: string, frame: number) => ({
    appId,
    frame,
    kind: WindowActionKind.AppFrameSynced as const,
  }),

  /**
   * The user picked an application in the launcher. The compositor runs
   * `command`; the reducer only closes the launcher.
   */
  AppLaunched: (command: readonly string[]) => ({
    command,
    kind: WindowActionKind.AppLaunched as const,
  }),

  /** The client said the largest it will draw its window. */
  AppMaxSize: (appId: string, size: SizeLimit) => ({
    appId,
    kind: WindowActionKind.AppMaxSize as const,
    size,
  }),

  /** The client said the smallest it will draw its window. */
  AppMinSize: (appId: string, size: SizeLimit) => ({
    appId,
    kind: WindowActionKind.AppMinSize as const,
    size,
  }),

  /**
   * The client set or cleared its window title.
   *
   * Separate from {@link WindowAction.AppAppeared} because `set_title` comes
   * after creation and repeats on every change.
   */
  AppTitled: (appId: string, title: string | undefined) => ({
    appId,
    kind: WindowActionKind.AppTitled as const,
    title,
  }),

  /**
   * The view of the engine's browser window `windowId` reported its page's
   * description, `""` for none.
   */
  BrowserDescribed: (windowId: string, description: string) => ({
    description,
    kind: WindowActionKind.BrowserDescribed as const,
    windowId,
  }),

  /**
   * The view of the engine's browser window `windowId` reported its page's
   * icon URL, `""` for none.
   */
  BrowserIconChanged: (windowId: string, icon: string) => ({
    icon,
    kind: WindowActionKind.BrowserIconChanged as const,
    windowId,
  }),

  /**
   * The user opened a browser window at `src`, private or not, in browser
   * profile `profile` or with none its site's. `useWindows` asks the engine,
   * and the window arrives in the next
   * {@link WindowAction.BrowserWindowsListed}.
   */
  BrowserOpened: (src: string, isPrivate: boolean, profile?: string) => ({
    isPrivate,
    kind: WindowActionKind.BrowserOpened as const,
    profile,
    src,
  }),

  /**
   * The window of the engine's browser window `windowId` started or stopped
   * wanting the user's attention.
   */
  BrowserUrgent: (windowId: string, urgent: boolean) => ({
    kind: WindowActionKind.BrowserUrgent as const,
    urgent,
    windowId,
  }),

  /**
   * The engine sent the full browser window list. New windows open, missing
   * ones close, and the rest take their page's address and title. A new app
   * window whose app id is in `backgroundApps` opens hidden; see
   * {@link WindowState.background}.
   */
  BrowserWindowsListed: (
    windows: readonly ListedBrowserWindow[],
    backgroundApps: readonly string[] = [],
  ) => ({
    backgroundApps,
    kind: WindowActionKind.BrowserWindowsListed as const,
    windows,
  }),

  /** `focus child`. */
  ChildFocused: () => ({ kind: WindowActionKind.ChildFocused as const }),

  /**
   * The clipboard history closed itself: Escape, a backdrop click, or a row
   * being chosen.
   *
   * Not a toggle, which could reopen the panel as it closes.
   */
  ClipboardDismissed: () => ({
    kind: WindowActionKind.ClipboardDismissed as const,
  }),

  /**
   * `search-clipboard`: open the newest copy as a site if it is a URL, else
   * search for it. The window is private when the active one is.
   *
   * Changes no state; `useWindows` asks the engine for the browser window.
   */
  ClipboardSearched: () => ({
    kind: WindowActionKind.ClipboardSearched as const,
  }),

  /**
   * `mod+shift+v`, which opens and closes the clipboard history.
   */
  ClipboardToggled: () => ({
    kind: WindowActionKind.ClipboardToggled as const,
  }),

  /** `splith` / `splitv`: moves the focus out of its tab group. */
  ContainerSplit: (axis: Axis) => ({
    axis,
    kind: WindowActionKind.ContainerSplit as const,
  }),

  /**
   * The user asked the compositor to lock the desk.
   *
   * Changes no state; the lock screen follows the host's `locked` message.
   */
  DeskLocked: () => ({ kind: WindowActionKind.DeskLocked as const }),

  /**
   * `dictation start`, the dictation chord's press. The shell turns the
   * microphone on; see `@domicile-desktop/manganese-dictation`.
   */
  DictationStarted: () => ({
    kind: WindowActionKind.DictationStarted as const,
  }),

  /**
   * `dictation stop`, the dictation chord's release. The shell turns the
   * microphone off and types what was said.
   */
  DictationStopped: () => ({
    kind: WindowActionKind.DictationStopped as const,
  }),

  /**
   * The user picked a file in the launcher; the compositor opens it with the
   * default application.
   *
   * Only closes the launcher; the app's window arrives from the host. `path`
   * is relative to the home directory or absolute (see
   * `open-command.ts`).
   */
  FileOpened: (path: string) => ({
    kind: WindowActionKind.FileOpened as const,
    path,
  }),

  /** `floating toggle`. */
  FloatToggled: () => ({ kind: WindowActionKind.FloatToggled as const }),

  /**
   * The compositor moved keyboard focus. `undefined` means the chrome has it.
   *
   * Also reports focus changes the shell did not request, such as clicks.
   * `heard` is false for focus read at mount, which may predate the
   * compositor's first word, so it ends the replay only by naming a window.
   */
  FocusChanged: (appId: string | undefined, heard = true) => ({
    appId,
    heard,
    kind: WindowActionKind.FocusChanged as const,
  }),

  /**
   * Window `id` asked for the keyboard: a client over `xdg-activation`, or a
   * browser window's page or an extension. The compositor leaves the decision
   * to the shell; Manganese grants it, shows the window's workspace and tab,
   * and warps the pointer to it. `held` says an agent's seat holds it: the
   * agent's input made it ask, so the user's keyboard stays where it is.
   */
  FocusRequested: (id: string, held = false) => ({
    held,
    id,
    kind: WindowActionKind.FocusRequested as const,
  }),

  /** `focus <direction>`. */
  FocusStepped: (direction: Direction) => ({
    direction,
    kind: WindowActionKind.FocusStepped as const,
  }),

  /** `fullscreen`, or `fullscreen toggle global` across every screen. */
  FullscreenToggled: (global: boolean) => ({
    global,
    kind: WindowActionKind.FullscreenToggled as const,
  }),

  /**
   * The user closed group `group` from its tab, which closes every window in
   * it. A request only, as {@link WindowAction.WindowClosed} is. `held` is the
   * tab strip the close holds the tab widths of, if any (see
   * `heldOnGroupClose`).
   */
  GroupClosed: (group: NodeRef, held: HeldTabs | undefined) => ({
    group,
    held,
    kind: WindowActionKind.GroupClosed as const,
  }),

  /**
   * The user dropped the tiled group `group`, dragged by its tab strip, on
   * `target`. See {@link WindowAction.WindowDroppedOn}.
   */
  GroupDroppedOn: (
    group: NodeRef,
    target: NodeRef,
    edge: Direction | undefined,
    beside: Beside = Beside.InStrip,
  ) => ({
    beside,
    edge,
    group,
    kind: WindowActionKind.GroupDroppedOn as const,
    target,
  }),

  /**
   * The user dropped the tiled group `group` on screen `screen`, which has
   * nothing tiled on it.
   */
  GroupDroppedOnScreen: (group: NodeRef, screen: string) => ({
    group,
    kind: WindowActionKind.GroupDroppedOnScreen as const,
    screen,
  }),

  /**
   * The user pressed the float button on the tab strip of group `group`. It is
   * selected, as by `focus parent`, and floated or tiled whole.
   */
  GroupFloated: (group: NodeRef) => ({
    group,
    kind: WindowActionKind.GroupFloated as const,
  }),

  /**
   * The user pressed the fullscreen button on the tab strip of group `group`.
   * It is selected, as by `focus parent`, and fills its screen or gives it
   * back. Never global, as for {@link WindowAction.WindowFullscreened}.
   */
  GroupFullscreened: (group: NodeRef) => ({
    group,
    kind: WindowActionKind.GroupFullscreened as const,
  }),

  /**
   * The user started dragging the tiled group `group` by its tab strip. Its
   * open tab is focused; a selection around it stays.
   */
  GroupGrabbed: (group: NodeRef) => ({
    group,
    kind: WindowActionKind.GroupGrabbed as const,
  }),

  /**
   * Client `id` drew another size than its box, so its window should grow `by`
   * this much to fit (`useOwnSize`). A float grows, on its screen. A tile stays.
   */
  GrownToFit: (id: string, by: Pick<Rect, "height" | "width">) => ({
    by,
    id,
    kind: WindowActionKind.GrownToFit as const,
  }),

  /**
   * `hints`, or `hints window` with `newWindow`. The shell labels what can be
   * pressed, or takes the labels down.
   */
  HintsToggled: (newWindow: boolean) => ({
    kind: WindowActionKind.HintsToggled as const,
    newWindow,
  }),

  /** `idle-inhibitor`. The shell holds or lets go of the screens. */
  IdleInhibitorToggled: () => ({
    kind: WindowActionKind.IdleInhibitorToggled as const,
  }),

  /** `keymap next` or `keymap <name>`. The shell switches the keymap. */
  KeymapSelected: (choice: KeymapChoice) => ({
    choice,
    kind: WindowActionKind.KeymapSelected as const,
  }),

  /**
   * A key ran a command. See {@link WindowState.pressed}.
   */
  KeyPressed: () => ({ kind: WindowActionKind.KeyPressed as const }),

  /**
   * The launcher closed itself without launching: Escape or a backdrop click.
   *
   * Not a toggle, which could reopen the panel as it closes.
   */
  LauncherDismissed: () => ({
    kind: WindowActionKind.LauncherDismissed as const,
  }),

  /**
   * `mod+space`, which opens and closes the launcher. `line` is what its box
   * starts with; see {@link WindowState.launcherLine}.
   */
  LauncherToggled: (line = "") => ({
    kind: WindowActionKind.LauncherToggled as const,
    line,
  }),

  /**
   * A window picked in the launcher, which goes to it as a press in the
   * overview does. The user chose it, so unlike `FocusRequested` it also goes
   * to a window an agent's seat holds.
   */
  LauncherWindowPicked: (id: string) => ({
    id,
    kind: WindowActionKind.LauncherWindowPicked as const,
  }),

  /** `layer down`: close the overview, or else bring the scratchpad. */
  LayerLowered: () => ({ kind: WindowActionKind.LayerLowered as const }),

  /** `layer up`: hide the scratchpad, or else show the overview. */
  LayerRaised: () => ({ kind: WindowActionKind.LayerRaised as const }),

  /** `layout tabbed` / `layout stacking`. */
  LayoutSet: (layout: Layout) => ({
    kind: WindowActionKind.LayoutSet as const,
    layout,
  }),

  /**
   * `fill-login`. The shell fills the focused window's login from the user's
   * password manager, or calls off the one it is asking for.
   */
  LoginFillToggled: () => ({
    kind: WindowActionKind.LoginFillToggled as const,
  }),

  /** A volume, microphone or brightness key. The shell sets the level. */
  MediaKeyPressed: (key: MediaKey) => ({
    key,
    kind: WindowActionKind.MediaKeyPressed as const,
  }),

  /**
   * A key changed the binding mode, such as `mode resize` or `mode default`.
   */
  ModeSet: (mode: string) => ({
    kind: WindowActionKind.ModeSet as const,
    mode,
  }),

  /** `focus mode_toggle`: switch focus between floating and tiled windows. */
  ModeSwapped: () => ({ kind: WindowActionKind.ModeSwapped as const }),

  NewTabPressed: (id: string) => ({
    id,
    kind: WindowActionKind.NewTabPressed as const,
  }),

  /**
   * The new-tab button at the end of the strip that holds tab `id`. Focuses
   * the strip's open tab, so the window launched opens beside it, and opens
   * the launcher.
   */
  /**
   * A control on the strip that holds tab `id` ran `domicile <args>`, such as
   * `open <url>`. Focuses the strip's open tab, so a window the command opens
   * joins the strip beside it. `useWindows` runs it.
   */
  NewTabRun: (id: string, args: readonly string[]) => ({
    args,
    id,
    kind: WindowActionKind.NewTabRun as const,
  }),

  /** `night-light`. The shell turns the night light on or off. */
  NightLightToggled: () => ({
    kind: WindowActionKind.NightLightToggled as const,
  }),

  /** `notifications clear`. The shell clears the drawer. */
  NotificationsCleared: () => ({
    kind: WindowActionKind.NotificationsCleared as const,
  }),

  /**
   * `notifications`. The shell opens the drawer on the screen with the
   * keyboard, or closes it.
   */
  NotificationsToggled: () => ({
    kind: WindowActionKind.NotificationsToggled as const,
  }),

  /** The overview's keys moved onto workspace `name`. */
  OverviewAimed: (name: string) => ({
    kind: WindowActionKind.OverviewAimed as const,
    name,
  }),

  /** Escape, or a press on no workspace, in the overview. */
  OverviewDismissed: () => ({
    kind: WindowActionKind.OverviewDismissed as const,
  }),

  /** A workspace pressed in the overview, which goes there. */
  OverviewPicked: (name: string) => ({
    kind: WindowActionKind.OverviewPicked as const,
    name,
  }),

  /** `overview show`: `overview` that never closes. */
  OverviewShown: () => ({ kind: WindowActionKind.OverviewShown as const }),

  /** `overview`, which opens and closes the overview. */
  OverviewToggled: () => ({ kind: WindowActionKind.OverviewToggled as const }),

  /** A window pressed in the overview, which goes to it. */
  OverviewWindowPicked: (id: string) => ({
    id,
    kind: WindowActionKind.OverviewWindowPicked as const,
  }),

  /**
   * The page in browser window `id`, or the client of app window `id`, asked
   * to enter or leave fullscreen. See `pageFullscreened`.
   */
  PageFullscreened: (id: string, fullscreen: boolean, display?: string) => ({
    display,
    fullscreen,
    id,
    kind: WindowActionKind.PageFullscreened as const,
  }),

  /**
   * `browser pick`: turns the focused browser window's pick mode on or off.
   * Does nothing on any other window.
   */
  PagePickToggled: () => ({ kind: WindowActionKind.PagePickToggled as const }),

  /** `focus parent`. */
  ParentFocused: () => ({ kind: WindowActionKind.ParentFocused as const }),

  /** A client opened a popup over one of its windows, or moved one. */
  PopupPlaced: (popup: Popup) => ({
    kind: WindowActionKind.PopupPlaced as const,
    popup,
  }),

  /**
   * `reopening` waited longer than `REOPEN_WAIT_MS` (`recently-closed.ts`): its app opened no
   * new window, as one that only raises the one it has, or failed to start.
   * Stop waiting, so a window of that app opened later stays where it opens.
   */
  ReopenExpired: (reopening: Reopening) => ({
    kind: WindowActionKind.ReopenExpired as const,
    reopening,
  }),

  /**
   * The window `reopen` took is on its way: put it back where it closed from
   * once it opens.
   */
  ReopenStarted: (reopening: Reopening) => ({
    kind: WindowActionKind.ReopenStarted as const,
    reopening,
  }),

  /**
   * `reopen` is bringing back `closed`, one of `WindowState.closed`, so the
   * next takes the one after.
   */
  ReopenTaken: (closed: ClosedWindow) => ({
    closed,
    kind: WindowActionKind.ReopenTaken as const,
  }),

  /** `scratchpad bring`: `scratchpad show` that never hides. */
  ScratchpadBrought: () => ({
    kind: WindowActionKind.ScratchpadBrought as const,
  }),

  /** A click on the backdrop behind scratchpad window `id`, which hides it. */
  ScratchpadDismissed: (id: string) => ({
    id,
    kind: WindowActionKind.ScratchpadDismissed as const,
  }),

  /** `scratchpad hide`: `scratchpad show` that never shows. */
  ScratchpadHidden: () => ({
    kind: WindowActionKind.ScratchpadHidden as const,
  }),

  /** `scratchpad show`. */
  ScratchpadShown: () => ({ kind: WindowActionKind.ScratchpadShown as const }),

  /**
   * The pointer moved on a screen, which focuses it even with no window under
   * the pointer. See {@link WindowAction.WindowHovered} for windows. Ignored
   * during a drag, as that is.
   */
  ScreenHovered: (name: string) => ({
    kind: WindowActionKind.ScreenHovered as const,
    name,
  }),

  /**
   * The host described the desk's screens, in order.
   *
   * Only changes which workspaces are visible. Existing screens keep their
   * workspace, a replacement monitor takes over its predecessor's, and a new
   * monitor gets an unused one.
   */
  ScreensDescribed: (screens: readonly PlacedScreen[]) => ({
    kind: WindowActionKind.ScreensDescribed as const,
    screens,
  }),

  /**
   * The user asked for a screenshot.
   *
   * Changes no state; the compositor freezes the desk and `<PortalDialogs />`
   * draws the dialog.
   */
  ScreenshotTaken: () => ({
    kind: WindowActionKind.ScreenshotTaken as const,
  }),

  /**
   * `shortcuts-inhibitor activate|deactivate|toggle`. The shell switches the
   * keyboard window's shortcuts inhibitor: the way back from a VM.
   */
  ShortcutsInhibitorSwitched: (action: InhibitorAction) => ({
    action,
    kind: WindowActionKind.ShortcutsInhibitorSwitched as const,
  }),

  /** `layout toggle split`. */
  SplitToggled: () => ({ kind: WindowActionKind.SplitToggled as const }),

  /**
   * A page's text, link or image dropped on a tab strip, beside `target`'s
   * tab on its `edge`. Opens `url` in a browser window there.
   */
  TabDropped: (target: NodeRef, edge: Direction, url: string) => ({
    edge,
    kind: WindowActionKind.TabDropped as const,
    target,
    url,
  }),

  /**
   * Opens browser window `id`'s page again in a tab after its own: on its
   * `edge`, which is below it in a stack.
   */
  TabDuplicated: (id: string, edge: Direction) => ({
    edge,
    id,
    kind: WindowActionKind.TabDuplicated as const,
  }),

  /** Reloads browser window `id`'s page, on a hidden tab too. */
  TabReloaded: (id: string) => ({
    id,
    kind: WindowActionKind.TabReloaded as const,
  }),

  /**
   * The pointer left the tab strip a close held the tab widths of (see
   * `useHeldTabs`), so its tabs share it out again.
   */
  TabStripLeft: () => ({ kind: WindowActionKind.TabStripLeft as const }),

  /** `group`: turns the focused tab into a group of its own. */
  TabSubgrouped: () => ({ kind: WindowActionKind.TabSubgrouped as const }),

  /**
   * `terminal`: open the terminal the desk's config names.
   *
   * Changes no state; `useWindows` launches it, and the host announces its
   * window. Does nothing on a desk that names none.
   */
  TerminalOpened: () => ({
    kind: WindowActionKind.TerminalOpened as const,
  }),

  /** `tour`. The shell shows a new person around. */
  TourStarted: () => ({
    kind: WindowActionKind.TourStarted as const,
  }),

  /** `set-tree`: lay the desk out as `tree` says. See `load-tree.ts`. */
  TreeLoaded: (tree: SavedTree) => ({
    kind: WindowActionKind.TreeLoaded as const,
    tree,
  }),

  /** `virtual-monitor add`. The shell adds a monitor of `size`. */
  VirtualMonitorAdded: (size: {
    readonly width: number;
    readonly height: number;
  }) => ({
    kind: WindowActionKind.VirtualMonitorAdded as const,
    size,
  }),

  /** `virtual-monitor remove`. The shell removes the newest it added. */
  VirtualMonitorRemoved: () => ({
    kind: WindowActionKind.VirtualMonitorRemoved as const,
  }),

  /**
   * The user pressed window `id`'s title bar or tab. As
   * {@link WindowAction.WindowSelected} does, it ends a `focus parent`
   * selection around the window.
   */
  WindowBarPressed: (id: string) => ({
    id,
    kind: WindowActionKind.WindowBarPressed as const,
  }),

  /**
   * The user closed a window from its title bar. `held` is the tab strip the
   * close holds the tab widths of, if any (see `heldOnClose`).
   */
  WindowClosed: (id: string, held: HeldTabs | undefined) => ({
    held,
    id,
    kind: WindowActionKind.WindowClosed as const,
  }),

  /** The user released the window being dragged. */
  WindowDropped: () => ({ kind: WindowActionKind.WindowDropped as const }),

  /**
   * The user dropped a tiled window on the `edge` of the node `target` names,
   * or its middle when `edge` is `undefined`, in or `beside` its strip.
   *
   * Sent alongside {@link WindowAction.WindowDropped}, which ends the drag.
   */
  WindowDroppedOn: (
    id: string,
    target: NodeRef,
    edge: Direction | undefined,
    beside: Beside = Beside.InStrip,
  ) => ({
    beside,
    edge,
    id,
    kind: WindowActionKind.WindowDroppedOn as const,
    target,
  }),

  /**
   * The user dropped a tiled window on screen `screen`, which has nothing
   * tiled on it.
   *
   * Sent alongside {@link WindowAction.WindowDropped}, which ends the drag.
   */
  WindowDroppedOnScreen: (id: string, screen: string) => ({
    id,
    kind: WindowActionKind.WindowDroppedOnScreen as const,
    screen,
  }),

  /**
   * The user pressed the float button on window `id`'s title bar.
   *
   * Unlike {@link WindowAction.FloatToggled}, it targets a named window.
   */
  WindowFloated: (id: string) => ({
    id,
    kind: WindowActionKind.WindowFloated as const,
  }),

  /**
   * The user pressed the fullscreen button on window `id`'s title bar.
   *
   * Unlike {@link WindowAction.FullscreenToggled}, it targets a named window.
   * Never global, so the button cannot spread a window onto screens the user
   * is not looking at.
   */
  WindowFullscreened: (id: string) => ({
    id,
    kind: WindowActionKind.WindowFullscreened as const,
  }),

  /**
   * The user started dragging a floating window to move or resize it. Both
   * are the same drag here.
   */
  WindowGrabbed: (id: string) => ({
    id,
    kind: WindowActionKind.WindowGrabbed as const,
  }),

  /** `resize grow` / `resize shrink`. */
  WindowGrown: (direction: Direction) => ({
    direction,
    kind: WindowActionKind.WindowGrown as const,
  }),

  /**
   * The pointer entered a window, which focuses it. A hidden tab counts as
   * its container's open tab (see `pointedOn`).
   *
   * Ignored during a drag: focus stays with the dragged window, and its
   * screen is where its middle is, not the pointer (see `floatDragged`).
   *
   * Clicks are {@link WindowAction.WindowSelected}.
   */
  WindowHovered: (id: string) => ({
    id,
    kind: WindowActionKind.WindowHovered as const,
  }),

  /** `kill`: close the focused window. */
  WindowKilled: () => ({ kind: WindowActionKind.WindowKilled as const }),

  /**
   * The user dragged a floating window to `x`, `y` in desk pixels (see
   * `floatDragged`).
   */
  WindowMoved: (id: string, x: number, y: number) => ({
    id,
    kind: WindowActionKind.WindowMoved as const,
    x,
    y,
  }),

  /**
   * Window `id` dropped on workspace `name` in the overview, from whichever
   * workspace holds it. The screens keep showing what they showed.
   */
  WindowMovedToWorkspace: (id: string, name: string) => ({
    id,
    kind: WindowActionKind.WindowMovedToWorkspace as const,
    name,
  }),

  /**
   * `reopen`: bring back the window closed last, the first of `closed`.
   * `useWindows` takes it (`ReopenTaken`), asks the engine or starts the app,
   * and says `ReopenStarted`; or takes the next when that one can't come back.
   */
  WindowReopened: () => ({ kind: WindowActionKind.WindowReopened as const }),

  /**
   * The user resized a floating window by a corner, which can also move it.
   */
  WindowResized: (id: string, box: Rect) => ({
    box,
    id,
    kind: WindowActionKind.WindowResized as const,
  }),

  /** The user clicked in a window, which ends a selection around it. */
  WindowSelected: (id: string) => ({
    id,
    kind: WindowActionKind.WindowSelected as const,
  }),

  /** `move scratchpad`. */
  WindowSentToScratchpad: () => ({
    kind: WindowActionKind.WindowSentToScratchpad as const,
  }),

  /** `move container to workspace <name>`. */
  WindowSentToWorkspace: (name: string) => ({
    kind: WindowActionKind.WindowSentToWorkspace as const,
    name,
  }),

  /** `move <direction>`. */
  WindowStepped: (direction: Direction) => ({
    direction,
    kind: WindowActionKind.WindowStepped as const,
  }),

  /**
   * The user dragged a tiled window's `edge`: one move of the drag.
   *
   * `area` is the workspace's layout box, needed to convert pixels to the
   * tree's shares. Only the showing monitor knows it.
   */
  WindowStretched: (
    id: string,
    edge: Direction,
    stretch: Stretch,
    area: Rect,
  ) => ({
    area,
    edge,
    id,
    kind: WindowActionKind.WindowStretched as const,
    stretch,
  }),

  /** `workspace <name>`. */
  WorkspaceSelected: (name: string) => ({
    kind: WindowActionKind.WorkspaceSelected as const,
    name,
  }),

  /** `workspace next_on_output` or `workspace prev_on_output`. */
  WorkspaceStepped: (way: "next" | "prev") => ({
    kind: WindowActionKind.WorkspaceStepped as const,
    way,
  }),

  /**
   * In the overview, the windows of workspaces `from` and `to` trade places.
   * On one monitor, so do the screens showing them: what the screen showed
   * stays shown, under its new name. Across two, each monitor keeps showing
   * the same place, now holding the other's windows.
   */
  WorkspacesSwapped: (from: string, to: string) => ({
    from,
    kind: WindowActionKind.WorkspacesSwapped as const,
    to,
  }),
};

export type WindowAction =
  ReturnType<(typeof WindowAction)[keyof typeof WindowAction]> | WindowActedOn;

/**
 * A command on the focused window, {@link ON_A_WINDOW}, run on window `id`
 * instead, as a command's `--window` or an agent asks. The user's screens,
 * workspaces and focus stay as they were. Outside {@link WindowAction}, as it
 * holds one.
 */
export type WindowActedOn = {
  readonly action: WindowAction;
  readonly id: string;
  readonly kind: WindowActionKind.WindowActedOn;
};

/** {@link WindowActedOn}. */
export const windowActedOn = (
  id: string,
  action: WindowAction,
): WindowActedOn => ({
  action,
  id,
  kind: WindowActionKind.WindowActedOn,
});

export const reduceWindows = (
  state: WindowState,
  action: WindowAction,
): WindowState =>
  isShutInOverview(state, action)
    ? state
    : focusRemembered(
        aimForgotten(
          rehomed(
            limited(
              state,
              regrouped(
                leftNoted(
                  state,
                  action,
                  placedReopened(reduceAction(state, action)),
                ),
              ),
            ),
          ),
        ),
      );

/**
 * The state with {@link WindowState.previous} the workspace the keyboard left,
 * however it left, as in sway. A swap or a change of screens moves workspaces
 * under the keyboard, so one of those counts only if it brought the previous
 * one there, which would leave nowhere to go back to.
 */
const leftNoted = (
  before: WindowState,
  action: WindowAction,
  after: WindowState,
): WindowState =>
  currentHere(before) === currentHere(after) ||
  (MOVES_WORKSPACES.has(action.kind) && after.previous !== currentHere(after))
    ? after
    : { ...after, previous: currentHere(before) };

/** What moves workspaces under the keyboard. See {@link leftNoted}. */
const MOVES_WORKSPACES: ReadonlySet<WindowActionKind> = new Set([
  WindowActionKind.ScreensDescribed,
  WindowActionKind.WorkspacesSwapped,
]);

/**
 * The state with its focused window first in {@link WindowState.recent}, and
 * closed ones gone from it. The same object when neither changes.
 */
const focusRemembered = (state: WindowState): WindowState => {
  const active = activeIdOf(state);
  const isOpen = (id: string) => windowOf(state, id) !== undefined;
  return (active === undefined || active === state.recent[0]) &&
    state.recent.every(isOpen)
    ? state
    : {
        ...state,
        recent: [
          ...(active === undefined ? [] : [active]),
          ...state.recent.filter((id) => id !== active && isOpen(id)),
        ],
      };
};

/**
 * Whether `action` does nothing in `state`, the overview being open: the
 * reducer ignores it, and so must its side effects (see `useWindows`).
 */
export const isShutInOverview = (
  state: Pick<WindowState, "overviewOpen">,
  action: WindowAction,
): boolean => state.overviewOpen && SHUT_IN_OVERVIEW.has(action.kind);

/**
 * The commands that change windows or workspaces, which do nothing while the
 * overview is open: its picker and its own keys handle them (see
 * `steeredInOverview`). A {@link WindowActedOn} names its window, so it runs.
 */
const SHUT_IN_OVERVIEW: ReadonlySet<WindowActionKind> = new Set([
  WindowActionKind.ChildFocused,
  WindowActionKind.ContainerSplit,
  WindowActionKind.FloatToggled,
  WindowActionKind.FocusStepped,
  WindowActionKind.FullscreenToggled,
  WindowActionKind.LayoutSet,
  WindowActionKind.ModeSwapped,
  WindowActionKind.ParentFocused,
  WindowActionKind.ScratchpadBrought,
  WindowActionKind.ScratchpadHidden,
  WindowActionKind.PagePickToggled,
  WindowActionKind.ScratchpadShown,
  WindowActionKind.SplitToggled,
  WindowActionKind.TabSubgrouped,
  WindowActionKind.WindowGrown,
  WindowActionKind.WindowKilled,
  WindowActionKind.WindowReopened,
  WindowActionKind.WindowSentToScratchpad,
  WindowActionKind.WindowSentToWorkspace,
  WindowActionKind.WindowStepped,
  WindowActionKind.WorkspaceSelected,
  WindowActionKind.WorkspaceStepped,
]);

/**
 * The commands that act on the focused window, which can run on any window
 * instead: {@link WindowActedOn}.
 */
export const ON_A_WINDOW: ReadonlySet<WindowActionKind> = new Set([
  WindowActionKind.AddressBarSwitched,
  WindowActionKind.ContainerSplit,
  WindowActionKind.FloatToggled,
  WindowActionKind.FullscreenToggled,
  WindowActionKind.LayoutSet,
  WindowActionKind.PagePickToggled,
  WindowActionKind.SplitToggled,
  WindowActionKind.TabSubgrouped,
  WindowActionKind.WindowGrown,
  WindowActionKind.WindowKilled,
  WindowActionKind.WindowSentToScratchpad,
  WindowActionKind.WindowSentToWorkspace,
  WindowActionKind.WindowStepped,
]);

// The overview's aim lasts only while it is open and its workspace has a
// tile, which a workspace has while it has a home. Otherwise the keys go back
// to the shown workspace.
const aimForgotten = (state: WindowState): WindowState => {
  const { homes, overviewAim, overviewOpen } = state;
  if (overviewAim === undefined) {
    return state;
  } else if (overviewOpen && homes[overviewAim] !== undefined) {
    return state;
  } else {
    return { ...state, overviewAim: undefined };
  }
};

/**
 * `from` and `to` trade windows, and on one monitor the screen showing them;
 * see `WorkspacesSwapped`.
 */
const swapped = (state: WindowState, from: string, to: string): WindowState => {
  // On one monitor, its screen follows what it showed. Across two, each keeps
  // its places: what crosses is shown only if its new place is.
  const across = state.homes[from] !== state.homes[to];
  const other = (name: string | undefined) => {
    if (name === from) {
      return to;
    } else if (name === to) {
      return from;
    } else {
      return name;
    }
  };
  // What goes to a workspace's windows goes where they went.
  const moved = <Kept extends { readonly slot: Slot }>(kept: Kept): Kept => ({
    ...kept,
    slot: { ...kept.slot, workspace: other(kept.slot.workspace) },
  });
  return {
    ...state,
    agentWorkspaces: Object.fromEntries(
      Object.entries(state.agentWorkspaces).map(([agent, name]) => [
        agent,
        other(name),
      ]),
    ),
    closed: state.closed.map(moved),
    previous: across ? state.previous : other(state.previous),
    reopening: state.reopening.map(moved),
    screens: across
      ? state.screens
      : state.screens.map((screen) => ({
          ...screen,
          current: other(screen.current) ?? screen.current,
        })),
    workspaces: state.workspaces.map((workspace) =>
      workspace.name === from || workspace.name === to
        ? {
            ...workspaceNamed(state, other(workspace.name) ?? workspace.name),
            name: workspace.name,
          }
        : workspace,
    ),
  };
};

// Keeps every window in a tab group after any change (see `groupedOn`).
const regrouped = (state: WindowState): WindowState => {
  const workspaces = state.workspaces.map((workspace) => groupedOn(workspace));
  return workspaces.every(
    (workspace, index) => workspace === state.workspaces[index],
  )
    ? state
    : { ...state, workspaces };
};

const reduceAction = (
  state: WindowState,
  action: WindowAction,
): WindowState => {
  switch (action.kind) {
    case WindowActionKind.AddressBarSwitched: {
      const id = activeIdOf(state);
      return id === undefined ? state : barSwitched(state, id, action.change);
    }
    case WindowActionKind.AgentStaysWithUser: {
      const others = state.agentsWithUser.filter(
        (agent) => agent !== action.agent,
      );
      return {
        ...state,
        agentsWithUser: action.withUser ? [...others, action.agent] : others,
      };
    }
    case WindowActionKind.AgentWorkspaceChosen: {
      return {
        ...state,
        agentsWithUser: state.agentsWithUser.filter(
          (agent) => agent !== action.agent,
        ),
        agentWorkspaces: {
          ...state.agentWorkspaces,
          [action.agent]: action.name,
        },
      };
    }
    case WindowActionKind.AppAppeared: {
      return openedFor(
        state,
        action.agent,
        (on) => openApp(state, action.appId, action.title, action.opener, on),
        true,
      );
    }
    case WindowActionKind.AppAppearedFloating: {
      return openedFor(state, action.agent, (on) =>
        openFloatingApp(state, action, on),
      );
    }
    case WindowActionKind.AppClosed: {
      // Popups and windows share one id space without overlap.
      return state.popups.some(({ appId }) => appId === action.appId)
        ? {
            ...state,
            popups: state.popups.filter(({ appId }) => appId !== action.appId),
          }
        : closeWindow(state, appWindowId(action.appId));
    }
    case WindowActionKind.AppCursorChanged: {
      return reshapeApp(state, action.appId, (window) => ({
        ...window,
        cursor: action.cursor,
        cursorImage: action.image,
      }));
    }
    case WindowActionKind.AppFrameSynced: {
      return reshapeApp(state, action.appId, (window) => ({
        ...window,
        syncedFrame: action.frame,
      }));
    }
    case WindowActionKind.AppDesktopIdChanged: {
      return reshapeApp(state, action.appId, (window) => ({
        ...window,
        desktopId: action.desktopId,
      }));
    }
    case WindowActionKind.AppMaxSize: {
      return reshapeApp(state, action.appId, (window) => ({
        ...window,
        maxSize: action.size,
      }));
    }
    case WindowActionKind.AppMinSize: {
      return reshapeApp(state, action.appId, (window) => ({
        ...window,
        minSize: action.size,
      }));
    }
    case WindowActionKind.AppTitled: {
      // Same fallback as on open; the SDK reads `set_title("")` as no title.
      return renameWindow(
        state,
        appWindowId(action.appId),
        action.title ?? action.appId,
      );
    }
    case WindowActionKind.BrowserDescribed: {
      return describeBrowser(
        state,
        browserWindowId(action.windowId),
        action.description === "" ? undefined : action.description,
      );
    }
    case WindowActionKind.BrowserIconChanged: {
      return markBrowser(
        state,
        browserWindowId(action.windowId),
        action.icon === "" ? undefined : action.icon,
      );
    }
    case WindowActionKind.BrowserOpened: {
      // Closes the launcher, since opening a URL is one of its results. The
      // window itself arrives with the engine's next list.
      return { ...state, launcherOpen: false };
    }
    case WindowActionKind.BrowserUrgent: {
      return browserUrgent(
        state,
        browserWindowId(action.windowId),
        action.urgent,
      );
    }
    case WindowActionKind.BrowserWindowsListed: {
      return placedNewTab(
        state,
        listBrowsers(state, action.windows, action.backgroundApps),
      );
    }
    case WindowActionKind.ChildFocused: {
      return onCurrent(state, childFocused);
    }
    case WindowActionKind.ClipboardDismissed: {
      return { ...state, clipboardOpen: false };
    }
    case WindowActionKind.ClipboardSearched: {
      // The engine opens the window and lists it.
      return state;
    }
    case WindowActionKind.ClipboardToggled: {
      return {
        ...state,
        clipboardOpen: !state.clipboardOpen,
        overviewOpen: false,
      };
    }
    case WindowActionKind.ContainerSplit: {
      return onCurrent(state, (workspace) =>
        containerSplit(workspace, action.axis),
      );
    }
    case WindowActionKind.AppLaunched:
    case WindowActionKind.FileOpened: {
      // The host announces the new window. Only the launcher closes here.
      return { ...state, launcherOpen: false };
    }
    case WindowActionKind.FloatToggled: {
      return onCurrent(state, (workspace) =>
        floatToggled(workspace, screenHere(state)),
      );
    }
    case WindowActionKind.FocusChanged: {
      const focusedId =
        action.appId === undefined ? undefined : appWindowId(action.appId);
      // Return the same object when unchanged so React skips re-rendering.
      // A newly connected chrome is told the current holder, usually a no-op.
      if (focusedId === state.focusedId && (state.replayed || !action.heard)) {
        return state;
      } else if (state.replayed) {
        return { ...state, focusedId };
      } else {
        const followed = followFocus({ ...state, focusedId }, focusedId);
        return action.heard ? { ...followed, replayed: true } : followed;
      }
    }
    case WindowActionKind.FocusRequested: {
      return action.held ? state : grantFocus(state, action.id);
    }
    case WindowActionKind.FocusStepped: {
      return stepFocus(state, action.direction);
    }
    case WindowActionKind.FullscreenToggled: {
      return onCurrent(state, (workspace) =>
        fullscreenToggled(workspace, action.global),
      );
    }
    // A request only, but for a background app's windows; see `WindowClosed`.
    case WindowActionKind.GroupClosed: {
      return hideBackground(
        tabsHeld(state, action.group.id, action.held),
        windowsInGroup(state, action.group),
      );
    }
    case WindowActionKind.GroupDroppedOn: {
      return dropNode(
        state,
        action.group,
        action.target,
        action.edge,
        action.beside,
      );
    }
    case WindowActionKind.GroupDroppedOnScreen: {
      return dropOnScreen(state, action.group, action.screen);
    }
    case WindowActionKind.GroupFloated: {
      const held = groupHeld(state, action.group);
      return onWorkspaceWith(held, action.group.id, (workspace) =>
        floatToggled(workspace, screenHere(held)),
      );
    }
    case WindowActionKind.GroupFullscreened: {
      return onWorkspaceWith(
        reachWindow(state, action.group.id),
        action.group.id,
        (workspace) => nodeFullscreenToggled(workspace, action.group, false),
      );
    }
    case WindowActionKind.GroupGrabbed: {
      const { id } = action.group;
      return {
        ...reachWindow(state, id, (workspace) =>
          nodeReached(workspace, action.group),
        ),
        draggingId: id,
      };
    }
    case WindowActionKind.KeyPressed: {
      return { ...state, pressed: state.pressed + 1 };
    }
    case WindowActionKind.LauncherDismissed: {
      return { ...state, launcherOpen: false };
    }
    case WindowActionKind.LauncherToggled: {
      return {
        ...state,
        clipboardOpen: false,
        launcherLine: state.launcherOpen ? state.launcherLine : action.line,
        launcherOpen: !state.launcherOpen,
        overviewOpen: false,
      };
    }
    case WindowActionKind.LayoutSet: {
      return onCurrent(state, (workspace) =>
        containerLaidOut(workspace, action.layout),
      );
    }
    case WindowActionKind.ModeSet: {
      return { ...state, mode: action.mode };
    }
    case WindowActionKind.ModeSwapped: {
      return onCurrent(state, modeToggled);
    }
    case WindowActionKind.TabDropped: {
      // Closes the launcher, as opening a page from it does.
      return {
        ...state,
        launcherOpen: false,
        newTabAt: { edge: action.edge, target: action.target },
      };
    }
    case WindowActionKind.TabDuplicated: {
      return {
        ...state,
        newTabAt: { edge: action.edge, target: { id: action.id, up: 0 } },
      };
    }
    case WindowActionKind.TabReloaded: {
      return {
        ...state,
        reloadAsk: { count: (state.reloadAsk?.count ?? 0) + 1, id: action.id },
      };
    }
    case WindowActionKind.NewTabRun: {
      return {
        ...reachWindow(state, openTabBeside(state, action.id)),
        launcherOpen: false,
      };
    }
    case WindowActionKind.NewTabPressed: {
      return {
        ...reachWindow(state, openTabBeside(state, action.id)),
        launcherLine: "",
        launcherOpen: true,
      };
    }
    // The scratchpad hangs above the desk and the overview sits under it, so
    // up and down step one layer at a time.
    case WindowActionKind.LayerLowered: {
      return reduceAction(
        state,
        state.overviewOpen
          ? WindowAction.OverviewDismissed()
          : WindowAction.ScratchpadBrought(),
      );
    }
    case WindowActionKind.LayerRaised: {
      return reduceAction(
        state,
        state.overviewOpen || scratchpadShownHere(state) === undefined
          ? WindowAction.OverviewShown()
          : WindowAction.ScratchpadHidden(),
      );
    }
    case WindowActionKind.OverviewAimed: {
      return { ...state, overviewAim: action.name };
    }
    case WindowActionKind.OverviewDismissed: {
      return { ...state, overviewOpen: false };
    }
    case WindowActionKind.OverviewPicked: {
      // Not `selectWorkspace`: picking the shown one stays on it.
      return { ...showWorkspace(state, action.name), overviewOpen: false };
    }
    case WindowActionKind.OverviewShown: {
      return state.overviewOpen
        ? state
        : reduceAction(state, WindowAction.OverviewToggled());
    }
    case WindowActionKind.OverviewToggled: {
      return {
        ...state,
        clipboardOpen: false,
        // Its handles go away under the overview, so its drop never comes.
        draggingId: undefined,
        launcherOpen: false,
        overviewOpen: !state.overviewOpen,
      };
    }
    case WindowActionKind.LauncherWindowPicked:
    case WindowActionKind.OverviewWindowPicked: {
      // Counted as a press, so the pointer moves to the window.
      return {
        ...reachWindow(state, action.id, (workspace, to) =>
          picked(uncovered(workspace, to), to),
        ),
        overviewOpen: false,
        pressed: state.pressed + 1,
      };
    }
    case WindowActionKind.PopupPlaced: {
      // Moved in place rather than appended, so a menu keeps its order.
      const placed = action.popup;
      return {
        ...state,
        popups: state.popups.some(({ appId }) => appId === placed.appId)
          ? state.popups.map((popup) =>
              popup.appId === placed.appId ? placed : popup,
            )
          : [...state.popups, placed],
      };
    }
    case WindowActionKind.PageFullscreened: {
      const placed = action.fullscreen
        ? onRequestedScreen(state, action.id, action.display)
        : state;
      return onWorkspaceWith(placed, action.id, (workspace) =>
        pageFullscreened(workspace, action.id, action.fullscreen),
      );
    }
    case WindowActionKind.ParentFocused: {
      return onCurrent(state, parentFocused);
    }
    case WindowActionKind.ScratchpadDismissed: {
      return restowed(state, action.id);
    }
    case WindowActionKind.ScratchpadShown: {
      return showScratchpad(state);
    }
    case WindowActionKind.ScratchpadBrought: {
      return scratchpadShownHere(state) === undefined
        ? showScratchpad(state)
        : state;
    }
    case WindowActionKind.ScratchpadHidden: {
      const id = scratchpadShownHere(state);
      return id === undefined ? state : restowed(state, id);
    }
    case WindowActionKind.SplitToggled: {
      return onCurrent(state, splitFlipped);
    }
    case WindowActionKind.TabStripLeft: {
      return heldTabsLetGo(state);
    }
    case WindowActionKind.PagePickToggled: {
      return pagePickToggled(state);
    }
    case WindowActionKind.TabSubgrouped: {
      return onCurrent(state, tabSubgrouped);
    }
    case WindowActionKind.DeskLocked: {
      // The compositor locks it and the host says so.
      return state;
    }
    case WindowActionKind.DictationStarted:
    case WindowActionKind.DictationStopped: {
      // The shell hears and types; no window changes.
      return state;
    }
    case WindowActionKind.ScreenshotTaken: {
      // The compositor takes it, through the portal dialog.
      return state;
    }
    case WindowActionKind.TerminalOpened: {
      // `useWindows` launches it; the host announces its window.
      return state;
    }
    case WindowActionKind.TreeLoaded: {
      return treeLoaded(state, action.tree);
    }
    case WindowActionKind.WindowReopened: {
      // `useWindows` brings it back and says what it took.
      return state;
    }
    case WindowActionKind.ReopenTaken: {
      return {
        ...state,
        closed: state.closed.filter((kept) => kept !== action.closed),
      };
    }
    case WindowActionKind.ReopenStarted: {
      return { ...state, reopening: [...state.reopening, action.reopening] };
    }
    case WindowActionKind.ReopenExpired: {
      return {
        ...state,
        reopening: state.reopening.filter(
          (kept) => kept.began !== action.reopening.began,
        ),
      };
    }
    case WindowActionKind.MediaKeyPressed:
    case WindowActionKind.NotificationsToggled:
    case WindowActionKind.NotificationsCleared:
    case WindowActionKind.HintsToggled:
    case WindowActionKind.IdleInhibitorToggled:
    case WindowActionKind.LoginFillToggled:
    case WindowActionKind.NightLightToggled:
    case WindowActionKind.TourStarted:
    case WindowActionKind.VirtualMonitorAdded:
    case WindowActionKind.VirtualMonitorRemoved: {
      // The shell carries these out; no window changes.
      return state;
    }
    case WindowActionKind.KeymapSelected:
    case WindowActionKind.ShortcutsInhibitorSwitched: {
      // The shell switches the keymap or the inhibitor; no window changes.
      return state;
    }
    // A request only. A client may refuse, for example with unsaved work, and
    // the engine closes a browser window. The window is removed on the next
    // `app_closed` or `browser_windows`. `useWindows` sends the request.
    // A request only: `useWindows` asks the window to close, and the host's
    // or engine's report removes it. A background app's window hides now.
    case WindowActionKind.WindowClosed: {
      return hideBackground(tabsHeld(state, action.id, action.held), [
        action.id,
      ]);
    }
    case WindowActionKind.WindowDropped: {
      return { ...state, draggingId: undefined };
    }
    case WindowActionKind.WindowDroppedOn: {
      return dropNode(
        state,
        { id: action.id, up: 0 },
        action.target,
        action.edge,
        action.beside,
      );
    }
    case WindowActionKind.WindowDroppedOnScreen: {
      return dropOnScreen(state, { id: action.id, up: 0 }, action.screen);
    }
    case WindowActionKind.WindowFloated: {
      // Focus the window first, as for `WindowFullscreened`. Reaching it also
      // focuses its screen, which the float is placed on.
      const reached = reachWindow(state, action.id, picked);
      return onWorkspaceWith(reached, action.id, (workspace) =>
        windowFloatToggled(workspace, action.id, screenHere(reached)),
      );
    }
    case WindowActionKind.WindowFullscreened: {
      // Focus the window first: `fullscreenToggled` acts on the focused
      // window, and pressing a bar focuses its window anyway.
      return onWorkspaceWith(
        reachWindow(state, action.id, picked),
        action.id,
        (workspace) => fullscreenToggled(workspace, false),
      );
    }
    case WindowActionKind.WindowGrabbed: {
      // A grab focuses and raises the window, like a click.
      return { ...reachWindow(state, action.id), draggingId: action.id };
    }
    case WindowActionKind.WindowGrown: {
      return onCurrent(state, (workspace) =>
        windowGrown(workspace, action.direction),
      );
    }
    case WindowActionKind.WindowHovered: {
      return state.draggingId === undefined
        ? pointAtWindow(state, action.id)
        : state;
    }
    // A request only, but for a background app's windows; see `WindowClosed`.
    case WindowActionKind.WindowKilled: {
      return hideBackground(state, killedIdsOf(state));
    }
    case WindowActionKind.WindowMoved: {
      return floatDragged(state, action.id, action.x, action.y);
    }
    case WindowActionKind.WindowMovedToWorkspace: {
      return moveToWorkspace(state, action.id, action.name);
    }
    case WindowActionKind.WindowActedOn: {
      return ON_A_WINDOW.has(action.action.kind)
        ? actedOn(state, action.id, action.action)
        : state;
    }
    case WindowActionKind.GrownToFit: {
      const workspace = workspaceHolding(state, action.id);
      const float =
        workspace === undefined ? undefined : floatOn(workspace, action.id);
      // A float of several windows has no one client's size.
      if (
        workspace === undefined ||
        float === undefined ||
        windowsIn(float.root).length > 1
      ) {
        return state;
      } else {
        const box = grownWithin(
          float,
          action.by,
          screenFor(state, workspace.name),
        );
        return onWorkspace(state, workspace.name, (found) =>
          floatSized(found, action.id, box),
        );
      }
    }
    case WindowActionKind.WindowResized: {
      const workspace = workspaceHolding(state, action.id);
      // The drag outlives a `floating toggle`, which tiles the window under it.
      return workspace === undefined ||
        floatOn(workspace, action.id) === undefined
        ? state
        : onWorkspace(state, workspace.name, (found) =>
            floatSized(found, action.id, action.box),
          );
    }
    case WindowActionKind.WindowBarPressed: {
      return reachWindow(state, action.id, picked);
    }
    case WindowActionKind.WindowSelected: {
      return reachWindow(state, action.id, picked);
    }
    case WindowActionKind.WindowSentToScratchpad: {
      return hideInScratchpad(state);
    }
    case WindowActionKind.WindowSentToWorkspace: {
      return sendToWorkspace(state, action.name);
    }
    case WindowActionKind.WindowStepped: {
      return stepWindow(state, action.direction);
    }
    case WindowActionKind.WindowStretched: {
      const workspace = workspaceHolding(state, action.id);
      // The drag outlives a `floating toggle`, which floats the window under it.
      if (
        workspace === undefined ||
        floatOn(workspace, action.id) !== undefined
      ) {
        return state;
      } else {
        const { by, from } = action.stretch;
        const axis = axisOf(action.edge);
        // With the pointer where it pressed, none of the drag is left over,
        // whatever the last one ended with.
        const held = from === 0 ? 0 : state.edgeRest[axis];
        const { rest, workspace: moved } = tiledStretched(
          workspace,
          action.id,
          action.edge,
          held + by,
          action.area,
        );
        return {
          ...onWorkspace(state, workspace.name, () => moved),
          edgeRest: { ...state.edgeRest, [axis]: rest },
        };
      }
    }
    case WindowActionKind.ScreenHovered: {
      return state.draggingId === undefined
        ? pointAtScreen(state, action.name)
        : state;
    }
    case WindowActionKind.ScreensDescribed: {
      return describeScreens(state, action.screens);
    }
    case WindowActionKind.WorkspaceSelected: {
      return selectWorkspace(state, action.name);
    }
    case WindowActionKind.WorkspacesSwapped: {
      const after = floatsOnScreens(swapped(state, action.from, action.to));
      return {
        ...after,
        // Following the windows, unless they left nothing to follow: an
        // empty workspace swapped off its monitor's screen leaves the
        // overview.
        overviewAim:
          rehomed(after).homes[action.to] === undefined
            ? action.from
            : action.to,
        overviewCards: {
          ...state.overviewCards,
          [action.from]: state.overviewCards[action.to] ?? action.to,
          [action.to]: state.overviewCards[action.from] ?? action.from,
        },
      };
    }
    case WindowActionKind.WorkspaceStepped: {
      return stepWorkspace(state, action.way);
    }
  }
};

// Applies `into` to the focused screen's workspace, as most commands do.
const onCurrent = (
  state: WindowState,
  into: (workspace: Workspace) => Workspace,
): WindowState => onWorkspace(state, currentHere(state), into);

// Applies `into` to workspace `name`. A fullscreen group follows its windows
// through the change; see `fullscreenKept`.
const onWorkspace = (
  state: WindowState,
  name: string,
  into: (workspace: Workspace) => Workspace,
): WindowState => ({
  ...state,
  workspaces: state.workspaces.map((workspace) =>
    workspace.name === name
      ? fullscreenKept(workspace, into(workspace))
      : workspace,
  ),
});

// Applies `into` to the workspace holding `id`. No-op for a window on no
// workspace, such as a scratchpad or already closed one.
const onWorkspaceWith = (
  state: WindowState,
  id: string,
  into: (workspace: Workspace) => Workspace,
): WindowState => {
  const workspace = workspaceHolding(state, id);
  return workspace === undefined
    ? state
    : onWorkspace(state, workspace.name, into);
};

/**
 * `focus <direction>`: within the current workspace, then on to the next
 * screen before wrapping, as in sway. Empty screens are valid targets.
 */
const stepFocus = (state: WindowState, direction: Direction): WindowState => {
  const beyond = screenToward(state.screens, state.focused, direction);
  if (beyond !== undefined && focusLeaves(workspaceHere(state), direction)) {
    return onWorkspace(
      { ...state, focused: beyond },
      currentOn(state, beyond),
      (workspace) => enteredBy(workspace, direction),
    );
  } else {
    return onCurrent(state, (workspace) => focusStepped(workspace, direction));
  }
};

/**
 * `move <direction>`: within the current workspace, then on to the next
 * screen, as in sway. Focus follows the window.
 */
const stepWindow = (state: WindowState, direction: Direction): WindowState => {
  const beyond = screenToward(state.screens, state.focused, direction);
  const leaving =
    beyond === undefined
      ? undefined
      : pushedOffBy(workspaceHere(state), direction);
  if (beyond === undefined || leaving === undefined) {
    return onCurrent(state, (workspace) => windowMoved(workspace, direction));
  } else {
    const left = onCurrent(state, () => leaving.rest);
    return onWorkspace(
      { ...left, focused: beyond },
      currentOn(state, beyond),
      (workspace) => pushedOnBy(workspace, leaving.node, direction),
    );
  }
};

// Runs `action`, a command on the focused window, on window `id` as if it had
// the keyboard, then puts back what the user sees: each screen's workspace,
// the focused screen, and where their windows are still there, the open tabs
// that hid `id` and each workspace's focus or `focus parent` selection. Does
// nothing for a window on no workspace.
const actedOn = (
  state: WindowState,
  id: string,
  action: WindowAction,
): WindowState => {
  const on = workspaceHolding(state, id);
  if (on === undefined) {
    return state;
  }
  const acted = reduceAction(reachWindow(state, id, picked), action);
  const hidIt = hiding(on, id);
  const before = new Map(
    state.workspaces.map((workspace) => [workspace.name, workspace]),
  );
  return {
    ...acted,
    focused: state.focused,
    overviewAim: state.overviewAim,
    screens: acted.screens.map((screen) => {
      const was = state.screens.find(({ name }) => name === screen.name);
      return was === undefined || was.current === screen.current
        ? screen
        : { ...screen, current: was.current };
    }),
    workspaces: acted.workspaces.map((workspace) => {
      const was = before.get(workspace.name);
      const focused = was === undefined ? undefined : focusedOn(was);
      const refocused = [
        ...(workspace.name === on.name ? hidIt : []),
        ...(focused === undefined ? [] : [focused]),
      ].reduce(
        (back, front) =>
          front === focusedOn(back) || !holds(back, front)
            ? back
            : reached(back, front),
        workspace,
      );
      return was === undefined || was === workspace
        ? refocused
        : selectionKept(was, refocused);
    }),
  };
};

// A window agent `agent` opened opens on the workspace it chose as its own,
// taking that workspace's focus. An agent that chose none gets one the user
// isn't on (`unseenWorkspace`), which stays its own: an agent that forgets to
// choose one still keeps out of the user's way. One the user opened, an
// agent's that asked to stay with the user, or one with no workspace left,
// opens where the user is (`focusKept`). `open` opens it on the workspace it
// names.
const openedFor = (
  before: WindowState,
  agent: string | undefined,
  open: (on: string) => WindowState,
  apart = false,
): WindowState => {
  const here = currentHere(before);
  const chosen =
    agent === undefined ? undefined : before.agentWorkspaces[agent];
  const own =
    agent === undefined || before.agentsWithUser.includes(agent)
      ? undefined
      : (chosen ?? unseenWorkspace(before));
  if (agent === undefined || own === undefined || own === here) {
    return focusKept(before, open(here), agent !== undefined, apart);
  }
  const opened = open(own);
  return chosen !== undefined || opened === before
    ? opened
    : {
        ...opened,
        agentWorkspaces: { ...opened.agentWorkspaces, [agent]: own },
      };
};

// The workspace an agent that chose none works on: the last one no screen
// shows, preferring an empty one so the agent's windows don't mix with the
// user's; `undefined` when every workspace is shown.
const unseenWorkspace = (state: WindowState): string | undefined => {
  const unseen = WORKSPACES.toReversed().filter(
    (name) => screenShowing(state, name) === undefined,
  );
  return (
    unseen.find(
      (name) => windowsOn(workspaceNamed(state, name)).length === 0,
    ) ?? unseen[0]
  );
};

// A window an agent holds opens without taking the user's focus: the window
// focused `before` keeps it, so the shell never hands the user's keyboard to
// the agent's window. A tiled one opens `apart`, in a group of its own beside
// the user's, so it shows rather than waiting behind their tab. On an empty
// workspace the user's keyboard has nowhere else to be, so the new window
// keeps the focus it opened with.
const focusKept = (
  before: WindowState,
  opened: WindowState,
  held: boolean,
  apart = false,
): WindowState => {
  const focused = activeIdOf(before);
  return held &&
    opened !== before &&
    focused !== undefined &&
    currentHere(opened) === currentHere(before)
    ? onCurrent(opened, (workspace) =>
        reached(
          // A float keeps its box: splitting in it would squeeze the user's.
          apart && workspace.floatFocus === undefined
            ? containerSplit(workspace, Axis.Horizontal)
            : workspace,
          focused,
        ),
      )
    : opened;
};

// Ignores a re-announcement of a known client; portals are keyed by app id.
const openApp = (
  state: WindowState,
  appId: string,
  title: string | undefined,
  opener: string | undefined,
  on: string,
): WindowState => {
  const window = Window.App(appId, title ?? appId, opener);
  return windowOf(state, window.id) === undefined
    ? openWindow(state, window, on)
    : state;
};

/**
 * Opens a client floating in the middle of the screen, its contents at the
 * size it drew, as sway opens a dialog.
 */
const openFloatingApp = (
  state: WindowState,
  {
    appId,
    bare,
    opener,
    size,
    title,
  }: ReturnType<typeof WindowAction.AppAppearedFloating>,
  on: string,
): WindowState => {
  const window = Window.App(appId, title ?? appId, opener);
  return windowOf(state, window.id) === undefined
    ? onWorkspace(
        { ...state, windows: [...state.windows, window] },
        on,
        (workspace) =>
          openedCentered(
            workspace,
            window.id,
            screenFor(state, on),
            ...sizeAround(size, bare),
            bare,
          ),
      )
    : state;
};

// Applies the engine's list: closes windows it no longer lists, updates the
// ones the shell has, then opens the rest. The list is in open order, so
// windows tile in that order.
const listBrowsers = (
  state: WindowState,
  listed: readonly ListedBrowserWindow[],
  backgroundApps: readonly string[],
): WindowState => {
  const browsers = listed.map((entry) => ({ entry, window: browserOf(entry) }));
  const ids = new Set(browsers.map(({ window }) => window.id));
  const kept = state.windows
    .filter(({ id, kind }) => kind === WindowKind.Browser && !ids.has(id))
    .reduce((left, { id }) => closeWindow(left, id), state);
  const known = new Set(kept.windows.map(({ id }) => id));
  const listing = browsers
    .filter(({ window }) => !known.has(window.id))
    .reduce(
      (opening, { entry, window }) => {
        if (entry.isApp && backgroundApps.includes(entry.appId)) {
          return openHidden(opening, window);
        } else if (entry.isHidden) {
          // Its app hid it: listed, on no workspace until the app shows it.
          return { ...opening, windows: [...opening.windows, window] };
        }
        // An agent opened it: it opens as a window it holds.
        return entry.width === 0 && entry.height === 0
          ? openedFor(
              opening,
              entry.agent,
              (on) => openWindow(opening, window, on),
              true,
            )
          : openedFor(opening, entry.agent, (on) =>
              openPopupWindow(opening, window, entry.width, entry.height, on),
            );
      },
      appsHidOrShowed(
        pagesShown(
          kept,
          new Map(browsers.map(({ window }) => [window.id, window])),
        ),
        kept,
      ),
    );
  return extensionsMoved(listing, kept);
};

// Puts each browser window an extension has moved to another `chrome.windows`
// window since `before`, in list order, with that window's others: at the end
// of a group of theirs, or in a group of its own when it is the first. The
// user's focus stays put.
const extensionsMoved = (
  state: WindowState,
  before: WindowState,
): WindowState => {
  const moved = state.windows
    .filter((window) => window.kind === WindowKind.Browser)
    .filter(
      ({ extensionWindow, id }) =>
        extensionWindow !== extensionWindowOf(before, id),
    )
    .map(({ id }) => id);
  const arranged = moved.reduce(
    (moving, id, at) => gatheredByExtension(moving, id, moved.slice(at + 1)),
    state,
  );
  const focused = activeIdOf(state);
  return focused === undefined || arranged === state
    ? arranged
    : onCurrent(arranged, (workspace) =>
        holds(workspace, focused) ? reached(workspace, focused) : workspace,
      );
};

// The window an extension made that window `id` is a tab of, if any.
const extensionWindowOf = (
  state: WindowState,
  id: string,
): number | undefined => {
  const window = windowOf(state, id);
  return window?.kind === WindowKind.Browser
    ? window.extensionWindow
    : undefined;
};

// Browser window `id` with the others of its `chrome.windows` window, none of
// which are `waiting` for their own move. A tab back in the desk's own window
// joins one on its workspace, or stays where it is without one.
const gatheredByExtension = (
  state: WindowState,
  id: string,
  waiting: readonly string[],
): WindowState => {
  const from = workspaceHolding(state, id);
  const within = extensionWindowOf(state, id);
  const others = state.windows.filter(
    (window) =>
      window.kind === WindowKind.Browser &&
      window.id !== id &&
      window.extensionWindow === within &&
      window.popupWindow === undefined &&
      !waiting.includes(window.id),
  );
  const beside =
    others.findLast((window) => from !== undefined && holds(from, window.id)) ??
    (within === undefined
      ? undefined
      : others.findLast(
          (window) => workspaceHolding(state, window.id) !== undefined,
        ));
  if (from === undefined) {
    // Hidden or in the scratchpad, where it stays.
    return state;
  } else if (beside !== undefined) {
    return joined(state, id, beside.id);
  } else if (within === undefined) {
    return state;
  } else {
    return onWorkspace(state, from.name, (workspace) =>
      tabSplitOut(workspace, id),
    );
  }
};

// Window `id` in the tab group of window `beside`, after it, wherever that is.
// Unlike a drop, it may land on a workspace out of sight, and the user stays
// on theirs.
const joined = (
  state: WindowState,
  id: string,
  beside: string,
): WindowState => {
  const moving = { id, up: 0 };
  const target = { id: beside, up: 0 };
  const from = workspaceHolding(state, id);
  const to = workspaceHolding(state, beside);
  if (from === undefined || to === undefined) {
    throw new Error(`shell: moved ${id} beside ${beside}, off every workspace`);
  } else if (from.name === to.name) {
    return onWorkspace(state, from.name, (workspace) =>
      nodeDropped(workspace, moving, target, undefined),
    );
  } else {
    const { node, rest, selected } = nodeLifted(from, moving);
    return onWorkspace(
      onWorkspace(state, from.name, () => rest),
      to.name,
      (workspace) => nodeArrived(workspace, node, selected, target, undefined),
    );
  }
};

// Moves the first browser window `listed` opened since `before` to where a
// drop aimed it (`newTabAt`). Waits for the next list when none opened.
const placedNewTab = (
  before: WindowState,
  listed: WindowState,
): WindowState => {
  const at = listed.newTabAt;
  const opened = listed.windows.find(
    ({ id, kind }) =>
      kind === WindowKind.Browser &&
      windowOf(before, id) === undefined &&
      workspaceHolding(listed, id) !== undefined,
  );
  return at === undefined || opened === undefined
    ? listed
    : dropNode(
        { ...listed, newTabAt: undefined },
        { id: opened.id, up: 0 },
        at.target,
        at.edge,
        Beside.InStrip,
      );
};

// Takes each browser window its app has just hidden off its workspace, and
// puts each it has just shown on the current one, from `before`, the windows
// as they were listed last.
const appsHidOrShowed = (
  state: WindowState,
  before: WindowState,
): WindowState =>
  state.windows.reduce((changing, window) => {
    const was = windowOf(before, window.id);
    if (
      window.kind !== WindowKind.Browser ||
      was?.kind !== WindowKind.Browser ||
      was.isHidden === window.isHidden
    ) {
      return changing;
    } else if (window.isHidden) {
      return {
        ...changing,
        draggingId:
          changing.draggingId === window.id ? undefined : changing.draggingId,
        scratchpad: changing.scratchpad.filter((held) => held !== window.id),
        workspaces: changing.workspaces.map((workspace) =>
          holds(workspace, window.id)
            ? closed(workspace, window.id)
            : workspace,
        ),
      };
    } else {
      return workspaceHolding(changing, window.id) === undefined
        ? onCurrent(changing, (workspace) => opened(workspace, window.id))
        : changing;
    }
  }, state);

/** A browser window as the shell holds it. */
type BrowserRecord = ReturnType<typeof Window.Browser>;

/** A listed browser window as the shell holds it, before its view's icon. */
const browserOf = ({
  appId,
  extensionWindow,
  id,
  isApp,
  isHidden,
  isPrivate,
  popupWindow,
  profile,
  title,
  url,
}: ListedBrowserWindow): BrowserRecord =>
  Window.Browser(
    id,
    url,
    title,
    popupWindow,
    isPrivate,
    isApp,
    appId,
    isHidden,
    extensionWindow,
    profile,
  );

// Updates each browser window the shell has to its listed address and title,
// keeping the icon and description its view reported, where an app window
// opened and where its address bar was hidden.
const pagesShown = (
  state: WindowState,
  listed: ReadonlyMap<string, BrowserRecord>,
): WindowState =>
  windowsChanged(state, (drawn) => {
    const now = listed.get(drawn.id);
    return now === undefined || drawn.kind !== WindowKind.Browser
      ? drawn
      : {
          ...now,
          appStart: drawn.appStart,
          barHiddenAt: drawn.barHiddenAt,
          description: drawn.description,
          icon: drawn.icon,
          isUrgent: drawn.isUrgent,
        };
  });

// Extension popup windows and pages' windows opened at a size (`window.open()`
// with `width` or `height`) float at that size, as sway floats dialogs; a tile
// would ignore the size the page was designed for. As in Chrome, an extension
// asks for the size of the window and a page for that of the page in it. One
// that asked for no size, such as an extension's side panel, tiles.
const openPopupWindow = (
  state: WindowState,
  window: BrowserRecord,
  width: number,
  height: number,
  on: string,
): WindowState =>
  onWorkspace(
    { ...state, windows: [...state.windows, window] },
    on,
    (workspace) =>
      openedFloating(
        workspace,
        window.id,
        screenFor(state, on),
        ...(window.popupWindow === undefined
          ? sizeAroundPage(width, height)
          : ([width, height] as const)),
      ),
  );

// New windows tile on workspace `on` and take its focus, as in sway.
const openWindow = (
  state: WindowState,
  window: ShellWindow,
  on: string,
): WindowState =>
  onWorkspace(
    { ...state, windows: [...state.windows, window] },
    on,
    (workspace) => opened(workspace, window.id),
  );

// The box of the screen workspace `name` shows on: its home, or the focused
// screen for one with none yet.
const screenFor = (state: WindowState, name: string): Rect =>
  screenNamed(state, state.homes[name] ?? state.focused).box;

// A background app's window, listed but on no workspace until it asks to be
// in front.
const openHidden = (state: WindowState, window: ShellWindow): WindowState => ({
  ...state,
  background: [...state.background, window.id],
  windows: [...state.windows, window],
});

// The box of `float` grown `by` this much, no larger than `screen` and all on it.
// Along a way the user left it partly off the screen its corner stays, as sway
// keeps it.
const grownWithin = (
  float: Float,
  by: Pick<Rect, "height" | "width">,
  screen: Rect,
): Rect => {
  const { height, width } = sizedTo(
    float,
    Math.min(float.width + by.width, screen.width),
    Math.min(float.height + by.height, screen.height),
  );
  return {
    height,
    width,
    x: fitsIn(float.x, float.width, screen.width)
      ? Math.max(0, Math.min(float.x, screen.width - width))
      : float.x,
    y: fitsIn(float.y, float.height, screen.height)
      ? Math.max(0, Math.min(float.y, screen.height - height))
      : float.y,
  };
};

const fitsIn = (start: number, length: number, room: number): boolean =>
  start >= 0 && start + length <= room;

// The engine's id behind background window `id`, which is always a browser's.
const engineIdOf = (id: string): string => {
  const browser = browserIdOf(id);
  if (browser === undefined) {
    throw new Error(`shell: background window ${id} is not a browser's`);
  } else {
    return browser;
  }
};

// Shows background window `id` on the current workspace, if it is hidden.
const showBackground = (state: WindowState, id: string): WindowState =>
  state.background.includes(id) && workspaceHolding(state, id) === undefined
    ? onCurrent(state, (workspace) => opened(workspace, id))
    : state;

// Holds the tab widths of strip `held`, on the workspace holding window `id`,
// until the pointer leaves it, in place of any older hold, since `useHeldTabs`
// watches one strip. See `HeldTabs`.
const tabsHeld = (
  state: WindowState,
  id: string,
  held: HeldTabs | undefined,
): WindowState =>
  held === undefined
    ? state
    : onWorkspaceWith(heldTabsLetGo(state), id, (workspace) => ({
        ...workspace,
        heldTabs: held,
      }));

// Lets go of every held tab strip, so its tabs share it out again. See
// `HeldTabs`.
const heldTabsLetGo = (state: WindowState): WindowState => ({
  ...state,
  workspaces: state.workspaces.map((workspace) =>
    workspace.heldTabs === undefined
      ? workspace
      : { ...workspace, heldTabs: undefined },
  ),
});

// Takes each background window of `ids` off its workspace, keeping it, so its
// page keeps running. Other windows close when the host or engine says so.
const hideBackground = (
  state: WindowState,
  ids: readonly string[],
): WindowState =>
  ids
    .filter((id) => state.background.includes(id))
    .reduce(
      (hiding, id) => ({
        ...hiding,
        draggingId: hiding.draggingId === id ? undefined : hiding.draggingId,
        workspaces: hiding.workspaces.map((workspace) =>
          holds(workspace, id) ? closed(workspace, id) : workspace,
        ),
      }),
      state,
    );

// Removes a window from the list, its workspace and the scratchpad. Unknown
// ids are a no-op, since the host may drain events for a torn-down portal.
const closeWindow = (state: WindowState, id: string): WindowState => ({
  ...state,
  background: state.background.filter((kept) => kept !== id),
  closed: rememberedClosing(state, id),
  draggingId: state.draggingId === id ? undefined : state.draggingId,
  scratchpad: state.scratchpad.filter((hidden) => hidden !== id),
  windows: state.windows.filter((window) => window.id !== id),
  workspaces: state.workspaces.map((workspace) =>
    holds(workspace, id)
      ? openerReached(state, workspace, id, closed(workspace, id))
      : workspace,
  ),
});

// `rest`, what closing window `id` left of `workspace`, with the keyboard back
// in the window `id` was a dialog for, if the dialog had it. One in a hidden
// tab or behind a fullscreen window stays there: the user was elsewhere.
const openerReached = (
  state: WindowState,
  workspace: Workspace,
  id: string,
  rest: Workspace,
): Workspace => {
  const window = windowOf(state, id);
  const opener = window?.kind === WindowKind.App ? window.opener : undefined;
  return opener !== undefined &&
    focusedOn(workspace) === id &&
    holds(rest, opener) &&
    hiding(rest, opener).length === 0 &&
    uncovered(rest, opener) === rest
    ? reached(rest, opener)
    : rest;
};

// The closed windows with window `id`, closing now, as the newest. A
// background app's window only hides, so it is no closed window.
const rememberedClosing = (
  state: WindowState,
  id: string,
): readonly ClosedWindow[] => {
  const window = windowOf(state, id);
  const closed =
    window === undefined || state.background.includes(id)
      ? undefined
      : closedWindowOf(window, workspaceHolding(state, id));
  return closed === undefined ? state.closed : remembered(state.closed, closed);
};

// Puts each window `reopen` brought back that has opened where it closed
// from, one wait at a time: the window one wait takes is no other's, so two
// windows of one app reopened at once go back one each. A browser window gets
// its address bar back as it was. The same object while none has.
const placedReopened = (state: WindowState): WindowState => {
  const placed = state.reopening.flatMap((reopening) => {
    const id = reopenedIn(reopening, state.windows);
    return id === undefined || workspaceHolding(state, id) === undefined
      ? []
      : [{ id, reopening }];
  })[0];
  return placed === undefined
    ? state
    : placedReopened(
        barRestored(
          putBack(
            {
              ...state,
              reopening: state.reopening.flatMap((kept) =>
                kept === placed.reopening ? [] : [passedOver(kept, placed.id)],
              ),
            },
            placed.id,
            placed.reopening.slot,
          ),
          placed.id,
          placed.reopening,
        ),
      );
};

// Gives reopened window `id` the address bar it had when it closed. A restored
// window is listed as a new one: an app window without its bar, any other with
// one, and the origin taken from the page's address. A client's window has no
// bar.
const barRestored = (
  state: WindowState,
  id: string,
  reopening: Reopening,
): WindowState => {
  switch (reopening.kind) {
    case ClosedKind.App: {
      return state;
    }
    case ClosedKind.Browser: {
      return windowsChanged(state, (window) =>
        window.id === id && window.kind === WindowKind.Browser
          ? { ...window, ...reopening.bar }
          : window,
      );
    }
  }
};

// Moves window `id` to the workspace of `slot`, beside its neighbor there if
// that is still tiled there, and focuses it.
const putBack = (
  state: WindowState,
  id: string,
  { neighbor, workspace }: Slot,
): WindowState => {
  // One with a neighbor closed tiled, so it is tiled again.
  const wasTiled = neighbor !== undefined;
  const moved = wasTiled ? moveToWorkspace : broughtTo;
  const reachedThere = reachWindow(
    workspace === undefined ? state : moved(state, id, workspace),
    id,
  );
  const shown = wasTiled ? tiledAgain(reachedThere, id) : reachedThere;
  return neighbor === undefined || !tiledBeside(shown, id, neighbor.target)
    ? shown
    : reachWindow(
        dropNode(
          shown,
          { id, up: 0 },
          neighbor.target,
          neighbor.edge,
          Beside.InStrip,
        ),
        id,
      );
};

// Tiles focused window `id` if it floats, as one does that opened floating on
// the workspace it goes back to.
const tiledAgain = (state: WindowState, id: string): WindowState =>
  onWorkspaceWith(state, id, (workspace) =>
    floatOn(workspace, id) === undefined
      ? workspace
      : windowFloatToggled(workspace, id, screenHere(state)),
  );

// Moves window `id` to workspace `name`: into the middle of its screen if it
// floats by itself, else tiled. One that opened in a floating group leaves the
// group where it is.
const broughtTo = (
  state: WindowState,
  id: string,
  name: string,
): WindowState => {
  const from = workspaceHolding(state, id);
  const float = from === undefined ? undefined : floatOn(from, id);
  return from === undefined ||
    float === undefined ||
    from.name === name ||
    windowsIn(float.root).length > 1
    ? moveToWorkspace(state, id, name)
    : onWorkspace(
        onWorkspace(state, from.name, (found) => closed(found, id)),
        name,
        (found) =>
          floatLanded(
            found,
            floatCenteredFor(
              float.root,
              screenFor(state, name),
              float.width,
              float.height,
              float.bare,
            ),
          ),
      );
};

// Whether window `id` and the node `target` names are both tiled on `id`'s
// workspace.
const tiledBeside = (
  state: WindowState,
  id: string,
  target: NodeRef,
): boolean => {
  const root = workspaceHolding(state, id)?.tiling.root;
  return (
    root !== undefined &&
    pathTo(root, id) !== undefined &&
    reaches(root, target)
  );
};

// Grants window `id`'s request for the keyboard, showing it if hidden.
//
// - A window asking for the keyboard it has asks for nothing. A client may
//   ask whenever the keyboard enters it, so heeding that would take the
//   keyboard back from a window opened since, before its grant lands.
// - A change is counted as a key press, so the pointer follows: it is
//   elsewhere, and focus follows the pointer.
const grantFocus = (state: WindowState, id: string): WindowState => {
  const granted =
    id === state.focusedId
      ? state
      : reachWindow(broughtOut(state, id), id, (workspace, to) =>
          reached(uncovered(workspace, to), to),
        );
  return granted === state ? state : { ...granted, pressed: state.pressed + 1 };
};

// Window `id` on the current workspace if it was on none: out of the
// scratchpad, as `scratchpad show` brings it, or a hidden background app's.
const broughtOut = (state: WindowState, id: string): WindowState =>
  state.scratchpad.includes(id)
    ? stashedShown(state, id)
    : showBackground(state, id);

// Follows compositor focus to its window and that window's workspace, so the
// user can see where they are typing, and ends the replay (see
// `WindowState.replayed`). Focus on the chrome or an unknown window keeps the
// current focus, since a stale value beats `undefined`, and leaves ending the
// replay to the caller.
const followFocus = (
  state: WindowState,
  focusedId: string | undefined,
): WindowState =>
  focusedId === undefined || windowOf(state, focusedId) === undefined
    ? state
    : reachWindow({ ...state, replayed: true }, focusedId);

/**
 * Reaches the group `group` names and selects it, tiled or floating, as
 * `focus parent` would.
 */
const groupHeld = (state: WindowState, group: NodeRef): WindowState =>
  onWorkspaceWith(reachWindow(state, group.id), group.id, (workspace) =>
    nodeHeld(workspace, group),
  );

/**
 * Focuses a window, raising it if it floats, and shows its workspace. `reach`
 * focuses it on its workspace: {@link picked} for a click, which also ends a
 * selection around it.
 *
 * Only `xdg-activation` can reach an off-screen window, and switching to its
 * workspace is what makes granting that request visible.
 */
const reachWindow = (
  state: WindowState,
  id: string,
  reach: typeof reached = reached,
): WindowState => {
  const workspace = workspaceHolding(state, id);
  if (workspace === undefined) {
    return state;
  } else {
    const found = reach(workspace, id);
    const shown = showWorkspace(state, workspace.name);
    if (found === workspace && shown === state) {
      // Return the same object when nothing changed. `AppWindow` relies on
      // this to avoid re-rendering the desktop on every click in the focused
      // window. Floats never hit this branch, since reaching one raises it.
      return state;
    } else {
      return onWorkspace(shown, workspace.name, () => found);
    }
  }
};

/**
 * Shows workspace `name` and focuses its screen.
 *
 * As in sway, a workspace already on screen is reached by moving the keyboard
 * there, so no two screens show it. A hidden one opens on its home screen
 * (see {@link WindowState.homes}), or the focused screen if it has none.
 */
const showWorkspace = (state: WindowState, name: string): WindowState => {
  const shown = screenShowing(state, name);
  const home = state.homes[name] ?? state.focused;
  if (shown === state.focused) {
    // Same object, which `reachWindow` passes on for `AppWindow`.
    return state;
  } else if (shown === undefined) {
    return floatsOnScreens({
      ...state,
      focused: home,
      screens: state.screens.map((screen) =>
        screen.name === home ? { ...screen, current: name } : screen,
      ),
    });
  } else {
    return { ...state, focused: shown };
  }
};

// Focus follows the pointer, and hovering a float raises it like a click.
// Done here because the compositor does not know about browser windows.
const pointAtWindow = (state: WindowState, id: string): WindowState => {
  // Focus moves to the window's own screen. A window on a hidden workspace
  // cannot be under the pointer, so it is ignored.
  const workspace = workspaceHolding(state, id);
  const screen =
    workspace === undefined ? undefined : screenShowing(state, workspace.name);
  if (workspace === undefined || screen === undefined) {
    return state;
  } else {
    return pointAtShown(state, workspace, screen, pointedOn(workspace, id));
  }
};

/** The open tab of the strip holding tab `id`. */
const openTabBeside = (state: WindowState, id: string): string => {
  const workspace = workspaceHolding(state, id);
  if (workspace === undefined) {
    throw new Error(`window state: no window ${id} for a new tab beside`);
  } else {
    return pointedOn(workspace, id);
  }
};

// Focuses `id`, shown on `screen`, when the pointer enters it. Coming from
// another screen ends a selection around it, as coming from another window
// does.
const pointAtShown = (
  state: WindowState,
  workspace: Workspace,
  screen: string,
  id: string,
): WindowState => {
  if (state.focused !== screen) {
    return onWorkspace({ ...state, focused: screen }, workspace.name, (found) =>
      picked(found, id),
    );
  } else if (focusedOn(workspace) === id) {
    // Same object when already focused: each element in a window (such as a
    // browser's address bar and page) reports the hover again.
    return state;
  } else {
    return onWorkspace(state, workspace.name, (found) => reached(found, id));
  }
};

// Focuses the screen under the pointer. Same object when it is already
// focused (this fires on every move) or not yet described by the host.
const pointAtScreen = (state: WindowState, name: string): WindowState =>
  state.focused === name ||
  !state.screens.some((screen) => screen.name === name)
    ? state
    : { ...state, focused: name };

// Updates a client's window record. Unknown clients are a no-op, since the
// host may drain events for a torn-down portal.
const reshapeApp = (
  state: WindowState,
  appId: string,
  into: (window: ClientWindow) => ClientWindow,
): WindowState =>
  windowsChanged(state, (window) =>
    window.kind === WindowKind.App && window.appId === appId
      ? into(window)
      : window,
  );

const renameWindow = (
  state: WindowState,
  id: string,
  title: string,
): WindowState =>
  windowsChanged(state, (window) =>
    window.id === id ? { ...window, title } : window,
  );

/** Sets browser window `id`'s icon. */
const markBrowser = (
  state: WindowState,
  id: string,
  icon: string | undefined,
): WindowState =>
  windowsChanged(state, (window) =>
    window.id === id && window.kind === WindowKind.Browser
      ? { ...window, icon }
      : window,
  );

/** Sets browser window `id`'s description. */
const describeBrowser = (
  state: WindowState,
  id: string,
  description: string | undefined,
): WindowState =>
  windowsChanged(state, (window) =>
    window.id === id && window.kind === WindowKind.Browser
      ? { ...window, description }
      : window,
  );

/** Sets whether browser window `id` wants the user's attention. */
const browserUrgent = (
  state: WindowState,
  id: string,
  isUrgent: boolean,
): WindowState =>
  windowsChanged(state, (window) =>
    window.id === id && window.kind === WindowKind.Browser
      ? { ...window, isUrgent }
      : window,
  );

/**
 * Shows or hides browser window `id`'s address bar. Hiding keeps the address
 * whose origin the window keeps without a bar. A client's window and an
 * extension popup have no bar, so they stay as they are.
 */
const barSwitched = (
  state: WindowState,
  id: string,
  change: AddressBarChange,
): WindowState =>
  windowsChanged(state, (window) =>
    window.id === id &&
    window.kind === WindowKind.Browser &&
    window.popupWindow === undefined
      ? { ...window, barHiddenAt: barHiddenAfter(window, change) }
      : window,
  );

/**
 * Where a browser window's bar is hidden after `change`, or `undefined` when
 * it is shown. An app window hides it at the address it opened at, wherever
 * its page is, so hiding restores the app's origin. A browser window hides it
 * at the address its page is at.
 */
const barHiddenAfter = (
  { appStart, barHiddenAt, url }: BrowserRecord,
  change: AddressBarChange,
): string | undefined => {
  const hideAt = appStart ?? url;
  switch (change) {
    case AddressBarChange.Hide:
      // Hiding a hidden bar keeps the origin it was hidden at.
      return barHiddenAt ?? hideAt;
    case AddressBarChange.Show:
      return undefined;
    case AddressBarChange.Toggle:
      return barHiddenAt === undefined ? hideAt : undefined;
  }
};

/**
 * Applies `into` to every window record. Keeps each record whose fields
 * `into` left alone, and the state when it left them all, so only the
 * windows that changed redraw.
 */
const windowsChanged = (
  state: WindowState,
  into: (window: ShellWindow) => ShellWindow,
): WindowState => {
  const windows = state.windows.map((window) => {
    const next = into(window);
    return sameFields(window, next) ? window : next;
  });
  return windows.every((window, at) => window === state.windows[at])
    ? state
    : { ...state, windows };
};

/** Whether two records hold the same value in every field. */
const sameFields = <Fields extends object>(
  one: Fields,
  other: Fields,
): boolean =>
  Object.keys(one).length === Object.keys(other).length &&
  (Object.keys(other) as (keyof Fields)[]).every(
    (key) => one[key] === other[key],
  );

/**
 * Applies the host's screen list, one screen per display, in order.
 *
 * Runs on every hotplug, so workspaces must stay put. An existing screen
 * keeps its workspace. A new display takes over a removed screen's workspace
 * (a different dock renames every monitor), else the one it had when it was
 * unplugged, else the lowest unused one. One plugged in again also gets back
 * the hidden workspaces it had.
 * New displays are numbered in reading order (see `readingOrder`), whatever
 * order the host lists them in. No two screens show one workspace, so those
 * past the last workspace are left out and draw nothing.
 *
 * With no displays, keeps one {@link UNDESCRIBED_SCREEN} so open windows
 * still have a workspace. The first display back takes over from it only when
 * it had none itself, since several can return one at a time.
 */
const describeScreens = (
  state: WindowState,
  described: readonly PlacedScreen[],
): WindowState => {
  const kept =
    described.length === 0
      ? [{ box: NOWHERE, name: UNDESCRIBED_SCREEN }]
      : withWorkspaces(state, described);
  const names = kept.map(({ name }) => name);
  const removed = state.screens.filter(({ name }) => !names.includes(name));
  const returned = names.flatMap((name) => {
    const had = state.unplugged[name];
    return had === undefined || state.screens.some((was) => was.name === name)
      ? []
      : [had];
  });
  const numbered = readingOrder(kept).reduce<readonly DeskScreen[]>(
    (placed, { box, name }) => [
      ...placed,
      { box, current: showing(state, placed, removed, returned, name), name },
    ],
    [],
  );
  const screens = kept.map(({ name }) =>
    screenNamed({ ...state, screens: numbered }, name),
  );
  return floatsOnScreens({
    ...state,
    focused: focusedAmong(numbered, state.focused),
    // `rehomed` leaves one that another screen shows with that screen.
    homes: Object.fromEntries([
      ...Object.entries(state.homes),
      ...returned.flatMap(({ name, workspaces }) =>
        workspaces.map((workspace) => [workspace, name]),
      ),
    ]),
    screens,
    unplugged: Object.fromEntries([
      ...Object.entries(state.unplugged),
      ...removed
        .filter(({ name }) => name !== UNDESCRIBED_SCREEN)
        .map(({ current, name }) => [
          name,
          { current, name, workspaces: workspacesOn(state, name) },
        ]),
    ]),
  });
};

/**
 * `described` without the screens there is no workspace for: the last of the
 * new ones, in reading order.
 */
const withWorkspaces = (
  state: WindowState,
  described: readonly PlacedScreen[],
): readonly PlacedScreen[] => {
  const inUse = ({ name }: PlacedScreen) =>
    state.screens.some((screen) => screen.name === name);
  const fitting = [
    ...described.filter(inUse),
    ...readingOrder(described.filter((screen) => !inUse(screen))),
  ].slice(0, WORKSPACES.length);
  return described.filter((screen) => fitting.includes(screen));
};

/**
 * The state with every float on the screen that shows it, which can be smaller
 * than the one it was put on. A screen not described yet has no size to fit.
 */
const floatsOnScreens = (state: WindowState): WindowState => ({
  ...state,
  workspaces: state.workspaces.map((workspace) => {
    const box = state.screens.find(
      ({ current }) => current === workspace.name,
    )?.box;
    return box === undefined || box.width === 0
      ? workspace
      : floatsKeptOn(workspace, box);
  }),
});

/**
 * The workspace screen `name` shows after the desk is re-described, once
 * `placed` have theirs: `removed` are the screens gone from it, and `returned`
 * what those plugged in again had.
 */
const showing = (
  state: WindowState,
  placed: readonly DeskScreen[],
  removed: readonly DeskScreen[],
  returned: readonly UnpluggedScreen[],
  name: string,
): string => {
  const before = state.screens.find((screen) => screen.name === name);
  const taken = [
    ...placed,
    ...state.screens.filter((screen) => !removed.includes(screen)),
  ].map(({ current }) => current);
  // Not one a monitor plugged in with this one is to get back.
  const unclaimed = WORKSPACES.filter(
    (workspace) => !returned.some(({ current }) => current === workspace),
  );
  const next = [
    ...removed
      .filter((screen) => screen.name !== UNDESCRIBED_SCREEN)
      .map(({ current }) => current),
    ...returned
      .filter((screen) => screen.name === name)
      .map(({ current }) => current),
    // Left by the undescribed screen.
    ...unclaimed.filter((workspace) =>
      removed.some(({ current }) => current === workspace),
    ),
    ...unclaimed.filter(
      (workspace) => windowsOn(workspaceNamed(state, workspace)).length === 0,
    ),
    ...WORKSPACES,
  ].find((workspace) => !taken.includes(workspace));
  if (before !== undefined) {
    return before.current;
  } else if (next === undefined) {
    // Screens are left out past the last workspace. No two may share one.
    throw new Error(`shell: no workspace left for screen ${name}`);
  } else {
    return next;
  }
};

/** The focused screen among `screens`: `focused` if present, else the first. */
const focusedAmong = (
  screens: readonly DeskScreen[],
  focused: string,
): string => {
  const first = screens[0];
  if (first === undefined) {
    throw new Error("shell: a desk is never no screens at all");
  } else {
    return screens.some(({ name }) => name === focused) ? focused : first.name;
  }
};

// `workspace <name>`. With `workspaceAutoBackAndForth`, naming the current
// workspace goes back to the previous one.
const selectWorkspace = (state: WindowState, name: string): WindowState => {
  if (name !== currentHere(state)) {
    return showWorkspace(state, name);
  } else if (state.previous === undefined) {
    return state;
  } else {
    return showWorkspace(state, state.previous);
  }
};

/**
 * Shows the focused screen's next or previous workspace as its bar lists
 * them, wrapping around like sway's `next_on_output`.
 */
const stepWorkspace = (
  state: WindowState,
  way: "next" | "prev",
): WindowState => {
  const listed = workspacesOn(state, state.focused);
  const at = listed.indexOf(currentHere(state));
  const to =
    at === -1
      ? undefined
      : listed[
          (at + (way === "next" ? 1 : -1) + listed.length) % listed.length
        ];
  return to === undefined || to === currentHere(state)
    ? state
    : showWorkspace(state, to);
};

/**
 * Moves a dragged float to `x`, `y` in desk pixels, and onto the screen its
 * center is now over, like sway's `floating_fix_coordinates`.
 *
 * Float coordinates are relative to their screen's box. A center over no
 * screen keeps the current one. A float on a hidden workspace (switched away
 * mid-drag) does not move, nor does a window tiled mid-drag by `floating
 * toggle`.
 */
const floatDragged = (
  state: WindowState,
  id: string,
  x: number,
  y: number,
): WindowState => {
  const workspace = workspaceHolding(state, id);
  const home =
    workspace === undefined ? undefined : screenShowing(state, workspace.name);
  const float = workspace === undefined ? undefined : floatOn(workspace, id);
  if (workspace === undefined || home === undefined || float === undefined) {
    return state;
  } else {
    const here = boxOf(state, home);
    const moved = movedTo(float, x - here.x, y - here.y);
    const onto = screenAt(state, middleOf(moved, here)) ?? home;
    if (onto === home) {
      return onWorkspace(state, workspace.name, (found) =>
        floatMoved(found, id, moved.x, moved.y),
      );
    } else {
      const there = boxOf(state, onto);
      const arrived = movedTo(moved, x - there.x, y - there.y);
      // Focus follows, since the pointer is already on that screen.
      return onWorkspace(
        onWorkspace({ ...state, focused: onto }, workspace.name, (found) =>
          floatLifted(found, id),
        ),
        currentOn(state, onto),
        (found) => floatLanded(found, arrived),
      );
    }
  }
};

/**
 * A window or group, tiled or floating, dropped on `target`, on its own
 * workspace or another screen's. Focus goes with it. No-op if either closed
 * or collapsed during the drag.
 */
const dropNode = (
  state: WindowState,
  moving: NodeRef,
  target: NodeRef,
  edge: Direction | undefined,
  beside: Beside,
): WindowState => {
  const from = workspaceHolding(state, moving.id);
  const to = workspaceHolding(state, target.id);
  const screen = to === undefined ? undefined : screenShowing(state, to.name);
  if (
    from === undefined ||
    to === undefined ||
    screen === undefined ||
    !namesNode(from, moving) ||
    !namesNode(to, target)
  ) {
    return state;
  } else if (from.name === to.name) {
    return onWorkspace(state, from.name, (workspace) =>
      nodeDropped(workspace, moving, target, edge, beside),
    );
  } else {
    const { node, rest, selected } = nodeLifted(from, moving);
    const left = onWorkspace(state, from.name, () => rest);
    return onWorkspace({ ...left, focused: screen }, to.name, (workspace) =>
      nodeArrived(workspace, node, selected, target, edge, beside),
    );
  }
};

/**
 * Window `id` moved to the screen its client asked to fullscreen on, where it
 * stays after fullscreen ends. No-op without a request, or for a screen the
 * desk no longer has.
 */
const onRequestedScreen = (
  state: WindowState,
  id: string,
  display: string | undefined,
): WindowState => {
  if (
    display === undefined ||
    !state.screens.some((screen) => screen.name === display) ||
    workspaceHolding(state, id)?.name === currentOn(state, display)
  ) {
    return state;
  } else {
    return sentToScreen(state, id, display);
  }
};

/**
 * Window `id` moved to `display`, a float as it is and a tiled window or a tab
 * of a floating group tiled.
 */
const sentToScreen = (
  state: WindowState,
  id: string,
  display: string,
): WindowState => {
  const from = workspaceHolding(state, id);
  const float = from === undefined ? undefined : floatOn(from, id);
  if (
    from === undefined ||
    float === undefined ||
    windowsIn(float.root).length > 1
  ) {
    return dropOnScreen(state, { id, up: 0 }, display);
  } else {
    return onWorkspace(
      onWorkspace({ ...state, focused: display }, from.name, (workspace) =>
        floatLifted(workspace, id),
      ),
      currentOn(state, display),
      (workspace) =>
        floatsKeptOn(floatLanded(workspace, float), boxOf(state, display)),
    );
  }
};

/**
 * A window or group, tiled or floating, dropped on a screen with nothing tiled
 * on it. Focus goes with it. No-op if it closed or collapsed, or the screen was
 * unplugged, during the drag.
 */
const dropOnScreen = (
  state: WindowState,
  moving: NodeRef,
  screen: string,
): WindowState => {
  const from = workspaceHolding(state, moving.id);
  if (
    from === undefined ||
    !namesNode(from, moving) ||
    !state.screens.some(({ name }) => name === screen)
  ) {
    return state;
  } else {
    const { node, rest } = nodeLifted(from, moving);
    return onWorkspace(
      onWorkspace({ ...state, focused: screen }, from.name, () => rest),
      currentOn(state, screen),
      (workspace) => nodeTiledIn(workspace, node),
    );
  }
};

/**
 * Whether `ref` still names a node of `workspace`, tiled or floating. A drag
 * keeps the node it last aimed at, which can collapse before the drop.
 */
const namesNode = (workspace: Workspace, ref: NodeRef): boolean => {
  const root = floatOn(workspace, ref.id)?.root ?? workspace.tiling.root;
  return root !== undefined && reaches(root, ref);
};

/** The box of screen `name` on the desk. */
const boxOf = (state: WindowState, name: string): Rect => {
  const screen = state.screens.find((found) => found.name === name);
  if (screen === undefined) {
    throw new Error(`shell: no screen ${name}`);
  } else {
    return screen.box;
  }
};

/** The center of a float on the screen at `box`, in desk pixels. */
const middleOf = (float: Float, box: Rect): readonly [number, number] => [
  box.x + float.x + float.width / 2,
  box.y + float.y + float.height / 2,
];

/**
 * The screen at `point`, or `undefined`. Edges are half-open like
 * `screenUnder`, so a shared edge belongs to the screen that starts there.
 */
const screenAt = (
  state: WindowState,
  [x, y]: readonly [number, number],
): string | undefined =>
  state.screens.find(
    ({ box }) =>
      x >= box.x &&
      x < box.x + box.width &&
      y >= box.y &&
      y < box.y + box.height,
  )?.name;

// `move container to workspace <name>`: the window, or the container `focus
// parent` selected, moves and focus stays, as in sway. It always arrives tiled.
const sendToWorkspace = (state: WindowState, name: string): WindowState => {
  const leaving =
    name === currentHere(state) ? undefined : sentOff(workspaceHere(state));
  if (leaving === undefined) {
    return state;
  } else {
    return onWorkspace(
      onCurrent(state, () => leaving.rest),
      name,
      (workspace) => sentTo(workspace, leaving),
    );
  }
};

/**
 * Moves window `id` to workspace `name`, tiled, from wherever it is, as
 * `move container to workspace` would after focusing it. Unlike that command,
 * no screen changes what it shows.
 */
const moveToWorkspace = (
  state: WindowState,
  id: string,
  name: string,
): WindowState => {
  const from = workspaceHolding(state, id);
  const leaving =
    from === undefined || from.name === name
      ? undefined
      : sentOff(picked(from, id));
  if (from === undefined || leaving === undefined) {
    return state;
  } else {
    return onWorkspace(
      onWorkspace(state, from.name, () => leaving.rest),
      name,
      (workspace) => sentTo(workspace, leaving),
    );
  }
};

/** `browser pick`: asks the focused window, if it is a browser's. */
const pagePickToggled = (state: WindowState): WindowState => {
  const id = activeIdOf(state);
  return id === undefined || browserIdOf(id) === undefined
    ? state
    : { ...state, pickAsk: { count: (state.pickAsk?.count ?? 0) + 1, id } };
};

// `move scratchpad`: removes the focused window from its workspace without
// closing it.
const hideInScratchpad = (state: WindowState): WindowState => {
  const id = activeIdOf(state);
  if (id === undefined) {
    return state;
  } else {
    return onCurrent(
      { ...state, scratchpad: [...state.scratchpad, id] },
      (workspace) => closed(workspace, id),
    );
  }
};

/**
 * `scratchpad show`: hides the scratchpad window on screen at the back of the
 * scratchpad, or else shows the front one as a float, so presses rotate through
 * the windows as in sway. With none hidden, brings the one another workspace
 * shows.
 */
const showScratchpad = (state: WindowState): WindowState => {
  const up = scratchpadShownHere(state);
  const next = state.scratchpad[0] ?? scratchpadShownElsewhere(state);
  if (up !== undefined) {
    return restowed(state, up);
  } else if (next === undefined) {
    return state;
  } else {
    return stashedShown(state, next);
  }
};

// Shows scratchpad window `id`, hidden or on another workspace, as a float on
// the current workspace.
const stashedShown = (state: WindowState, id: string): WindowState =>
  onCurrent(
    {
      ...state,
      scratchpad: state.scratchpad.filter((held) => held !== id),
      workspaces: state.workspaces.map((workspace) =>
        holds(workspace, id) ? closed(workspace, id) : workspace,
      ),
    },
    (workspace) => shown(workspace, id, screenHere(state)),
  );

/**
 * The scratchpad window shown on the workspace on screen: the focused one, or
 * else the frontmost, or `undefined` while none is out.
 */
const scratchpadShownHere = (state: WindowState): string | undefined => {
  const workspace = workspaceHere(state);
  const focused = focusedOn(workspace);
  if (
    focused !== undefined &&
    floatOn(workspace, focused)?.scratchpad === true
  ) {
    return focused;
  } else {
    const front = workspace.floats.findLast((float) => float.scratchpad);
    return front === undefined ? undefined : windowsIn(front.root)[0];
  }
};

/** The scratchpad window some workspace shows, once none here does. */
const scratchpadShownElsewhere = ({
  workspaces,
}: WindowState): string | undefined =>
  workspaces
    .flatMap(({ floats }) => floats)
    .filter(({ scratchpad }) => scratchpad)
    .flatMap(({ root }) => windowsIn(root))[0];

// Hides the shown scratchpad window `id` at the back of the scratchpad.
const restowed = (state: WindowState, id: string): WindowState =>
  onWorkspaceWith(
    { ...state, scratchpad: [...state.scratchpad, id] },
    id,
    (found) => closed(found, id),
  );

/**
 * Updates {@link WindowState.homes} after a reduction. Returns the same object
 * when nothing changed, which no-op reductions rely on.
 */
const rehomed = (state: WindowState): WindowState => {
  const homes = Object.fromEntries(
    state.workspaces.flatMap((workspace) => {
      const home = homeOf(state, workspace);
      return home === undefined ? [] : [[workspace.name, home]];
    }),
  );
  return WORKSPACES.every((name) => homes[name] === state.homes[name])
    ? state
    : { ...state, homes };
};

/** The screen `workspace` now belongs to, or `undefined` for none. */
const homeOf = (
  state: WindowState,
  workspace: Workspace,
): string | undefined => {
  const shown = screenShowing(state, workspace.name);
  const before = state.homes[workspace.name];
  if (shown !== undefined) {
    return shown;
  } else if (windowsOn(workspace).length === 0) {
    return undefined;
  } else if (
    before !== undefined &&
    state.screens.some(({ name }) => name === before)
  ) {
    return before;
  } else {
    return state.focused;
  }
};

/**
 * Clamps each float holding one window to its client's size limits (see
 * `limitedTo`).
 *
 * Runs after every action because a client can report limits after it
 * floats. Floating groups are skipped, since no one client's limits apply to
 * the shared box.
 */
const limited = (before: WindowState, after: WindowState): WindowState => {
  const workspaces = after.workspaces.map((workspace) =>
    limitedFloats(before, after, workspace),
  );
  return workspaces.every(
    (workspace, index) => workspace === after.workspaces[index],
  )
    ? after
    : { ...after, workspaces };
};

const limitedFloats = (
  before: WindowState,
  after: WindowState,
  workspace: Workspace,
): Workspace => {
  const shownOn =
    screenShowing(after, workspace.name) ?? after.homes[workspace.name];
  const box = after.screens.find(({ name }) => name === shownOn)?.box;
  // A screen not described yet has no size to fit.
  const room = box?.width === 0 ? undefined : box;
  const floats = workspace.floats.map((float) => {
    const [only, ...others] = windowsIn(float.root);
    const window =
      others.length === 0
        ? after.windows.find(({ id }) => id === only)
        : undefined;
    return window?.kind === WindowKind.App
      ? limitedTo(
          float,
          floatBefore(before, window.id),
          window.minSize,
          window.maxSize,
          room,
        )
      : float;
  });
  return floats.every((float, index) => float === workspace.floats[index])
    ? workspace
    : { ...workspace, floats };
};

/** The float holding `id` before the action, if any. */
const floatBefore = (state: WindowState, id: string) =>
  state.workspaces
    .flatMap(({ floats }) => floats)
    .find((float) => floatHolds(float, id));
