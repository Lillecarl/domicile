import { useProfileMark } from "@domicile-desktop/manganese-browser/useBrowserProfile";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import type { Seat } from "@domicile-desktop/sdk/desktop/seats";
import { PreviewedWindow } from "@domicile-desktop/sdk/previewed-window";
import { PopupBoundary } from "@domicile-desktop/sdk-component-library/PopupBoundary";
import { TooltipGroup } from "@domicile-desktop/sdk-component-library/Tooltip";
import type { ReactNode } from "react";
import {
  Fragment,
  memo,
  useCallback,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { AgentSeats } from "./AgentSeats";
import { AppWindow } from "./AppWindow";
import { BrowserWindow } from "./BrowserWindow";
import type { Stretch } from "./direction";
import { Direction } from "./direction";
import { FocusGlow } from "./FocusGlow";
import { FloatBorder } from "./floating/FloatBorder";
import { FloatGrab } from "./floating/FloatGrab";
import { FloatShadow } from "./floating/FloatShadow";
import type { Float } from "./floating/float";
import { floatHolds } from "./floating/float";
import { floatBordersOf } from "./floating/float-borders";
import { castsFloatShadow, floatCovers } from "./floating/float-covers";
import { ScratchpadBackdrop } from "./floating/ScratchpadBackdrop";
import { fullscreenBoxesOf, underFullscreen } from "./fullscreen-cover";
import { GrabbingSheet } from "./GrabbingSheet";
import { GroupTitleBar } from "./GroupTitleBar";
import { GroupWell } from "./GroupWell";
import type { HandedDrag, Press } from "./handed-drag";
import { heldByAnAgent } from "./held-by-an-agent";
import { holdableWindows } from "./holdable-windows";
import type { Modifiers } from "./keyboard/useModifiers";
import { seenAt, seenClip, seenStyles } from "./overview/seen-styles";
import type { OverviewSight, Seen } from "./overview/sight";
import type {
  Geometry,
  PlacedFocusBox,
  PlacedTab,
  Placement,
  Screenful,
} from "./placement";
import { contentsOf, popupDepthOf, TILED, wellDepthOf } from "./placement";
import type { Spot } from "./pointer-warp";
import type { Popup, WindowPopup } from "./popup";
import { popupsOf } from "./popup";
import type { ClosedKind } from "./recently-closed";
import type { Rect } from "./rect";
import type { Restack } from "./restacking";
import { SelectionTint } from "./SelectionTint";
import { SettleHandoffs } from "./SettleHandoffs";
import type { ScreenBoxes } from "./screens/desk-place";
import { OnScreen, ScreenBoxesContext } from "./screens/desk-place";
import type { StageScreen } from "./screens/stage-screens";
import { useShared } from "./screens/useShared";
import type { Point } from "./settle";
import { stopSharing, useSharedWindows } from "./shared-windows";
import { SlidingScreen } from "./sliding-screen";
import { TabEdge } from "./TabEdge";
import { TabMenu } from "./TabMenu";
import { TabStrip } from "./TabStrip";
import type { Aim, DropTargets, TabTarget, Target } from "./tiled/aim";
import { bordersOf } from "./tiled/borders";
import { DropIndicator } from "./tiled/DropIndicator";
import { TileBorder } from "./tiled/TileBorder";
import { TileGrab } from "./tiled/TileGrab";
import { tabTargetsOf } from "./tiled/tab-targets";
import { titleFocus } from "./title-focus";
import type { Travel } from "./travel";
import { traveled } from "./travel";
import type { HeldTabs, StripPlace } from "./tree/frames";
import { heldOnClose, heldOnGroupClose, tabKeyOf } from "./tree/frames";
import { Layout, windowsIn } from "./tree/node";
import type { NodeRef } from "./tree/path";
import { focusedWindowIn } from "./tree/tiling";
import type { Unseen } from "./unseen";
import { pageUnseen } from "./unseen";
import { urgentWindows } from "./urgent-windows";
import { keyOf, useFocusGlows } from "./useFocusGlows";
import { useLentWindow } from "./useLentWindow";
import { useCaptured, useDiscarded } from "./useListedBrowserWindows";
import { useTabDrop } from "./useTabDrop";
import { useTravels } from "./useTravels";
import { useUnfocusedDesk } from "./useUnfocusedDesk";
import type { DrawnWindow, WindowMotions } from "./useWindowMotion";
import { useWindowMotion } from "./useWindowMotion";
import { WindowFrame } from "./WindowFrame";
import { WindowMarks } from "./WindowMarks";
import { WindowTitleBar } from "./WindowTitleBar";
import type { ShellWindow } from "./window";
import { browserIdOf, WindowKind, windowIconOf } from "./window";
import type { WindowMotion } from "./window-motion";
import { barMotion, isLeaving } from "./window-motion";
import type { PickAsk } from "./window-state";
import {
  clippedTo,
  screenClipStyles,
  slidAcross,
  slidingAcross,
} from "./window-styles";

type Props = {
  /** The window the user is working in. */
  activeId: string | undefined;
  /** Whether a dialog, such as the launcher, covers the desktop. */
  behindDialog: boolean;
  /**
   * Whether a desktop panel, such as the launcher, is open over the windows
   * and holds the keyboard.
   */
  behindPanel: boolean;
  /**
   * Whether the desk is locked. Passed to each window so none holds the
   * keyboard while the lock screen owns it. Distinct from `behindPanel`: a
   * window may hold the keyboard behind a panel, never behind the lock.
   */
  locked: boolean;
  domicile: Domicile;
  /** The floating window being dragged, if any. */
  draggingId: string | undefined;
  /** A client's move or resize, for its window's grab to run. */
  handed?: HandedDrag | undefined;
  /**
   * The window with compositor keyboard focus, or `undefined` when the shell
   * has it. Can differ from `activeId`: see `AppWindow`.
   */
  focusedId: string | undefined;
  /** Every window fullscreen by itself. See `fullscreenAlone`. */
  fullscreenIds: ReadonlySet<string>;
  /** Client windows' icon URLs, by desktop id. See `useClientIcons`. */
  clientIcons: ReadonlyMap<string, string>;
  /** Held modifiers, which decide who gets the pointer. */
  modifiers: Modifiers;
  /** A press on window `id`'s title bar or tab. */
  onBarPress: (id: string) => void;
  /**
   * Closes window `id`; `held` is the tab strip the close holds the tab
   * widths of (see `heldOnClose`).
   */
  onClose: (id: string, held: HeldTabs | undefined) => void;
  /** A press on the backdrop under scratchpad window `id`. */
  onDismiss: (id: string) => void;
  onDrop: () => void;
  /** A tiled window dropped where it was aimed, on any screen. */
  onDropOn: (id: string, aim: Aim) => void;
  /** Toggles floating from a window's title bar. */
  onFloat: (id: string) => void;
  /** Toggles fullscreen from a window's title bar. */
  onFullscreen: (id: string) => void;
  onGrab: (id: string) => void;
  /**
   * Closes every window in a group, from the tab that holds it; `held` is the
   * tab strip the close holds the tab widths of (see `heldOnGroupClose`).
   */
  onGroupClose: (group: NodeRef, held: HeldTabs | undefined) => void;
  /** A tiled group dropped where it was aimed, on any screen. */
  onGroupDropOn: (group: NodeRef, aim: Aim) => void;
  /** Toggles floating from a tab group's strip. */
  onGroupFloat: (group: NodeRef) => void;
  /** Toggles fullscreen from a tab group's strip. */
  onGroupFullscreen: (group: NodeRef) => void;
  /** A tiled group taken hold of by the empty end of its tab strip. */
  onGroupGrab: (group: NodeRef) => void;
  /**
   * The pointer entered a window. `at` tells a real pointer move from a window
   * appearing under a still pointer.
   */
  onHover: (id: string, at: Spot) => void;
  /** Client `id` drew another size than its box. See `AppWindow`. */
  onOwnSize: (id: string, by: Rect) => void;
  /**
   * Browser window `id`'s page or an extension asked for it in front. See
   * `BrowserWindow`.
   */
  onFocusRequest: (id: string) => void;
  /** A browser window's page description. See `BrowserWindow`. */
  onDescription: (window: string, description: string) => void;
  /** A browser window's page icon. See `BrowserWindow`. */
  onIcon: (window: string, icon: string) => void;
  onMove: (id: string, x: number, y: number) => void;
  /** The new-tab button past the last tab of the strip holding tab `id`. */
  onNewTab: (id: string) => void;
  /** A control on the strip holding tab `id` ran `domicile <args>`. */
  onNewTabRun: (id: string, args: readonly string[]) => void;
  /** Browser window `id`'s page entered or left fullscreen. */
  onPageFullscreen: (id: string, fullscreen: boolean) => void;
  /** Ctrl+Shift+A in a browser window. See `BrowserWindow`. */
  onSearchPages: () => void;
  /** A browser window started or stopped wanting attention. */
  onUrgent: (window: string, urgent: boolean) => void;
  /** Brings back the window closed last, from a tab's menu. */
  onReopen: () => void;
  /** Opens browser window `id`'s page again in a tab on the `edge` of its own. */
  onTabDuplicate: (id: string, edge: Direction) => void;
  /** Reloads browser window `id`'s page, from its tab's menu. */
  onTabReload: (id: string) => void;
  /** Closes each window in `ids`, from a tab's menu. */
  onTabsClose: (ids: readonly string[]) => void;
  /** A page's text, link or image dropped on a tab strip. See `useTabDrop`. */
  onTabDrop: (target: NodeRef, edge: Direction, url: string) => void;
  /** A float resized to `box`, in the page's pixels, on the screen `on`. */
  onResize: (id: string, box: Rect, on: Geometry) => void;
  /** The user clicked a window or its chrome. */
  onSelect: (id: string) => void;
  /** One move of a tiled `edge`'s drag, in the tiling of the screen `on`. */
  onStretch: (
    id: string,
    edge: Direction,
    stretch: Stretch,
    on: Geometry,
  ) => void;
  /**
   * How the overview shows each window, while it is open or closing.
   * `undefined` outside it.
   */
  overview: OverviewSight | undefined;
  /** See `WindowState.pickAsk`. */
  pickAsk: PickAsk | undefined;
  /** See `WindowState.reloadAsk`. */
  reloadAsk: PickAsk | undefined;
  /** Which kind of window `onReopen` brings back, or `undefined` for none. */
  reopens: ClosedKind | undefined;
  /** Client popups, drawn over their parent windows. */
  popups: readonly Popup[];
  /**
   * Whether the compositor has listed its windows. No window takes the
   * keyboard before then. See `WindowState.replayed`.
   */
  replayed: boolean;
  /** Each screen's box. See `ScreenBoxesContext`. */
  screenBoxes: ScreenBoxes;
  /** Every screen and what it shows. */
  screens: readonly StageScreen[];
  /**
   * The captured windows, and those agents may drive, on hidden workspaces,
   * laid out where nobody sees them so their pages draw. See `unseenOf`.
   */
  unseen: ReadonlyMap<string, Unseen>;
  /** The windows hidden in the scratchpad. */
  scratchpad: readonly string[];
  /** The open windows shown as closed. See `Shown.shut`. */
  shut: readonly string[];
  /** Whether a hidden tab's card shows a picture of its window. */
  tabPictures: boolean;
  windows: readonly ShellWindow[];
  /**
   * The workspace holding window `id`, so a window sent there flies into its
   * chip in the bar. See `useTravels`.
   */
  workspaceOf: (id: string) => string | undefined;
};

/**
 * Draws every window at the rectangle its layout gave it, across all screens.
 *
 * Renders one list for the whole desk, in opening order, so a window never
 * remounts when it moves between screens, workspaces or tiling and floating.
 * A remount would blank its portal and reload a `<webview>`. Windows without a
 * rectangle are hidden, not unmounted, for the same reason.
 *
 * Closing windows and windows of a workspace being switched away stay in the
 * list until their exit animation ends; `useWindowMotion` decides which.
 */
export const Stage = memo(
  ({
    activeId,
    behindDialog,
    behindPanel,
    clientIcons,
    domicile,
    draggingId,
    focusedId,
    fullscreenIds,
    handed,
    locked,
    modifiers: { meta, shift },
    onBarPress,
    onClose,
    onOwnSize,
    onDescription,
    onDismiss,
    onDrop,
    onDropOn,
    onFloat,
    onFocusRequest,
    onFullscreen,
    onGrab,
    onGroupClose,
    onGroupDropOn,
    onGroupFloat,
    onGroupFullscreen,
    onGroupGrab,
    onHover,
    onIcon,
    onMove,
    onNewTab,
    onNewTabRun,
    onPageFullscreen,
    onSearchPages,
    onUrgent,
    onResize,
    onReopen,
    onTabDrop,
    onTabDuplicate,
    onTabReload,
    onTabsClose,
    onSelect,
    onStretch,
    overview,
    pickAsk,
    popups,
    reloadAsk,
    reopens,
    replayed,
    scratchpad,
    screenBoxes,
    screens,
    shut,
    tabPictures,
    unseen,
    windows,
    workspaceOf,
  }: Props) => {
    const motions = useWindowMotion(
      Object.fromEntries(
        screens.map(
          ({ current, geometry, screenful: { placements, tabs } }) => [
            geometry.name,
            {
              activeId,
              current,
              overview: overview !== undefined,
              placements,
              scratchpad,
              shut,
              tabs,
              windows,
            },
          ],
        ),
      ),
    );
    // Looked up once per change rather than once per window. Apart from the
    // windows, so a retitled window keeps the drop targets every bar takes.
    const desk = useMemo(() => deskOf(screens), [screens]);
    // Shared, so a change that moves no drop target keeps every bar's.
    const targets = useShared(desk.dropTargets);
    const named = useMemo(
      () => new Map(windows.map((window) => [window.id, window])),
      [windows],
    );
    // Each client window's popups, looked up once per change.
    const popupsByApp = useMemo(
      () =>
        new Map(
          windows.flatMap((window) =>
            window.kind === WindowKind.App
              ? [[window.appId, popupsOf(popups, window.appId)] as const]
              : [],
          ),
        ),
      [popups, windows],
    );
    // Every window, with a hidden workspace's laid out in its overview tile.
    const drawn = useMemo(
      () => motions.drawn.map((window) => seenIn(window, overview, unseen)),
      [motions.drawn, overview, unseen],
    );
    const travels = useTravels(motions.drawn, workspaceOf);
    // A tab's parts travel with the windows of its group.
    const tabTravel = (tab: PlacedTab): Travel | undefined =>
      tab.strip.group.windows
        .map((id) => travels.get(id))
        .find((travel) => travel !== undefined);
    // What the overview leaves out: it is for picking, not for working.
    const working = overview === undefined;
    const lit = focusBoxShowing(screens, activeId);
    const { glows, onFaded } = useFocusGlows(lit);
    const active = motions.drawn.find(({ window }) => window.id === activeId);
    const activeMotion =
      active === undefined ? "resting" : barMotion(active.motion);
    // Drawn over every window, not by the dragged one: see `DropIndicator`.
    const [aim, setAim] = useState<Aim | undefined>(undefined);
    // The browser window whose tab's menu is open, and where.
    const [tabMenu, setTabMenu] = useState<TabMenuAt | undefined>(undefined);
    const openTabMenu = useCallback((id: string, at: Point) => {
      setTabMenu({ at, id });
    }, []);
    const menuTab = working
      ? motions.drawn.find(
          ({ motion, window }) =>
            window.id === tabMenu?.id && !isLeaving(motion),
        )
      : undefined;
    const tabDrop = useTabDrop({ onAim: setAim, onTabDrop, targets });
    // A border drag or a tiled resize grab resizes in place, so unlike a move
    // it does not fade the window. See `stageStyles`.
    const [stretching, setStretching] = useState(false);
    // The overview takes the grab's handles away before their drop.
    if (!working && stretching) {
      setStretching(false);
    }
    // Whether the running move has been pulled, which shows the grabbing
    // pointer: a click moves nothing, so it shows none. Each grab clears it.
    const [pulled, setPulled] = useState(false);
    const pull = useCallback(() => {
      setPulled(true);
    }, []);
    // The handed drag its grab already started, so a grab remounted mid-drag,
    // such as on another screen, does not start it over.
    const [taken, setTaken] = useState<HandedDrag | undefined>(undefined);
    // A press made with Meta held that landed on a window before its grab was
    // drawn, which that grab starts from as from a handed drag.
    const [metaPress, setMetaPress] = useState<HandedDrag | undefined>(
      undefined,
    );
    const offered = metaPress ?? handed;
    const handing =
      offered !== taken &&
      offered !== undefined &&
      !desk.fullscreen.has(offered.window)
        ? offered
        : undefined;
    const grabbed = useCallback(
      (id: string) => {
        setPulled(false);
        setTaken(handing);
        setMetaPress(undefined);
        onGrab(id);
      },
      [handing, onGrab],
    );
    const pressedWithMeta = useCallback(
      (id: string, press: Press, resizes: boolean) => {
        setMetaPress({ press, resizes, window: id });
      },
      [],
    );
    const groupGrabbed = useCallback(
      (group: NodeRef) => {
        setPulled(false);
        onGroupGrab(group);
      },
      [onGroupGrab],
    );
    // The window being moved, which fades. A tiled resize grab still sets
    // `draggingId`, which keeps its `TileGrab` mounted once the modifier is
    // let go.
    const movingId = stretching ? undefined : draggingId;
    // Every window the drag carries, which follow the pointer without easing.
    const held = useMemo(() => heldBy(desk, movingId), [desk, movingId]);
    const { onPlayedOut } = motions;
    const seats = useSeats(domicile);
    const lending = useLentWindow(domicile, activeId, seats);
    useUnfocusedDesk(domicile, activeId, focusedId);
    const { reached } = lending;
    const shared = useSharedWindows(domicile);
    const urgent = useMemo(() => urgentWindows(windows), [windows]);
    const stopAgent = (seatId: string) => {
      domicile.portals.stopCapturing(sessionOfSeat(seatId));
    };
    // The user's press in a window they lent an agent takes it back.
    const selected = useCallback(
      (id: string) => {
        reached(id);
        onSelect(id);
      },
      [onSelect, reached],
    );
    const holdable = useMemo(
      () => (working ? holdableWindows(motions.drawn) : []),
      [motions.drawn, working],
    );
    const tabsShown = motions.tabs.map(({ tab }) => tab);
    // What every group strip does, whether it heads a window or a tab.
    const stripActions = {
      onAim: setAim,
      onDrop,
      onGrab: grabbed,
      onGroupDropOn,
      onGroupFloat,
      onGroupFullscreen,
      onGroupGrab: groupGrabbed,
      onHover,
      onMove,
      onNewTab,
      onNewTabRun,
      onPull: pull,
      targets,
    };
    return (
      <main {...tabDrop}>
        {/* Moving from one tab's card to the next opens it at once. */}
        <TooltipGroup>
          <ScreenBoxesContext value={screenBoxes}>
            <SettleHandoffs>
              {/*
          Before every window, so each float covers its own shadow by document
          order. See `FloatShadow`. Skipped for fullscreen floats, whose shadow
          would spill onto the next display.
        */}
              {drawn.map(
                ({
                  motion,
                  placement,
                  restack,
                  rewound,
                  screen,
                  seen,
                  window,
                }) => {
                  const float = desk.floats.get(window.id);
                  return placement !== undefined &&
                    !desk.fullscreen.has(window.id) &&
                    float !== undefined ? (
                    <Sliding
                      depth={placement.depth}
                      frame={placement.frame}
                      key={window.id}
                      motion={motion}
                      on={screenNamed(desk, screen)}
                      rewound={rewound}
                      seen={seen}
                      travel={travels.get(window.id)}
                    >
                      <FloatShadow
                        depth={placement.depth}
                        dragging={stretching || held.has(window.id)}
                        frame={placement.frame}
                        hanging={float.scratchpad}
                        motion={motion}
                        restack={restack}
                      />
                    </Sliding>
                  ) : undefined;
                },
              )}
              {/*
          Before every window and glow, so the windows of each group shown in
          a tab, and their glows, lie on its well.
        */}
              {motions.tabs.map(({ motion, restack, rewound, screen, tab }) =>
                tab.well === undefined ? undefined : (
                  <Sliding
                    depth={wellDepthOf(tab.depth)}
                    frame={tab.well}
                    key={`well-${tabKeyOf(tab)}`}
                    motion={motion}
                    on={screenNamed(desk, screen)}
                    rewound={rewound}
                    seen={overview?.shown.get(screen)}
                    travel={tabTravel(tab)}
                  >
                    <GroupWell
                      // None for fullscreen floats, as for `FloatShadow`.
                      castsShadow={
                        !desk.fullscreen.has(tab.id) &&
                        castsFloatShadow(
                          desk.floats.get(tab.id),
                          tab,
                          tabsShown,
                        )
                      }
                      depth={wellDepthOf(tab.depth)}
                      dragging={stretching || held.has(tab.id)}
                      motion={motion}
                      nested={tab.strip.nested}
                      rect={tab.well}
                      restack={restack}
                    />
                  </Sliding>
                ),
              )}
              {/*
          Before every window too, so the windows at its depth cover all but
          its glow. Only the glow fading in follows the focused window's
          motion.
        */}
              {working &&
                glows.map(({ box, leaving }) => {
                  const following = leaving ? undefined : active;
                  const motion =
                    following === undefined
                      ? "resting"
                      : barMotion(following.motion);
                  return (
                    <Sliding
                      depth={box.depth}
                      frame={following?.placement?.frame}
                      key={keyOf(box)}
                      motion={motion}
                      on={screenNamed(desk, following?.screen)}
                      rewound={following?.rewound ?? 0}
                      seen={undefined}
                      travel={
                        following === undefined
                          ? undefined
                          : travels.get(following.window.id)
                      }
                    >
                      <FocusGlow
                        depth={box.depth}
                        dragging={
                          following !== undefined &&
                          (stretching ||
                            (activeId !== undefined && held.has(activeId)))
                        }
                        leaving={leaving}
                        motion={motion}
                        onFaded={() => {
                          onFaded(box);
                        }}
                        rect={box.rect}
                        restack={following?.restack}
                        windows={box.windows}
                      />
                    </Sliding>
                  );
                })}
              {drawn.map(
                ({
                  crossing,
                  focused,
                  motion,
                  placement,
                  restack,
                  revealedFrom,
                  screen,
                  seen,
                  shownRewound,
                  window,
                }) => (
                  <WindowContents
                    behindDialog={behindDialog}
                    behindPanel={behindPanel}
                    // With the modifier held, the shell takes the pointer over every
                    // grabbable window so it can catch a drag. During a drag it takes
                    // it over every window: one that kept the pointer would swallow
                    // the moves and the release, leaving the dragged window stuck.
                    // An edge drag leaves windows taking the pointer: the edge holds
                    // it, and a window takes it back only at the engine's next
                    // frame, so the moves and clicks just after the release would
                    // reach the desktop instead of the page under them.
                    clickThrough={
                      draggingId !== undefined ||
                      (meta &&
                        (desk.floats.has(window.id) ||
                          desk.targeted.has(window.id)))
                    }
                    crossing={crossing}
                    domicile={domicile}
                    dragging={stretching || held.has(window.id)}
                    fillsScreen={desk.fullscreen.has(window.id)}
                    floating={desk.floats.has(window.id)}
                    // A new page draws its first windows before the last page's
                    // tree is back, so the focused one may be on a workspace the
                    // user left. Keys typed then would reach it.
                    focused={focused && replayed && !lending.lent(window.id)}
                    fullscreen={fullscreenIds.has(window.id)}
                    hasKeyboard={window.id === focusedId}
                    heldByAnAgent={heldByAnAgent(seats, window.id)}
                    key={window.id}
                    locked={locked}
                    motion={motion}
                    onDescription={onDescription}
                    onFocusRequest={onFocusRequest}
                    onHover={onHover}
                    onIcon={onIcon}
                    // The windows that take a modifier grab. See `WindowFrame`.
                    onModifierPress={
                      working &&
                      !desk.fullscreen.has(window.id) &&
                      (desk.targeted.has(window.id) ||
                        desk.floatsFocusing.has(window.id))
                        ? pressedWithMeta
                        : undefined
                    }
                    onOwnSize={onOwnSize}
                    onPageFullscreen={onPageFullscreen}
                    onPlayedOut={onPlayedOut}
                    onSearchPages={onSearchPages}
                    onSelect={selected}
                    onUrgent={onUrgent}
                    pickAsk={
                      pickAsk?.id === window.id ? pickAsk.count : undefined
                    }
                    placement={placement}
                    popups={
                      window.kind === WindowKind.App
                        ? (popupsByApp.get(window.appId) ?? NO_POPUPS)
                        : NO_POPUPS
                    }
                    reloadAsk={
                      reloadAsk?.id === window.id ? reloadAsk.count : undefined
                    }
                    // Every window, since a tiled edge resizes the windows on
                    // both sides of it. A window whose box stays put is unaffected.
                    resizing={stretching}
                    restack={restack}
                    revealedFrom={revealedFrom}
                    rewound={shownRewound}
                    screen={screen}
                    screenBox={screenNamed(desk, screen)?.geometry.screen}
                    seen={seen}
                    travel={travels.get(window.id)}
                    underFullscreen={underFullscreen(
                      placement,
                      desk.fullscreenBoxes,
                    )}
                    window={window}
                  />
                ),
              )}
              {/*
          Tab strips, each drawn by its group's open tab, after every window's
          contents and before every bar, so the contents tuck under the strip
          and the tabs lie on it by document order. See `TabStrip`.
        */}
              {drawn.map(
                ({
                  motion,
                  placement,
                  restack,
                  screen,
                  seen,
                  shownRewound,
                  window,
                }) =>
                  placement?.strip?.open === true &&
                  placement.tabbed !== undefined &&
                  !leavesStrip(motion) ? (
                    <GroupStrip
                      depth={placement.depth}
                      dragging={stretching || held.has(window.id)}
                      float={desk.floats.get(window.id)}
                      frame={placement.frame}
                      fullscreen={groupFills(
                        screens,
                        placement.strip.group.windows,
                      )}
                      id={window.id}
                      key={window.id}
                      motion={motion}
                      on={screenNamed(desk, screen)}
                      {...stripActions}
                      restack={restack}
                      rewound={shownRewound}
                      seen={seen}
                      strip={placement.strip}
                      travel={travels.get(window.id)}
                    />
                  ) : undefined,
              )}
              {motions.tabs.map(({ motion, restack, rewound, screen, tab }) =>
                tab.active && tab.strip.open ? (
                  <GroupStrip
                    depth={tab.depth}
                    dragging={stretching || held.has(tab.id)}
                    float={desk.floats.get(tab.id)}
                    frame={tab.strip.box}
                    fullscreen={groupFills(screens, tab.strip.group.windows)}
                    id={tab.id}
                    key={`tab-${tabKeyOf(tab)}`}
                    motion={motion}
                    on={screenNamed(desk, screen)}
                    {...stripActions}
                    restack={restack}
                    rewound={rewound}
                    seen={overview?.shown.get(screen)}
                    strip={tab.strip}
                    travel={tabTravel(tab)}
                  />
                ) : undefined,
              )}
              {/*
          Every bar after every window's contents, so bars win the `z-index`
          tie by document order. A shown tab's contents tuck under its whole
          strip (see `SURFACE_TUCK`), including other windows' tabs. One
          component for tiled and floating, so the bar is not remounted when
          the window floats. See `WindowTitleBar`. A bare float has none.
        */}
              {drawn.map(
                ({
                  crossing,
                  focused,
                  motion,
                  placement,
                  restack,
                  rewound,
                  screen,
                  seen,
                  window,
                }) =>
                  placement === undefined || placement.bare ? undefined : (
                    <WindowBar
                      crossing={crossing}
                      description={descriptionOf(window)}
                      domicile={domicile}
                      dragging={stretching || held.has(window.id)}
                      float={desk.floats.get(window.id)}
                      focused={focused}
                      fullscreen={desk.fullscreen.get(window.id) === false}
                      icon={windowIconOf(window, clientIcons)}
                      isPrivate={isPrivateWindow(window)}
                      isShared={shared.has(window.id)}
                      isUrgent={urgent.has(window.id)}
                      key={window.id}
                      motion={motion}
                      onAim={setAim}
                      onClose={onClose}
                      onDrop={onDrop}
                      onDropOn={onDropOn}
                      onFloat={onFloat}
                      onFullscreen={onFullscreen}
                      onGrab={grabbed}
                      onHover={onHover}
                      onMenu={openTabMenu}
                      onMove={onMove}
                      onPlayedOut={onPlayedOut}
                      onPress={onBarPress}
                      onPull={pull}
                      placement={placement}
                      restack={restack}
                      rewound={rewound}
                      screen={screen}
                      screenBox={screenNamed(desk, screen)?.geometry.screen}
                      seen={seen}
                      tabPictures={tabPictures}
                      targets={targets}
                      travel={travels.get(window.id)}
                      window={window}
                    />
                  ),
              )}
              {/*
          After every bar, so it covers the bars at its depth by document
          order.
        */}
              {screens.flatMap((on) => {
                const hanging = working
                  ? hangingOn(motions.drawn, on)
                  : undefined;
                return hanging?.placement === undefined
                  ? []
                  : [
                      <ScratchpadBackdrop
                        depth={hanging.placement.depth - 1}
                        key={on.geometry.name}
                        motion={hanging.motion}
                        onDismiss={() => {
                          onDismiss(hanging.window.id);
                        }}
                        rewound={hanging.rewound}
                        screen={on.geometry.screen}
                      />,
                    ];
              })}
              {/*
          Tiled window borders, which resize without a modifier. After the
          windows, so a border wins the pointer over the edge it overlaps;
          before the grabs, so a modifier grab covers everything but the gaps.
        */}
              {screens.flatMap((on) =>
                bordersOf(working ? targetsOn(on) : []).map(
                  ({ edge, id, rect }) => (
                    <TileBorder
                      edge={edge}
                      id={id}
                      key={`${id}-${edge.toString()}`}
                      onDrop={() => {
                        setStretching(false);
                      }}
                      onGrab={() => {
                        setStretching(true);
                        onSelect(id);
                      }}
                      onStretch={(stretched, stretch) => {
                        onStretch(id, stretched, stretch, on.geometry);
                      }}
                      rect={rect}
                    />
                  ),
                ),
              )}
              {/*
          Floating window borders, at each float's depth so windows above cover
          them. None for fullscreen floats, alone or in a group. One set per
          float, since a floating group is one box.
        */}
              {motions.drawn.map(({ placement, screen, window }) => {
                const on = screenNamed(desk, screen);
                const floating = desk.floatsFocusing.get(window.id);
                return !working ||
                  placement === undefined ||
                  on === undefined ||
                  floating === undefined ||
                  desk.fullscreen.has(window.id)
                  ? undefined
                  : floatBordersOf(floating).map(({ cursor, grip, rect }) => (
                      <FloatBorder
                        cursor={cursor}
                        depth={placement.depth}
                        float={floating}
                        grip={grip}
                        key={`${window.id}-${grip.horizontal?.toString() ?? ""}-${grip.vertical?.toString() ?? ""}`}
                        onDrop={() => {
                          setStretching(false);
                        }}
                        onGrab={() => {
                          setStretching(true);
                          onSelect(window.id);
                        }}
                        onResize={(box) => {
                          onResize(window.id, box, on.geometry);
                        }}
                        rect={rect}
                        window={window.id}
                      />
                    ));
              })}
              {/*
          Modifier grabs, after every window and border so they cover both.

          In window order, not stacking order: stacking uses `z-index` (see
          `placedAt`), and reordering would move the capturing element when a
          grab raises its window, which makes the browser drop pointer capture.
        */}
              {motions.drawn.map(({ placement, screen, window }) => {
                const on = screenNamed(desk, screen);
                const floating = desk.floats.get(window.id);
                const onGrabThis = () => {
                  grabbed(window.id);
                };
                const handedHere =
                  handing?.window === window.id ? handing : undefined;
                const resizes = handedHere?.resizes ?? shift;
                const onHoverThis = (at: Spot) => {
                  onHover(window.id, at);
                };
                if (!working || placement === undefined || on === undefined) {
                  return undefined;
                } else {
                  return (
                    <Fragment key={window.id}>
                      {floating === undefined &&
                        desk.targeted.has(window.id) &&
                        (meta ||
                          window.id === draggingId ||
                          handedHere !== undefined) && (
                          <TileGrab
                            frame={placement.frame}
                            handed={handedHere?.press}
                            id={window.id}
                            onAim={setAim}
                            onDrop={() => {
                              setStretching(false);
                              onDrop();
                            }}
                            onDropOn={(aim) => {
                              onDropOn(window.id, aim);
                            }}
                            onGrab={(resizing) => {
                              setStretching(resizing);
                              onGrabThis();
                            }}
                            onHover={onHoverThis}
                            onPull={pull}
                            onStretch={(edge, stretch) => {
                              onStretch(window.id, edge, stretch, on.geometry);
                            }}
                            resizes={resizes}
                            targets={targets}
                          />
                        )}
                      {/*
                  One grab per float, like its borders.
                */}
                      {floating !== undefined &&
                        focusedWindowIn(floating.root) === window.id &&
                        (meta ||
                          window.id === draggingId ||
                          handedHere !== undefined) && (
                          <FloatGrab
                            depth={placement.depth}
                            float={floating}
                            handed={handedHere?.press}
                            onDrop={() => {
                              setStretching(false);
                              onDrop();
                            }}
                            onGrab={(resizing) => {
                              setStretching(resizing);
                              onGrabThis();
                            }}
                            onHover={onHoverThis}
                            onMove={(x, y) => {
                              onMove(window.id, x, y);
                            }}
                            onPull={pull}
                            onResize={(box) => {
                              onResize(window.id, box, on.geometry);
                            }}
                            resizes={resizes}
                            window={window.id}
                          />
                        )}
                    </Fragment>
                  );
                }
              })}
              {/*
          Tabs of tabbed and stacking containers. Each tab is titled after, and
          selects, the window its container last focused.
        */}
              {motions.tabs.map(
                ({ focused, motion, restack, rewound, screen, tab }) => {
                  const tabbed = windowNamed(named, tab.id);
                  return (
                    <ContainerTab
                      description={descriptionOf(tabbed)}
                      dragging={stretching || held.has(tab.id)}
                      floating={desk.floats.has(tab.id)}
                      focused={focused}
                      // Always false: a fullscreen workspace draws no tabs. See
                      // `placement.ts`.
                      fullscreen={desk.fullscreen.get(tab.id) === false}
                      icon={windowIconOf(tabbed, clientIcons)}
                      isPrivate={isPrivateWindow(tabbed)}
                      isShared={tab.windows.some((id) => shared.has(id))}
                      isUrgent={tab.windows.some((id) => urgent.has(id))}
                      key={tabKeyOf(tab)}
                      motion={motion}
                      on={screenNamed(desk, screen)}
                      onAim={setAim}
                      onClose={onGroupClose}
                      onDrop={onDrop}
                      onDropOn={onGroupDropOn}
                      onFloat={onFloat}
                      onFullscreen={onFullscreen}
                      onGrab={groupGrabbed}
                      onPlayedOut={onPlayedOut}
                      onPull={pull}
                      onSelect={selected}
                      restack={restack}
                      rewound={rewound}
                      screen={screen}
                      seen={overview?.shown.get(screen)}
                      tab={tab}
                      targets={targets}
                      title={tabbed.title}
                      travel={tabTravel(tab)}
                    />
                  );
                },
              )}
              {/*
          After every window and tab, at the depth of popups, so it
          covers the selected container's windows and every tab. It follows
          the focused window as its glow does.
        */}
              {working && lit?.selection !== undefined && (
                <Sliding
                  depth={popupDepthOf(lit.depth)}
                  frame={active?.placement?.frame}
                  motion={activeMotion}
                  on={screenNamed(desk, active?.screen)}
                  rewound={active?.rewound ?? 0}
                  seen={undefined}
                  travel={
                    active === undefined
                      ? undefined
                      : travels.get(active.window.id)
                  }
                >
                  <SelectionTint
                    depth={popupDepthOf(lit.depth)}
                    dragging={
                      stretching ||
                      (activeId !== undefined && held.has(activeId))
                    }
                    motion={activeMotion}
                    rect={lit.selection}
                    restack={active?.restack}
                  />
                </Sliding>
              )}
              {/*
          After every window and tab, each at its window's popups' depth, so
          it covers its window and the windows above stay above.
        */}
              <WindowMarks
                fillsScreen={(id) => desk.fullscreen.has(id)}
                onStop={stopAgent}
                onStopSharing={(id) => {
                  stopSharing(domicile, id);
                }}
                onTakeOver={({ appId, id }) => {
                  domicile.seats.takeOver(appId);
                  // As their click in the window does.
                  selected(id);
                }}
                seats={seats ?? NO_SEATS}
                shared={shared}
                windows={holdable}
              />
              <AgentSeats
                onAnswer={lending.answer}
                onGiveBack={domicile.seats.giveBack}
                onStop={stopAgent}
                seats={seats ?? NO_SEATS}
                windows={holdable}
              />
              {working && aim !== undefined && <DropIndicator aim={aim} />}
              {/* Outside every window, so a press on it is no press on its tab. */}
              {tabMenu !== undefined && menuTab !== undefined && (
                <PopupBoundary
                  box={screenNamed(desk, menuTab.screen)?.geometry.screen}
                >
                  <TabMenu
                    at={tabMenu.at}
                    onClose={onTabsClose}
                    onDismiss={() => {
                      setTabMenu(undefined);
                    }}
                    onDuplicate={() => {
                      onTabDuplicate(
                        tabMenu.id,
                        menuTab.placement?.tabbed === Layout.Stacking
                          ? Direction.Down
                          : Direction.Right,
                      );
                    }}
                    onReload={() => {
                      onTabReload(tabMenu.id);
                    }}
                    onReopen={onReopen}
                    reopens={reopens}
                    strip={menuTab.placement?.strip}
                    tabbed={menuTab.placement?.tabbed}
                    window={menuTab.window}
                  />
                </PopupBoundary>
              )}
              {movingId !== undefined && pulled && <GrabbingSheet />}
            </SettleHandoffs>
          </ScreenBoxesContext>
        </TooltipGroup>
      </main>
    );
  },
);

/** A right click on browser window `id`'s tab. */
type TabMenuAt = { at: Point; id: string };

/**
 * The stage's lookups, built once per change to the screens rather than
 * searched once per window.
 */
type Desk = {
  /** What a tiled window can be dropped on, on every screen. */
  dropTargets: DropTargets;
  /** The float holding each floating window. */
  floats: ReadonlyMap<string, Float>;
  /** Each float by the window it focuses, which its borders hang on. */
  floatsFocusing: ReadonlyMap<string, Float>;
  /** Each fullscreen window, and whether it is fullscreen in a group. */
  fullscreen: ReadonlyMap<string, boolean>;
  /** The boxes those fill. */
  fullscreenBoxes: readonly Rect[];
  screens: ReadonlyMap<string, StageScreen>;
  /** The visible tiled windows, which drag, drop and take the modifier grab. */
  targeted: ReadonlySet<string>;
};

const deskOf = (screens: readonly StageScreen[]): Desk => {
  // Reversed, so the first float holding a window wins, as `find` would.
  const floats = screens.flatMap((screen) => screen.floats).toReversed();
  const targets = screens.flatMap(({ screenful }) =>
    tiledTargets(screenful.placements),
  );
  return {
    dropTargets: {
      floats: floatCovers(screens),
      screens: emptyScreens(screens),
      tabs: tabTargets(screens),
      windows: targets,
    },
    floats: new Map(
      floats.flatMap((float) =>
        windowsIn(float.root).map((id) => [id, float] as const),
      ),
    ),
    floatsFocusing: new Map(
      floats.map((float) => [focusedWindowIn(float.root), float] as const),
    ),
    fullscreen: new Map(
      screens.flatMap(({ fullscreen }) =>
        fullscreen === undefined
          ? []
          : fullscreen.windows.map((id) => [id, fullscreen.group] as const),
      ),
    ),
    fullscreenBoxes: fullscreenBoxesOf(screens),
    screens: new Map(screens.map((screen) => [screen.geometry.name, screen])),
    targeted: new Set(targets.map(({ id }) => id)),
  };
};

/** No agents' seats, before the compositor lists them. */
const NO_SEATS: readonly Seat[] = [];

/** Every agent's seat, following each change. See `AgentSeats`. */
/** The agent session seat `seatId` (`agent-<session>`) is for. */
const sessionOfSeat = (seatId: string): number => {
  const session = Number(seatId.slice("agent-".length));
  if (!seatId.startsWith("agent-") || !Number.isInteger(session)) {
    throw new Error(`${seatId} is not an agent seat's id`);
  }
  return session;
};

const useSeats = (domicile: Domicile): readonly Seat[] | undefined => {
  const subscribe = useCallback(
    (changed: () => void) => domicile.seats.on("change", changed),
    [domicile],
  );
  return useSyncExternalStore(subscribe, () => domicile.seats.list);
};

/** No popups, shared so a window without any keeps its memoized render. */
const NO_POPUPS: readonly WindowPopup[] = [];

type WindowContentsProps = {
  /** See `BrowserWindow`. */
  behindDialog: boolean;
  behindPanel: boolean;
  /** Whether the desk is locked, so this window holds no keyboard. */
  locked: boolean;
  clickThrough: boolean;
  /** See `DrawnWindow.crossing`. */
  crossing: boolean;
  domicile: Domicile;
  dragging: boolean;
  floating: boolean;
  focused: boolean;
  /** Whether it fills its screen, alone or in its group. */
  fillsScreen: boolean;
  fullscreen: boolean;
  hasKeyboard: boolean;
  heldByAnAgent: boolean;
  motion: WindowMotion;
  onOwnSize: (id: string, by: Rect) => void;
  onDescription: (window: string, description: string) => void;
  onFocusRequest: (id: string) => void;
  onHover: (id: string, at: Spot) => void;
  onIcon: (window: string, icon: string) => void;
  /**
   * Starts its grab from a press made with Meta held, as a resize if Shift was
   * held too, or `undefined` for a window with no grab. See `WindowFrame`.
   */
  onModifierPress:
    | ((id: string, press: Press, resizes: boolean) => void)
    | undefined;
  onPageFullscreen: (id: string, fullscreen: boolean) => void;
  onSearchPages: () => void;
  /** A browser window started or stopped wanting attention. */
  onUrgent: (window: string, urgent: boolean) => void;
  onPlayedOut: WindowMotions["onPlayedOut"];
  onSelect: (id: string) => void;
  /** See `BrowserWindow`. */
  pickAsk: number | undefined;
  /** See `BrowserWindow`. */
  reloadAsk: number | undefined;
  placement: Placement | undefined;
  /** Its client's popups. See `AppWindow`. */
  popups: readonly WindowPopup[];
  /** See `AppWindow`. */
  resizing: boolean;
  restack: Restack | undefined;
  /** See `DrawnWindow.revealedFrom`. */
  revealedFrom: Point | undefined;
  /** How far into its motion it starts. See `DrawnWindow.rewound`. */
  rewound: number;
  screen: string | undefined;
  /** The box of the screen it is drawn on. */
  screenBox: Rect | undefined;
  /** How the overview shows it, if open. */
  seen: Seen | undefined;
  /** Where it travels as it opens or leaves. See `useTravels`. */
  travel: Travel | undefined;
  /** See `BrowserWindow`. */
  underFullscreen: boolean;
  window: ShellWindow;
};

/**
 * One window's contents. Memoized, with callbacks that take the window's id,
 * so a change to one window redraws only that window.
 */
const WindowContents = memo(
  ({
    behindDialog,
    behindPanel,
    clickThrough,
    crossing,
    domicile,
    dragging,
    fillsScreen,
    floating,
    focused,
    fullscreen,
    hasKeyboard,
    heldByAnAgent,
    locked,
    motion,
    onOwnSize,
    onDescription,
    onFocusRequest,
    onHover,
    onIcon,
    onModifierPress,
    onPageFullscreen,
    onSearchPages,
    onUrgent,
    onPlayedOut,
    onSelect,
    pickAsk,
    placement,
    popups,
    reloadAsk,
    resizing,
    restack,
    revealedFrom,
    rewound,
    screen,
    screenBox,
    seen,
    travel,
    underFullscreen,
    window,
  }: WindowContentsProps) => {
    const { id } = window;
    const captured = useCaptured(
      domicile,
      window.kind === WindowKind.App ? undefined : engineWindowOf(id),
    );
    const contents = contentsOf(placement, motion, captured);
    const hovered = useCallback(
      (at: Spot) => {
        onHover(id, at);
      },
      [id, onHover],
    );
    const reached = useCallback(() => {
      onSelect(id);
    }, [id, onSelect]);
    const asked = useCallback(() => {
      onFocusRequest(id);
    }, [id, onFocusRequest]);
    const ownSizeDrawn = useCallback(
      (by: Rect) => {
        onOwnSize(id, by);
      },
      [id, onOwnSize],
    );
    const pressedWithMeta = useMemo(
      () =>
        onModifierPress === undefined
          ? undefined
          : (press: Press, resizes: boolean) => {
              onModifierPress(id, press, resizes);
            },
      [id, onModifierPress],
    );
    const ended = useCallback(() => {
      onPlayedOut(id, motion, screen, "contents");
    }, [id, motion, onPlayedOut, screen]);
    // A hidden workspace's window coming into the overview draws again, and
    // the engine would hold the desk for it as a workspace switch's would.
    // See `isSlidingIn`.
    const unheld = resizing || seen?.arriving !== undefined;
    const pageFilled = useCallback(
      (fullscreen: boolean) => {
        onPageFullscreen(id, fullscreen);
      },
      [id, onPageFullscreen],
    );
    return (
      <OnScreen value={screen}>
        <WindowFrame
          depth={contents?.depth ?? 0}
          fillsScreen={fillsScreen}
          frame={placement?.frame}
          motion={motion}
          onHover={hovered}
          onModifierPress={pressedWithMeta}
          onReach={reached}
          revealedFrom={revealedFrom}
          rewound={rewound}
          screen={screenBox}
          seen={seen}
          travel={travel}
        >
          {(motion === "opening-tab" || motion === "closing-tab") &&
            contents !== undefined &&
            placement !== undefined && (
              <TabEdge
                depth={contents.depth}
                frame={placement.frame}
                motion={motion}
                rect={contents.rect}
                tab={placement.bar}
              />
            )}
          {window.kind === WindowKind.App ? (
            <AppWindow
              appId={window.appId}
              bare={placement?.bare ?? false}
              behindPanel={behindPanel}
              clickThrough={clickThrough}
              crossing={crossing}
              cursor={window.cursorImage ?? window.cursor}
              depth={contents?.depth ?? 0}
              domicile={domicile}
              dragging={dragging}
              floating={floating}
              focused={focused}
              frame={placement?.frame}
              fullscreen={fullscreen}
              hasKeyboard={hasKeyboard}
              maxSize={window.maxSize}
              motion={motion}
              onMotionEnded={ended}
              onOwnSize={ownSizeDrawn}
              popups={popups}
              rect={contents?.rect}
              resizing={unheld}
              restack={restack}
              syncedFrame={window.syncedFrame}
              tab={placement?.bar}
            />
          ) : (
            <BrowserWindow
              barHiddenAt={window.barHiddenAt}
              behindDialog={behindDialog}
              behindPanel={behindPanel}
              clickThrough={clickThrough}
              covered={placement?.behind !== undefined}
              crossing={crossing}
              depth={contents?.depth ?? 0}
              domicile={domicile}
              dragging={dragging}
              focused={focused}
              frame={placement?.frame}
              fullscreen={fullscreen}
              heldByAnAgent={heldByAnAgent}
              isPrivate={window.isPrivate}
              locked={locked}
              motion={motion}
              onDescription={onDescription}
              onFocusRequest={asked}
              onIcon={onIcon}
              onMotionEnded={ended}
              onPageFullscreen={pageFilled}
              onReach={reached}
              onSearchPages={onSearchPages}
              onUrgent={onUrgent}
              pickAsk={pickAsk}
              popupWindow={window.popupWindow}
              rect={contents?.rect}
              reloadAsk={reloadAsk}
              resizing={unheld}
              restack={restack}
              tab={placement?.bar}
              underFullscreen={underFullscreen}
              unseen={pageUnseen(placement, seen)}
              window={engineWindowOf(id)}
            />
          )}
        </WindowFrame>
      </OnScreen>
    );
  },
);

type WindowBarProps = {
  /** See `DrawnWindow.crossing`. */
  crossing: boolean;
  /**
   * Where a browser window's page's profile and state come from, for its
   * mark, and what draws a hidden tab's window in its card.
   */
  domicile: Pick<Domicile, "browser" | "capture">;
  description: string | undefined;
  dragging: boolean;
  float: Float | undefined;
  /** Whether it is a private browser window. */
  isPrivate: boolean;
  /** Whether the window is shared. See `TitleBar`. */
  isShared: boolean;
  /** Whether the window wants the user's attention. See `TitleBar`. */
  isUrgent: boolean;
  focused: boolean;
  fullscreen: boolean;
  icon: string | undefined;
  motion: WindowMotion;
  onAim: (aim: Aim | undefined) => void;
  onClose: (id: string, held: HeldTabs | undefined) => void;
  onDrop: () => void;
  onDropOn: (id: string, aim: Aim) => void;
  onFloat: (id: string) => void;
  onFullscreen: (id: string) => void;
  onGrab: (id: string) => void;
  onHover: (id: string, at: Spot) => void;
  /** Opens a browser window's tab's menu at a point. */
  onMenu: (id: string, at: Point) => void;
  onMove: (id: string, x: number, y: number) => void;
  onPlayedOut: WindowMotions["onPlayedOut"];
  onPress: (id: string) => void;
  onPull: () => void;
  placement: Placement;
  restack: Restack | undefined;
  /** How far into its motion it starts. See `DrawnWindow.rewound`. */
  rewound: number;
  screen: string | undefined;
  /** The box of the screen it is drawn on. */
  screenBox: Rect | undefined;
  /** How the overview shows it, if open. */
  seen: Seen | undefined;
  /** See `Props.tabPictures`. */
  tabPictures: boolean;
  targets: DropTargets;
  /** Where it travels as it opens or leaves. See `useTravels`. */
  travel: Travel | undefined;
  window: ShellWindow;
};

/** One window's title bar, memoized as {@link WindowContents} is. */
const WindowBar = memo(
  ({
    crossing,
    description,
    domicile,
    dragging,
    float,
    focused,
    isPrivate,
    isShared,
    isUrgent,
    fullscreen,
    icon,
    motion,
    onAim,
    onClose,
    onDrop,
    onDropOn,
    onFloat,
    onFullscreen,
    onGrab,
    onHover,
    onMenu,
    onMove,
    onPlayedOut,
    onPress,
    onPull,
    placement,
    restack,
    rewound,
    screen,
    screenBox,
    seen,
    tabPictures,
    targets,
    travel,
    window,
  }: WindowBarProps) => {
    const { id } = window;
    const engineId =
      window.kind === WindowKind.Browser ? engineWindowOf(id) : undefined;
    const mark = useProfileMark(domicile, engineId);
    // A discarded page would load again to be drawn, so its card has no
    // picture.
    const discarded = useDiscarded(domicile, engineId);
    const preview =
      discarded || !tabPictures
        ? undefined
        : { draw: domicile.capture.preview, window: previewedOf(window) };
    const hovered = useCallback(
      (at: Spot) => {
        onHover(id, at);
      },
      [id, onHover],
    );
    const reached = useCallback(() => {
      onPress(id);
    }, [id, onPress]);
    const ended = useCallback(() => {
      onPlayedOut(id, motion, screen, "bar");
    }, [id, motion, onPlayedOut, screen]);
    const closed = useCallback(() => {
      onClose(id, heldOnClose(placement));
    }, [id, onClose, placement]);
    const droppedOn = useCallback(
      (aim: Aim) => {
        onDropOn(id, aim);
      },
      [id, onDropOn],
    );
    const floated = useCallback(() => {
      onFloat(id);
    }, [id, onFloat]);
    const filled = useCallback(() => {
      onFullscreen(id);
    }, [id, onFullscreen]);
    const grabbed = useCallback(() => {
      onGrab(id);
    }, [id, onGrab]);
    const menuOpened = useCallback(
      (at: Point) => {
        onMenu(id, at);
      },
      [id, onMenu],
    );
    const moved = useCallback(
      (x: number, y: number) => {
        onMove(id, x, y);
      },
      [id, onMove],
    );
    return (
      <OnScreen value={screen}>
        <WindowFrame
          depth={placement.depth}
          fillsScreen={fullscreen}
          frame={placement.frame}
          motion={motion}
          onHover={hovered}
          // The bar takes no modifier press: its own drag moves the window.
          onModifierPress={undefined}
          onReach={reached}
          revealedFrom={undefined}
          rewound={rewound}
          screen={screenBox}
          seen={seen}
          travel={travel}
        >
          <WindowTitleBar
            crossing={crossing}
            depth={placement.depth}
            description={description}
            dragging={dragging}
            float={float}
            // A hidden tab is not highlighted with its `focus parent` group, or
            // it would look open beside the shown tab. Container tabs are
            // handled in `ContainerTab`.
            focus={titleFocus({
              hasKeyboard: focused,
              inSelection:
                placement.selected && placement.surface !== undefined,
              isTab: placement.tabbed !== undefined,
              shownByContainer: false,
            })}
            frame={placement.frame}
            fullscreen={fullscreen}
            icon={icon}
            isPrivate={isPrivate}
            isShared={isShared}
            isUrgent={isUrgent}
            mark={mark}
            motion={barMotion(motion)}
            onAim={onAim}
            onClose={closed}
            onDrop={onDrop}
            onDropOn={droppedOn}
            onFloat={floated}
            onFullscreen={filled}
            onGrab={grabbed}
            onMenu={window.kind === WindowKind.Browser ? menuOpened : undefined}
            onMotionEnded={ended}
            onMove={moved}
            onPull={onPull}
            preview={preview}
            rect={placement.bar}
            restack={restack}
            strip={placement.strip}
            tabbed={placement.tabbed}
            targets={targets}
            title={window.title}
            window={id}
          />
        </WindowFrame>
      </OnScreen>
    );
  },
);

type ContainerTabProps = {
  /** The page description of the window the tab is named after. */
  description: string | undefined;
  /** Whether the window the tab is named after is a private one. */
  isPrivate: boolean;
  /** Whether a window in the group is shared. See `TitleBar`. */
  isShared: boolean;
  /** Whether a window in the group wants attention. See `TitleBar`. */
  isUrgent: boolean;
  dragging: boolean;
  floating: boolean;
  focused: boolean;
  fullscreen: boolean;
  icon: string | undefined;
  motion: WindowMotion;
  on: StageScreen | undefined;
  onAim: (aim: Aim | undefined) => void;
  /** Closes the tab's group, every window in it, holding the strip's widths. */
  onClose: (group: NodeRef, held: HeldTabs | undefined) => void;
  onDrop: () => void;
  /** The tab's group dropped where it was aimed. */
  onDropOn: (group: NodeRef, aim: Aim) => void;
  onFloat: (id: string) => void;
  onFullscreen: (id: string) => void;
  /** The tab's group taken hold of. */
  onGrab: (group: NodeRef) => void;
  onPlayedOut: WindowMotions["onPlayedOut"];
  onPull: () => void;
  onSelect: (id: string) => void;
  restack: Restack | undefined;
  /** How far into its motion it starts. See `DrawnWindow.rewound`. */
  rewound: number;
  screen: string;
  /** How the overview shows it, if open. */
  seen: Seen | undefined;
  tab: PlacedTab;
  targets: DropTargets;
  /** The title of the window the tab is named after. */
  title: string;
  /** Where it travels as it opens or leaves. See `useTravels`. */
  travel: Travel | undefined;
};

/** A container's tab, memoized as {@link WindowContents} is. */
const ContainerTab = memo(
  ({
    description,
    dragging,
    isPrivate,
    isShared,
    isUrgent,
    floating,
    focused,
    fullscreen,
    icon,
    motion,
    on,
    onAim,
    onClose,
    onDrop,
    onDropOn,
    onFloat,
    onFullscreen,
    onGrab,
    onPlayedOut,
    onPull,
    onSelect,
    restack,
    rewound,
    screen,
    seen,
    tab,
    targets,
    title,
    travel,
  }: ContainerTabProps) => {
    const { id, node } = tab;
    const closed = useCallback(() => {
      onClose(node, heldOnGroupClose(tab));
    }, [node, onClose, tab]);
    const droppedOn = useCallback(
      (aim: Aim) => {
        onDropOn(node, aim);
      },
      [node, onDropOn],
    );
    const grabbed = useCallback(() => {
      onGrab(node);
    }, [node, onGrab]);
    const floated = useCallback(() => {
      onFloat(id);
    }, [id, onFloat]);
    const filled = useCallback(() => {
      onFullscreen(id);
    }, [id, onFullscreen]);
    const ended = useCallback(() => {
      onPlayedOut(id, motion, screen, "bar");
    }, [id, motion, onPlayedOut, screen]);
    const pressed = useCallback(() => {
      onSelect(id);
    }, [id, onSelect]);
    return (
      <Sliding
        depth={tab.depth}
        frame={undefined}
        motion={motion}
        on={on}
        rewound={rewound}
        seen={seen}
        travel={travel}
      >
        <GroupTitleBar
          depth={tab.depth}
          description={description}
          dragging={dragging}
          floating={floating}
          // The shown tab of an unfocused container must not use the accent,
          // which marks keyboard focus.
          focus={titleFocus({
            hasKeyboard: focused,
            inSelection: tab.selected && tab.active,
            isTab: true,
            shownByContainer: tab.active,
          })}
          // A tab is all its window shows, so it scales about its own middle.
          frame={tab.rect}
          fullscreen={fullscreen}
          group={{ layout: tab.group, windows: tab.windows }}
          icon={icon}
          isPrivate={isPrivate}
          isShared={isShared}
          isUrgent={isUrgent}
          motion={motion}
          node={node}
          onAim={onAim}
          onClose={closed}
          onDrop={onDrop}
          onDropOn={droppedOn}
          onFloat={floated}
          onFullscreen={filled}
          onGrab={grabbed}
          onMiddleClick={closed}
          onMotionEnded={ended}
          onPress={pressed}
          onPull={onPull}
          rect={tab.rect}
          restack={restack}
          strip={tab.strip}
          tabbed={tab.tabbed}
          targets={targets}
          title={title}
          window={id}
        />
      </Sliding>
    );
  },
);

/**
 * Gives its children the distances that slide `frame` off screen `on`, and
 * clips them to it during a workspace switch, outside and inside the slide
 * (see `clippedAlong`). See `screenClipStyles`. In the
 * overview, shows them through their tile; see `seenAt`.
 */
const Sliding = ({
  children,
  depth,
  frame,
  motion,
  on,
  rewound,
  seen,
  travel,
}: {
  children: ReactNode;
  /** The depth of the part it holds. */
  depth: number;
  frame: Rect | undefined;
  motion: WindowMotion;
  on: StageScreen | undefined;
  rewound: number;
  seen: Seen | undefined;
  /** Where its window travels as it opens or leaves. See `useTravels`. */
  travel: Travel | undefined;
}) => (
  <div
    className={screenClipStyles}
    style={{
      ...traveled(travel),
      ...(on === undefined
        ? {}
        : {
            ...slidAcross(on.geometry.screen, frame, motion, rewound),
            ...clippedTo(on.geometry.screen, motion),
            ...seenClip(seen, on.geometry.screen, depth),
          }),
    }}
  >
    <div
      className={seenStyles({
        arriving: seen?.arriving !== undefined,
        seen: seen !== undefined,
        shut: seen?.shut ?? false,
      })}
      style={seenAt(seen, on?.geometry.screen)}
    >
      <SlidingScreen
        value={
          on === undefined
            ? undefined
            : slidingAcross(on.geometry.screen, motion)
        }
      >
        <OnScreen value={on?.geometry.name}>{children}</OnScreen>
      </SlidingScreen>
    </div>
  </div>
);

/**
 * The scratchpad window shown on screen `on`, or one sliding off it back to the
 * scratchpad, if any.
 */
const hangingOn = (
  drawn: readonly DrawnWindow[],
  on: StageScreen,
): DrawnWindow | undefined =>
  drawn.find(
    ({ motion, screen, window }) =>
      screen === on.geometry.name &&
      (motion === "stowing" ||
        on.floats.some(
          (float) => float.scratchpad && floatHolds(float, window.id),
        )),
  );

type GroupStripProps = {
  depth: number;
  dragging: boolean;
  float: Float | undefined;
  /** The open window's whole box. See `TabStrip`. */
  frame: Rect;
  fullscreen: boolean;
  /** The open tab's window, which draws the strip. */
  id: string;
  motion: WindowMotion;
  on: StageScreen | undefined;
  onAim: (aim: Aim | undefined) => void;
  onDrop: () => void;
  onGrab: (id: string) => void;
  onGroupDropOn: (group: NodeRef, aim: Aim) => void;
  onGroupFloat: (group: NodeRef) => void;
  onGroupFullscreen: (group: NodeRef) => void;
  onGroupGrab: (group: NodeRef) => void;
  onHover: (id: string, at: Spot) => void;
  onMove: (id: string, x: number, y: number) => void;
  onNewTab: (id: string) => void;
  onNewTabRun: (id: string, args: readonly string[]) => void;
  onPull: () => void;
  restack: Restack | undefined;
  rewound: number;
  /** How the overview shows it, if open. */
  seen: Seen | undefined;
  strip: StripPlace;
  targets: DropTargets;
  /** Where it travels as it opens or leaves. See `useTravels`. */
  travel: Travel | undefined;
};

/**
 * A group's tab strip, drawn by its open tab, memoized as
 * {@link WindowContents} is.
 */
const GroupStrip = memo(
  ({
    depth,
    dragging,
    float,
    frame,
    fullscreen,
    id,
    motion,
    on,
    onAim,
    onDrop,
    onGrab,
    onGroupDropOn,
    onGroupFloat,
    onGroupFullscreen,
    onGroupGrab,
    onHover,
    onMove,
    onNewTab,
    onNewTabRun,
    onPull,
    restack,
    rewound,
    seen,
    strip,
    targets,
    travel,
  }: GroupStripProps) => {
    const { moves, node } = strip.group;
    const floating = float !== undefined;
    const droppedOn = useCallback(
      (aim: Aim) => {
        onGroupDropOn(moves, aim);
      },
      [moves, onGroupDropOn],
    );
    const floated = useCallback(() => {
      onGroupFloat(node);
    }, [node, onGroupFloat]);
    const filled = useCallback(() => {
      onGroupFullscreen(node);
    }, [node, onGroupFullscreen]);
    // A float moves as one box, by any of its windows.
    const grabbed = useCallback(() => {
      if (floating) {
        onGrab(id);
      } else {
        onGroupGrab(moves);
      }
    }, [floating, id, moves, onGrab, onGroupGrab]);
    // Focus follows the pointer onto the group's open window.
    const hovered = useCallback(
      (at: Spot) => {
        onHover(id, at);
      },
      [id, onHover],
    );
    const moved = useCallback(
      (x: number, y: number) => {
        onMove(id, x, y);
      },
      [id, onMove],
    );
    const tabbed = useCallback(() => {
      onNewTab(id);
    }, [id, onNewTab]);
    const ran = useCallback(
      (args: readonly string[]) => {
        onNewTabRun(id, args);
      },
      [id, onNewTabRun],
    );
    return (
      <Sliding
        depth={depth}
        frame={frame}
        motion={motion}
        on={on}
        rewound={rewound}
        seen={seen}
        travel={travel}
      >
        <TabStrip
          box={strip.box}
          depth={depth}
          dragging={dragging}
          end={strip.end}
          endDivided={strip.endDivided}
          float={float}
          frame={frame}
          fullscreen={fullscreen}
          group={strip.group}
          motion={motion}
          nested={strip.nested}
          onAim={onAim}
          onDrop={onDrop}
          onDropOn={droppedOn}
          onFloat={floated}
          onFullscreen={filled}
          onGrab={grabbed}
          onHover={hovered}
          onMove={moved}
          onNewTab={tabbed}
          onPull={onPull}
          onRun={ran}
          restack={restack}
          targets={targets}
        />
      </Sliding>
    );
  },
);

/**
 * Whether a window playing `motion` leaves its strip while the strip stays:
 * a tab closing or sent away, not its whole group.
 */
const leavesStrip = (motion: WindowMotion): boolean =>
  motion === "closing-tab" || motion === "sending-tab";

/**
 * The windows a drag of `id` carries with the pointer: a float's every window.
 * A dragged tiled window stays in its slot until it moves, so it eases there.
 */
const heldBy = (desk: Desk, id: string | undefined): ReadonlySet<string> => {
  const float = id === undefined ? undefined : desk.floats.get(id);
  return new Set(float === undefined ? [] : windowsIn(float.root));
};

/** Whether the group of `windows` is fullscreen. */
const groupFills = (
  screens: readonly StageScreen[],
  windows: readonly string[],
): boolean =>
  screens.some(
    ({ fullscreen }) =>
      fullscreen?.group === true &&
      fullscreen.windows.join() === windows.join(),
  );

/** The screen named `name`, if any. */
const screenNamed = (
  desk: Desk,
  name: string | undefined,
): StageScreen | undefined =>
  name === undefined ? undefined : desk.screens.get(name);

/** The tiled windows on screen `on` that a tiled window can be dropped on. */
const targetsOn = (on: StageScreen | undefined): readonly Target[] =>
  on === undefined ? [] : tiledTargets(on.screenful.placements);

/**
 * The visible tiled windows, which can be dragged and dropped on. Excludes
 * hidden tabs and fullscreen windows.
 */
const tiledTargets = (placements: Screenful["placements"]): readonly Target[] =>
  placements
    .filter(({ depth, surface }) => depth === TILED && surface !== undefined)
    .map(({ frame, id }) => ({ frame, id }));

/**
 * Every tab, tiled or floating, hidden ones too, which a window or group can be
 * dropped beside. Excludes fullscreen screens, whose windows are hidden.
 */
const tabTargets = (screens: readonly StageScreen[]): readonly TabTarget[] =>
  screens
    .filter(({ fullscreen }) => fullscreen === undefined)
    .flatMap(({ screenful }) => tabTargetsOf(screenful));

/**
 * The screens with no tiled window to drop on, which a dropped window fills.
 * Excludes fullscreen ones, whose tiling is hidden.
 */
const emptyScreens = (
  screens: readonly StageScreen[],
): DropTargets["screens"] =>
  screens
    .filter(
      ({ fullscreen, screenful }) =>
        fullscreen === undefined &&
        tiledTargets(screenful.placements).length === 0,
    )
    .map(({ geometry }) => ({
      area: geometry.workspace,
      name: geometry.name,
    }));

/**
 * The focus box of whichever screen shows window `id`. It is around `id` unless
 * `id` is a scratchpad window; see `focusBoxIn`.
 */
const focusBoxShowing = (
  screens: readonly StageScreen[],
  id: string | undefined,
): PlacedFocusBox | undefined =>
  screens.find(({ screenful }) =>
    screenful.placements.some((placement) => placement.id === id),
  )?.screenful.focusBox;

/**
 * Window `id`, which a container's tab is named and marked after.
 *
 * Throws if the window is missing: the layout and window list update
 * together, so a missing window means inconsistent shell state.
 */
const windowNamed = (
  windows: ReadonlyMap<string, ShellWindow>,
  id: string,
): ShellWindow => {
  const window = windows.get(id);
  if (window === undefined) {
    throw new Error(`shell: no window ${id} to name`);
  } else {
    return window;
  }
};

/** A browser window's page description; a client's window has none. */
const descriptionOf = (window: ShellWindow): string | undefined =>
  window.kind === WindowKind.App ? undefined : window.description;

/** Whether `window` is a private browser window. */
const isPrivateWindow = (window: ShellWindow): boolean =>
  window.kind === WindowKind.Browser && window.isPrivate;

/**
 * Returns the engine's id behind a browser window's window id. Every browser
 * window id is built from one, so a missing id is a wiring bug.
 */
const engineWindowOf = (id: string): string => {
  const engine = browserIdOf(id);
  if (engine === undefined) {
    throw new Error(`stage: ${id} is no browser window of the engine's`);
  } else {
    return engine;
  }
};

/** The window `System.previewWindow` draws for `window`. */
const previewedOf = (window: ShellWindow): PreviewedWindow => {
  switch (window.kind) {
    case WindowKind.App:
      return PreviewedWindow.App(window.appId);
    case WindowKind.Browser:
      return PreviewedWindow.Browser(engineWindowOf(window.id));
  }
};

/** A window to draw, and how the overview shows it, if open. */
type SeenWindow = DrawnWindow & { seen: Seen | undefined };

/**
 * Window `drawn` as the overview shows it: a shown one through its screen's
 * tile, a hidden workspace's one laid out in its own tile. Outside the
 * overview, a captured or agent's window on a hidden workspace is laid out
 * `unseen`.
 */
const seenIn = (
  drawn: DrawnWindow,
  overview: OverviewSight | undefined,
  unseen: ReadonlyMap<string, Unseen>,
): SeenWindow => {
  const hidden =
    drawn.placement === undefined
      ? (overview?.hidden.get(drawn.window.id) ?? unseen.get(drawn.window.id))
      : undefined;
  if (hidden === undefined) {
    return {
      ...drawn,
      seen:
        drawn.screen === undefined
          ? undefined
          : overview?.shown.get(drawn.screen),
    };
  } else {
    return {
      ...drawn,
      placement: hidden.placement,
      screen: hidden.screen,
      seen: hidden.seen,
    };
  }
};
