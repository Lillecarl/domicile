import type { BarLayout } from "@domicile-desktop/manganese-bar/bar-layout";
import type { HoldKeyboard } from "@domicile-desktop/manganese-bar/panel-keyboard";
import { PanelKeyboardContext } from "@domicile-desktop/manganese-bar/panel-keyboard";
import { deskNightLight } from "@domicile-desktop/manganese-bar-module-brightness/desk-night-light";
import { useBrightnessKeys } from "@domicile-desktop/manganese-bar-module-brightness/useBrightnessKeys";
import { useNightLight } from "@domicile-desktop/manganese-bar-module-brightness/useNightLight";
import type { ClockOptions } from "@domicile-desktop/manganese-bar-module-clock/clock-options";
import { ClockOptionsContext } from "@domicile-desktop/manganese-bar-module-clock/clock-options";
import { deskIdleInhibitor } from "@domicile-desktop/manganese-bar-module-idle-inhibitor/desk-idle-inhibitor";
import { deskKeymaps } from "@domicile-desktop/manganese-bar-module-keymap/desk-keymaps";
import type { KeymapOptions } from "@domicile-desktop/manganese-bar-module-keymap/keymap-options";
import { KeymapOptionsContext } from "@domicile-desktop/manganese-bar-module-keymap/keymap-options";
import { PortalSignIn } from "@domicile-desktop/manganese-bar-module-network/PortalSignIn";
import { useCaptivePortal } from "@domicile-desktop/manganese-bar-module-network/useCaptivePortal";
import { useExtensions } from "@domicile-desktop/manganese-bar-module-tray/extensions/useExtensions";
import { useFocusedProfile } from "@domicile-desktop/manganese-bar-module-tray/extensions/useFocusedProfile";
import { useInstalledExtensions } from "@domicile-desktop/manganese-bar-module-tray/extensions/useInstalledExtensions";
import { useOpenedPopup } from "@domicile-desktop/manganese-bar-module-tray/extensions/useOpenedPopup";
import type { TrayState } from "@domicile-desktop/manganese-bar-module-tray/tray-context";
import { TrayContext } from "@domicile-desktop/manganese-bar-module-tray/tray-context";
import { trayEntries } from "@domicile-desktop/manganese-bar-module-tray/tray-entry";
import { useTray } from "@domicile-desktop/manganese-bar-module-tray/useTray";
import { useTrayOrder } from "@domicile-desktop/manganese-bar-module-tray/useTrayOrder";
import { useTrayPins } from "@domicile-desktop/manganese-bar-module-tray/useTrayPins";
import { useVolumeKeys } from "@domicile-desktop/manganese-bar-module-volume/useVolumeKeys";
import { BROWSER_KEYS } from "@domicile-desktop/manganese-browser/browser-command";
import { useBrowserProfiles } from "@domicile-desktop/manganese-browser/useBrowserProfile";
import { Clipboard } from "@domicile-desktop/manganese-clipboard/Clipboard";
import { useClipboard } from "@domicile-desktop/manganese-clipboard/useClipboard";
import { Dictation } from "@domicile-desktop/manganese-dictation/Dictation";
import {
  useDictation,
  useDictationFocus,
} from "@domicile-desktop/manganese-dictation/useDictation";
import { appSearch } from "@domicile-desktop/manganese-launcher/app-search";
import type { ApplicationsConfig } from "@domicile-desktop/manganese-launcher/applications-config";
import { PAGES_TAG } from "@domicile-desktop/manganese-launcher/choices";
import { Launcher } from "@domicile-desktop/manganese-launcher/Launcher";
import type { Launch } from "@domicile-desktop/manganese-launcher/launch";
import { LaunchKind } from "@domicile-desktop/manganese-launcher/launch";
import type { LauncherControl } from "@domicile-desktop/manganese-launcher/launcher-context";
import { LauncherContext } from "@domicile-desktop/manganese-launcher/launcher-context";
import { OpenWith } from "@domicile-desktop/manganese-launcher/OpenWith";
import { useOpeningApps } from "@domicile-desktop/manganese-launcher/useOpeningApps";
import { Lock } from "@domicile-desktop/manganese-lock/Lock";
import { LockBar } from "@domicile-desktop/manganese-lock/LockBar";
import { useLocked } from "@domicile-desktop/manganese-lock/useLocked";
import { FillLogin } from "@domicile-desktop/manganese-logins/FillLogin";
import { LoginNotices } from "@domicile-desktop/manganese-logins/LoginNotices";
import { useLoginKeys } from "@domicile-desktop/manganese-logins/useLoginKeys";
import { useLogins } from "@domicile-desktop/manganese-logins/useLogins";
import type { Inbox } from "@domicile-desktop/manganese-notifications/inbox";
import { MailPicker } from "@domicile-desktop/manganese-notifications/MailPicker";
import { NotificationDrawer } from "@domicile-desktop/manganese-notifications/NotificationDrawer";
import { NotificationToasts } from "@domicile-desktop/manganese-notifications/NotificationToasts";
import type { NotificationsDrawer } from "@domicile-desktop/manganese-notifications/notifications-context";
import { NotificationsContext } from "@domicile-desktop/manganese-notifications/notifications-context";
import { useMailLinks } from "@domicile-desktop/manganese-notifications/useMailLinks";
import { useNotifications } from "@domicile-desktop/manganese-notifications/useNotifications";
import { useNow } from "@domicile-desktop/manganese-notifications/useNow";
import type { ShellLinks } from "@domicile-desktop/manganese-page-requests/shell-links";
import { ShellLinksContext } from "@domicile-desktop/manganese-page-requests/shell-links";
import { PortalDialogs } from "@domicile-desktop/manganese-portal-dialogs";
import { useAway } from "@domicile-desktop/manganese-wallpaper/useAway";
import { useWallpapers } from "@domicile-desktop/manganese-wallpaper/useWallpapers";
import { Wallpaper } from "@domicile-desktop/manganese-wallpaper/Wallpaper";
import type { Wallpapers } from "@domicile-desktop/manganese-wallpaper/wallpapers";
import {
  agentsBrowserWindows,
  workspacesAgentsAreOn,
} from "@domicile-desktop/manganese-window-management/agent-workspaces";
import { desktopClientIcons } from "@domicile-desktop/manganese-window-management/client-icons";
import type {
  Direction,
  Stretch,
} from "@domicile-desktop/manganese-window-management/direction";
import type { FloatingRules } from "@domicile-desktop/manganese-window-management/floating/floating-rules";
import { answerQuery } from "@domicile-desktop/manganese-window-management/keyboard/query";
import { useKeybindings } from "@domicile-desktop/manganese-window-management/keyboard/useKeybindings";
import { useModifiers } from "@domicile-desktop/manganese-window-management/keyboard/useModifiers";
import { listedIdsOf } from "@domicile-desktop/manganese-window-management/listed-ids";
import { openTree } from "@domicile-desktop/manganese-window-management/load-tree";
import { OverviewBackdrop } from "@domicile-desktop/manganese-window-management/overview/OverviewBackdrop";
import {
  OVERVIEW_TOP,
  OverviewPicker,
} from "@domicile-desktop/manganese-window-management/overview/OverviewPicker";
import { screenOverviewsOf } from "@domicile-desktop/manganese-window-management/overview/overview";
import { sightOf } from "@domicile-desktop/manganese-window-management/overview/sight";
import { steeredInOverview } from "@domicile-desktop/manganese-window-management/overview/steering";
import { useOverviewPhase } from "@domicile-desktop/manganese-window-management/overview/useOverviewPhase";
import { useOverviewPinch } from "@domicile-desktop/manganese-window-management/overview/useOverviewPinch";
import { PictureInPictureFloats } from "@domicile-desktop/manganese-window-management/picture-in-picture/PictureInPictureFloats";
import { pageOf } from "@domicile-desktop/manganese-window-management/picture-in-picture/page-of";
import type { Geometry } from "@domicile-desktop/manganese-window-management/placement";
import type {
  Focus,
  Spot,
} from "@domicile-desktop/manganese-window-management/pointer-warp";
import type { Rect } from "@domicile-desktop/manganese-window-management/rect";
import { Stage } from "@domicile-desktop/manganese-window-management/Stage";
import { popupSceneOf } from "@domicile-desktop/manganese-window-management/screens/popup-scene";
import { shownWindowsOf } from "@domicile-desktop/manganese-window-management/screens/shown-windows";
import type { StageScreen } from "@domicile-desktop/manganese-window-management/screens/stage-screens";
import {
  fullscreenAlone,
  screenBoxesOf,
  workspaceBoxesOf,
} from "@domicile-desktop/manganese-window-management/screens/stage-screens";
import {
  screenUnder,
  useScreenFollowsPointer,
} from "@domicile-desktop/manganese-window-management/screens/useScreenFollowsPointer";
import { useShared } from "@domicile-desktop/manganese-window-management/screens/useShared";
import { useStageScreens } from "@domicile-desktop/manganese-window-management/screens/useStageScreens";
import type { Aim } from "@domicile-desktop/manganese-window-management/tiled/aim";
import { AimKind } from "@domicile-desktop/manganese-window-management/tiled/aim";
import type { NodeRef } from "@domicile-desktop/manganese-window-management/tree/path";
import { unseenOf } from "@domicile-desktop/manganese-window-management/unseen";
import { useClientIcons } from "@domicile-desktop/manganese-window-management/useClientIcons";
import { useKeptTree } from "@domicile-desktop/manganese-window-management/useKeptTree";
import {
  useAgentsOpenedWindows,
  useCapturedWindows,
} from "@domicile-desktop/manganese-window-management/useListedBrowserWindows";
import { usePointerWarp } from "@domicile-desktop/manganese-window-management/usePointerWarp";
import { usePressesEndAsItLocks } from "@domicile-desktop/manganese-window-management/usePressesEndAsItLocks";
import { useWindows } from "@domicile-desktop/manganese-window-management/useWindows";
import {
  applicationOf,
  browserIdOf,
  browserWindowId,
} from "@domicile-desktop/manganese-window-management/window";
import {
  activeIsPrivate,
  closedBrowsersOf,
  screenHolding,
  screenOfApp,
  shutIdsOf,
  titlesByWorkspace,
  WindowAction,
  WindowActionKind,
  windowNamed,
  workspaceHolding,
} from "@domicile-desktop/manganese-window-management/window-state";
import type { Workspaces } from "@domicile-desktop/manganese-window-management/workspaces-context";
import {
  useSharedWorkspaces,
  useUrgentWorkspaces,
  WorkspacesContext,
} from "@domicile-desktop/manganese-window-management/workspaces-context";
import { previewFile } from "@domicile-desktop/sdk/file-preview";
import { sharedIconTheme } from "@domicile-desktop/sdk/followed-icon-theme";
import { logger } from "@domicile-desktop/sdk/logger";
import { DEFAULT_NOTIFICATION_ACTION } from "@domicile-desktop/sdk/notification";
import type { ShellKeybindings } from "@domicile-desktop/sdk/own-keybindings";
import { ownedChords } from "@domicile-desktop/sdk/own-keybindings";
import { useDisplays } from "@domicile-desktop/sdk-component-library/DisplayProvider";
import { applyFont } from "@domicile-desktop/sdk-component-library/font";
import { PinnedDialog } from "@domicile-desktop/sdk-component-library/ModalDialog";
import { createHandle } from "@domicile-desktop/sdk-component-library/Popover";
import { PopupScene } from "@domicile-desktop/sdk-component-library/PopupScene";
import { useTheme } from "@domicile-desktop/sdk-component-library/ThemeProvider";
import { createToastManager } from "@domicile-desktop/sdk-component-library/Toaster";
import { useAppNames } from "@domicile-desktop/sdk-component-library/useAppNames";
import { usePictureUrl } from "@domicile-desktop/sdk-component-library/usePictureUrl";
import { usePortalWallpaper } from "@domicile-desktop/sdk-component-library/usePortalWallpaper";
import { useAppearance } from "@domicile-desktop/sdk-react/appearance";
import { useDomicile } from "@domicile-desktop/sdk-react/domicile-provider";
import { usePointerLock } from "@domicile-desktop/sdk-react/pointer-lock";
import { useSeats } from "@domicile-desktop/sdk-react/seats";
import { useSharedWatch } from "@domicile-desktop/sdk-react/use-shared-watch";
import { useShellOptions } from "@domicile-desktop/sdk-react/use-shell-options";
import { opens } from "@domicile-desktop/system-apps/opens";
import { deskSound, useAudio } from "@domicile-desktop/system-audio/react";
import {
  deskBacklight,
  useAutoBrightness,
} from "@domicile-desktop/system-backlight/react";
import { deskPlayers } from "@domicile-desktop/system-media/react";
import type { ReactNode } from "react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { useCastHolds } from "./cast-holds";
import { LOCK_BAR } from "./default-bars";
import { filesOnceUnlocked } from "./files-once-unlocked";
import { HintLayer } from "./hints/HintLayer";
import {
  backgroundAppsOf,
  launcherAppsOf,
  useInboxDrawer,
} from "./inbox-drawer";
import { KeymapNotice } from "./KeymapNotice";
import type { LevelPress } from "./LevelNotice";
import { LevelNotice } from "./LevelNotice";
import { launcherGlancesOf } from "./launcher-glances";
import { launcherWindowsOf } from "./launcher-windows";
import { pressMediaKey } from "./media-keys";
import { options } from "./options";
import { usePageDuplicates } from "./page-duplicates";
import { useReadOnLook } from "./read-on-look";
import { recordingMicrophones } from "./recording-microphones";
import { Monitor } from "./screens/Monitor";
import { NoScreens } from "./screens/NoScreens";
import { SHADER_EFFECTS } from "./shader-effects/shader-effects";
import { useDevicePixelRatio } from "./shader-effects/useDevicePixelRatio";
import { useShaderEffects } from "./shader-effects/useShaderEffects";
import { showsSharing } from "./shows-sharing";
import type { ManganeseTheme } from "./theme/shell-theme";
import { applyShellTheme } from "./theme/shell-theme";
import { TourCard } from "./tour/TourCard";
import { useTour } from "./tour/useTour";
import { useLauncherPicks } from "./useLauncherPicks";
import { Overlay, useOverlays } from "./useOverlays";
import { usePlayerKeys } from "./usePlayerKeys";
import { deskVirtualMonitors } from "./virtual-monitors";

const log = logger("desktop");

/** What the labels to press from the keyboard are up for. */
type HintsFor = {
  newWindow: boolean;
  /** Whether an overlay held the keyboard as they went up, and is labeled. */
  overOverlay: boolean;
};

/** No photographs, while the config's folders are listed. */
const NO_WALLPAPERS: Wallpapers = { dark: [], light: [] };

type Props = {
  /** What the launcher offers beside files. */
  applications: ApplicationsConfig;
  /** The layout of every monitor's bar. */
  bar: BarLayout;
  /** Which client windows open floating, besides dialogs. */
  floating: FloatingRules;
  /** The inboxes listed in the notification drawer, if any. */
  inboxes: readonly Inbox[];
  /** The keys this desktop binds, merged under the config's. */
  keybindings: ShellKeybindings;
  /** The launcher's empty-box hint, if not its own. */
  launcherHint?: string | undefined;
  /** Token overrides, under the config's `shell_options.theme`. */
  themeOverrides: ManganeseTheme;
  /** Each theme's wallpaper photographs. */
  wallpapers: Wallpapers;
};

/**
 * The desktop: a bar on every monitor, the windows of each monitor's
 * workspace, and the panels over them.
 *
 * One page spans every monitor. It renders a {@link Monitor} per display and
 * one {@link Stage} that draws every window. Workspaces are shared across
 * monitors, as in sway. See `docs/architecture/ONE-PAGE-FOR-THE-DESK.md`.
 */
/**
 * Where browser window `window`'s page is drawn, for a video in
 * picture-in-picture to grow out of and shrink back into.
 */
const pageOfThisDocument = (window: string) => pageOf(document, window);

export const Desktop = ({
  applications,
  bar,
  floating,
  inboxes,
  keybindings,
  launcherHint,
  themeOverrides,
  wallpapers,
}: Props) => {
  const domicile = useDomicile();
  const displays = useDisplays();
  // The launcher's profile tags.
  const browserProfiles = useBrowserProfiles(domicile);
  // What the config sets under `shell_options`.
  const shellOptions = useShellOptions(domicile, options);
  // The wallpaper advances only this theme's rotation, and holds it while
  // the theme wipe plays.
  const { flipping, theme } = useTheme();
  // Inboxes in a window run in the background, and the launcher lists them.
  const backgroundApps = useMemo(() => backgroundAppsOf(inboxes), [inboxes]);
  const launcherApps = useMemo(() => launcherAppsOf(inboxes), [inboxes]);
  const windows = useWindows(domicile, displays, floating, backgroundApps);
  const { act } = windows;
  // Windows outlive this page: a reload, or the engine starting again.
  useKeptTree(domicile, windows, act);
  const clientIcons = useClientIcons(
    domicile,
    // An app window draws its app's icon, when its app has one.
    windows.windows.map(applicationOf),
    desktopClientIcons,
  );

  // Super returns the pointer to the page; Shift turns a drag into a resize.
  // Read from this page's key events and from the engine's report for browser
  // windows, whose keys this page never sees.
  const { anyHeld, modifiers, spendShift } = useModifiers(domicile);

  // Lock state belongs to the compositor, which is what blocks input. The page
  // cannot set it, and reloading the page does not unlock the desk.
  const lock = useLocked(domicile);
  usePressesEndAsItLocks(lock.locked);

  // The compositor indexes the home directory and returns matches; the page
  // has no filesystem. Memoized because a new function would restart the
  // search.
  const search = useCallback(
    (query: string) => domicile.files.search(query),
    [domicile],
  );
  // The pictures applications set through the Wallpaper portal. `desktop`
  // answers the same object for a host, so they are not read again. A shell
  // restarted on a locked desktop reads them once it unlocks.
  const files = useMemo(() => filesOnceUnlocked(domicile), [domicile]);
  const portalWallpaper = usePortalWallpaper(domicile);
  const away = useAway(domicile);
  const backgroundPicture = usePictureUrl(files, portalWallpaper.background);
  const lockPicture = usePictureUrl(files, portalWallpaper.lockscreen);
  // The config's folders listed.
  const listedWallpapers = useWallpapers(files, wallpapers);
  // Installed apps, the inboxes and bookmarks, read through the desktop.
  // Memoized because it holds what was read and the bookmarks' icons.
  const apps = useMemo(
    () =>
      appSearch(
        domicile,
        applications,
        sharedIconTheme(domicile),
        undefined,
        launcherApps,
      ),
    [applications, domicile, launcherApps],
  );
  // Read while the launcher is closed so its rows render with it rather than
  // a moment later, and not while locked, when the compositor refuses.
  const opening = useOpeningApps(apps, {
    locked: lock.locked,
    open: windows.launcherOpen,
  });
  // The file the launcher asked what to open with, while that is asked.
  const [openingWith, setOpeningWith] = useState<string | undefined>();
  // The bar button that opened the launcher, for it to spring from; none
  // from a key.
  const [launcherOrigin, setLauncherOrigin] = useState<Element | undefined>();
  // Whether an app opens a file, asked before the launcher opens one.
  const opensFile = useCallback(
    async (path: string) =>
      (await opens(domicile, path)).unwrapOrElse((error) => {
        throw new Error(`Cannot tell what opens ${path}`, { cause: error });
      }),
    [domicile],
  );
  // File previews, read through the desktop's files.
  const preview = useCallback(
    (path: string) => previewFile(domicile, path),
    [domicile],
  );

  // Clipboard history is pushed by the compositor, so it is ready before the
  // panel opens.
  const clipboard = useClipboard(domicile);

  // Subscribed once for the desk, not per bar: there is a bar per monitor.
  const extensions = useExtensions(domicile);
  // Every installed extension, for the tray's menu.
  const installedExtensions = useInstalledExtensions(domicile);

  // Tray icons, subscribed once for the desk.
  const tray = useTray(domicile);
  // Tray order is shared so a drag on one bar reorders every bar.
  const trayOrder = useTrayOrder(
    trayEntries(tray, extensions, []).map(({ key }) => key),
  );
  // Pins too, so unpinning on one bar unpins on every bar.
  const trayPins = useTrayPins();

  // Notifications, subscribed once for the desk. One toast manager for the
  // page's life, because the toaster subscribes to it once.
  const [toasts] = useState(createToastManager);
  // An inbox's notifications stay out of the bell, which counts its unread
  // conversations already.
  const inboxSenders = useMemo(
    () => inboxes.map(({ notifiesAs }) => notifiesAs),
    [inboxes],
  );
  // An inbox's window whose page notifies what the inbox notifies already
  // notifies nothing.
  const pageDuplicates = usePageDuplicates(domicile, inboxes);
  const notifications = useNotifications(
    domicile,
    toasts,
    inboxSenders,
    pageDuplicates,
  );
  const { dismiss: dismissNotifications, read } = notifications;
  // What `notifications clear` dismisses, as the drawer's "Clear all" does.
  const notificationIds = useMemo(
    () => notifications.items.map(({ id }) => id),
    [notifications.items],
  );
  const now = useNow();
  // The screen whose bell last opened the drawer. Kept after it closes, so the
  // drawer closes under that bell. Opening it marks everything read and closes
  // all toasts, which the drawer already shows. Every bar's bell opens it
  // through the handle.
  const [notificationsHandle] = useState(createHandle);
  const [notificationsOn, setNotificationsOn] = useState<string | undefined>(
    undefined,
  );
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const openNotifications = useCallback(
    (screen: string) => {
      setNotificationsOn(screen);
      setNotificationsOpen(true);
      read();
      toasts.close();
    },
    [read, toasts],
  );
  const closeNotifications = useCallback(() => {
    setNotificationsOpen(false);
  }, []);
  const inboxDrawer = useInboxDrawer({
    domicile,
    inboxes,
    onClose: closeNotifications,
  });
  // Email links, from pages, apps and `domicile open`, open in an inbox.
  const mailLinks = useMailLinks(
    domicile,
    inboxes,
    inboxDrawer.drawer.readings,
  );
  const { open: openLink, opens: opensLink } = mailLinks;
  const shellLinks = useMemo(
    (): ShellLinks => ({ open: openLink, opens: opensLink }),
    [openLink, opensLink],
  );
  const { asking } = mailLinks;
  const asker = asking?.appId;
  const appOf = useAppNames(domicile, asker === undefined ? [] : [asker]);
  // Pressing an inbox's notification brings up its window too.
  const { invoke: invokeNotification, items: notificationItems } =
    notifications;
  const { notificationPressed } = inboxDrawer;
  // The launcher previews each inbox it lists by its unread mail.
  const glances = useMemo(
    () => launcherGlancesOf(inboxes, inboxDrawer.drawer.readings, now),
    [inboxDrawer.drawer.readings, inboxes, now],
  );
  const pressNotification = useCallback(
    (id: number, action: string) => {
      invokeNotification(id, action);
      // Not found if it cleared since it was drawn.
      const pressed = notificationItems.find((item) => item.id === id);
      if (action === DEFAULT_NOTIFICATION_ACTION && pressed !== undefined) {
        notificationPressed(pressed.appName);
      }
    },
    [invokeNotification, notificationItems, notificationPressed],
  );

  // While a TV is cast to, idle blanking is held off and banners are held, so
  // a notification does not show on the TV.
  const casting = useCastHolds(domicile);

  const screens = useStageScreens(windows, displays);
  // Shared, so it changes only when a display moves, joins or leaves.
  const boxes = useMemo(() => screenBoxesOf(screens), [screens]);
  const screenBoxes = useShared(boxes);

  // Each screen's workspaces at once, while open, while a pinch moves it and
  // while it closes.
  const overviewPinch = useOverviewPinch(
    domicile.gestures,
    windows.overviewOpen,
  );
  const { closed: overviewClosed, phase: overviewPhase } = useOverviewPhase(
    windows.overviewOpen || overviewPinch !== undefined,
  );
  const overviews = useMemo(
    () =>
      overviewPhase === undefined
        ? undefined
        : screenOverviewsOf(windows, screens, overviewPhase === "closing"),
    [overviewPhase, screens, windows],
  );
  const sight = useMemo(
    () =>
      overviews === undefined ? undefined : sightOf(overviews, overviewPinch),
    [overviewPinch, overviews],
  );
  // A screenshot or cast of a window on another workspace needs its page laid
  // out to draw. So do the pages an agent drives on a workspace nobody is
  // looking at: a click at an element of one never laid out misses it.
  const captured = useCapturedWindows(domicile);
  const seats = useSeats();
  // Kept while agents may drive the same windows, though `seats` changes as
  // their pointers move.
  const agentsOpened = useAgentsOpenedWindows(domicile);
  const driven = useShared(agentsBrowserWindows(windows, seats, agentsOpened));
  const drawing = useMemo(
    () => new Set([...captured, ...driven]),
    [captured, driven],
  );
  const unseen = useMemo(
    () => unseenOf(windows, screens, drawing),
    [drawing, screens, windows],
  );
  const fullscreenIds = useMemo(
    () => fullscreenAlone(windows.workspaces),
    [windows.workspaces],
  );
  // With no screen there is no backdrop to end the closing fade.
  useEffect(() => {
    if (overviewPhase === "closing" && overviews?.length === 0) {
      overviewClosed();
    }
  }, [overviewClosed, overviewPhase, overviews]);

  // The pointer follows the keyboard. Focus follows the pointer, so otherwise
  // the next pointer event would undo a keyboard focus change. See
  // `pointer-warp.ts`.
  const focus = useMemo(
    () => focusOf(screens, windows.focused, windows.activeId),
    [screens, windows.activeId, windows.focused],
  );
  const open = useMemo(
    () => windows.windows.map(({ id }) => id),
    [windows.windows],
  );
  // Bars count: a window is under the pointer from its title bar down.
  const shown = useMemo(
    () =>
      screens.flatMap(({ screenful }) =>
        screenful.placements.map(({ frame, id }) => ({ box: frame, id })),
      ),
    [screens],
  );
  const { pointing } = usePointerWarp({
    domicile,
    focus,
    pressed: windows.pressed,
    screens: screenBoxes,
    shown,
    windows: open,
  });

  // Memoized so a change that moves no screen keeps the popup's listener.
  const screenNames = useMemo(
    () => windows.screens.map(({ name }) => name),
    [windows.screens],
  );

  // The open extension popup and the bar it belongs to.
  const {
    clicked: clickedExtension,
    open: openExtension,
    opened,
  } = useOpenedPopup(domicile, extensions, screenNames, windows.focused);

  const volumeKeys = useVolumeKeys(deskSound(domicile));
  const audio = useAudio();
  const microphones = useMemo(() => recordingMicrophones(audio), [audio]);
  const brightnessKeys = useBrightnessKeys(deskBacklight(domicile));
  const playerKeys = usePlayerKeys(domicile, deskPlayers(domicile));
  useAutoBrightness(domicile, shellOptions.brightness.automatic);
  useNightLight(domicile, shellOptions.nightLight);
  usePointerLock(domicile.windows);
  // Before the paint, so text never shows in the old face.
  useLayoutEffect(() => {
    applyFont(shellOptions.font);
  }, [shellOptions.font]);
  useLayoutEffect(() => {
    applyShellTheme(themeOverrides, shellOptions.theme);
  }, [themeOverrides, shellOptions.theme]);
  const { reducedMotion } = useAppearance();
  const pixelRatio = useDevicePixelRatio();
  useShaderEffects(
    domicile.effects,
    SHADER_EFFECTS,
    { reducedMotion, switchedOn: shellOptions.effects.windows },
    pixelRatio,
  );
  const activeWindow = windows.windows.find(
    ({ id }) => id === windows.activeId,
  );
  const logins = useLogins(domicile, {
    active: activeWindow,
    locked: lock.locked,
  });
  const { toggle: toggleLogin } = logins;
  // How many bar items' panels hold the keyboard; see `useKeepsKeyboard`.
  const [heldPanels, setHeldPanels] = useState(0);
  const holdKeyboard = useCallback(() => {
    setHeldPanels((held) => held + 1);
    return () => {
      setHeldPanels((held) => held - 1);
    };
  }, []);

  // Dialogs stay on the screen they opened on, and the focus with them, while
  // the pointer wanders.
  const overlays = useOverlays({
    act,
    displays,
    focused: windows.focused,
    pressed: windows.pressed,
  });
  const { follow, move: moveOverlay, pointed, resume, stay } = overlays;

  // The level the last media key set, counted so each press keeps it up.
  const [levelPress, setLevelPress] = useState<LevelPress | undefined>();
  // The labels to press from the keyboard, while they are up: whether they are
  // for opening a link in a new window. Not on the lock screen or in the
  // overview, whose keys are its own, nor once an overlay opens, whose keys
  // they would take.
  const [hints, setHints] = useState<HintsFor | undefined>();
  if (
    hints !== undefined &&
    (lock.locked ||
      windows.overviewOpen ||
      windows.launcherOpen ||
      (overlays.held && !hints.overOverlay))
  ) {
    setHints(undefined);
  }
  const closeHints = useCallback(() => {
    setHints(undefined);
  }, []);
  const pickHintedWindow = useCallback(
    (id: string) => {
      act(WindowAction.WindowSelected(id));
      // Takes the pointer along, as a key's focus change does.
      act(WindowAction.KeyPressed());
    },
    [act],
  );
  const tour = useTour(windows, screens, keybindings);
  const { start: startTour } = tour;
  // How many `keymap` commands switched the keymap, so each keeps its notice
  // up. The notice names the keymap the desktop reports.
  const [keymapSwitches, setKeymapSwitches] = useState(0);
  const keymaps = useSharedWatch(deskKeymaps(domicile));
  // Once for the desk, so a portal's sign-in page opens once, not per bar.
  const portal = useCaptivePortal(domicile);

  const dictation = useDictation(domicile, {
    locked: lock.locked,
    modifierHeld: anyHeld,
    program: shellOptions.speech,
  });

  // Shift is spent whether or not a window was floated: the user pressed it
  // for the chord, so it should not carry over to the next window. Both the
  // page's keydown and the compositor's forwarded chords come through here.
  // A media key or a keymap changes no window, so neither spends Shift nor
  // moves the pointer.
  const onAction = useCallback(
    (action: WindowAction) => {
      switch (action.kind) {
        case WindowActionKind.KeymapSelected: {
          domicile.keyboard
            .selectKeymap(action.choice)
            .then((result) => {
              result.match({
                Err: logKeymapFailure,
                Ok: () => {
                  setKeymapSwitches((switches) => switches + 1);
                },
              });
            })
            .catch(logKeymapFailure);
          break;
        }
        case WindowActionKind.MediaKeyPressed: {
          const level = pressMediaKey(
            {
              brightness: brightnessKeys,
              player: playerKeys,
              volume: volumeKeys,
            },
            action.key,
          );
          if (level !== undefined) {
            setLevelPress((last) => ({
              count: (last?.count ?? 0) + 1,
              level,
            }));
          }
          break;
        }
        // Like a media key, these change no window.
        case WindowActionKind.NotificationsToggled: {
          if (notificationsOpen) {
            closeNotifications();
          } else {
            openNotifications(windows.focused);
          }
          break;
        }
        case WindowActionKind.NotificationsCleared: {
          dismissNotifications(notificationIds);
          break;
        }
        case WindowActionKind.HintsToggled: {
          setHints(
            hints === undefined
              ? { newWindow: action.newWindow, overOverlay: overlays.held }
              : undefined,
          );
          break;
        }
        case WindowActionKind.IdleInhibitorToggled: {
          deskIdleInhibitor(domicile).toggle();
          break;
        }
        case WindowActionKind.DictationStarted: {
          dictation.press();
          break;
        }
        case WindowActionKind.DictationStopped: {
          dictation.release();
          break;
        }
        case WindowActionKind.LoginFillToggled: {
          toggleLogin();
          break;
        }
        case WindowActionKind.NightLightToggled: {
          deskNightLight(domicile).toggle();
          break;
        }
        case WindowActionKind.TourStarted: {
          startTour();
          break;
        }
        case WindowActionKind.ShortcutsInhibitorSwitched: {
          domicile.keyboard
            .switchShortcutsInhibitor(action.action)
            .then((result) => {
              result.match({ Err: logInhibitorFailure, Ok: () => undefined });
            })
            .catch(logInhibitorFailure);
          break;
        }
        case WindowActionKind.VirtualMonitorAdded: {
          deskVirtualMonitors(domicile)
            .add(action.size)
            .then((result) => {
              result.match({
                Err: logVirtualMonitorFailure,
                Ok: () => undefined,
              });
            })
            .catch(logVirtualMonitorFailure);
          break;
        }
        case WindowActionKind.VirtualMonitorRemoved: {
          deskVirtualMonitors(domicile)
            .remove()
            .match({ Err: logVirtualMonitorFailure, Ok: () => undefined });
          break;
        }
        default: {
          spendShift();
          // An overlay's key, pressed again with the pointer on another screen,
          // moves it there.
          const overlay = openOverlay(action, {
            clipboardOpen: windows.clipboardOpen,
            launcherOpen: windows.launcherOpen,
          });
          const to = overlay === undefined ? undefined : pointed();
          if (overlay !== undefined && to !== undefined) {
            moveOverlay(overlay, to);
            break;
          }
          // In the overview, `focus` and `move` step its workspaces.
          act(
            windows.overviewOpen && overviews !== undefined
              ? steeredInOverview(
                  action,
                  overviews,
                  windows.overviewAim,
                  windows.focused,
                )
              : action,
          );
          // Moves the pointer with the keyboard; see `usePointerWarp`.
          // Dispatched in the same turn so both land in one render.
          act(WindowAction.KeyPressed());
        }
      }
    },
    [
      act,
      brightnessKeys,
      dictation,
      dismissNotifications,
      domicile,
      closeNotifications,
      hints,
      moveOverlay,
      notificationIds,
      notificationsOpen,
      openNotifications,
      overlays.held,
      overviews,
      playerKeys,
      pointed,
      spendShift,
      startTour,
      toggleLogin,
      volumeKeys,
      windows.clipboardOpen,
      windows.focused,
      windows.launcherOpen,
      windows.overviewAim,
      windows.overviewOpen,
    ],
  );

  const followScreen = useCallback(
    (action: WindowAction) => {
      follow(
        action,
        action.kind === WindowActionKind.ScreenHovered
          ? action.name
          : undefined,
      );
    },
    [follow],
  );
  // Memoized so the stage redraws only when what it shows changes.
  const stageActions = useMemo(
    () =>
      stageActionsOf(act, pointing, (id, at) => {
        follow(WindowAction.WindowHovered(id), screenUnder(displays ?? [], at));
      }),
    [act, displays, follow, pointing],
  );

  // A pick waits until the launcher has closed and the screen shows it gone,
  // so nothing it opens sees it. A screenshot app would shoot it.
  const { asks, launchPicks, picked } = useLauncherPicks(
    windows.launcherOpen,
    useCallback(
      (pick: Launch) => {
        if (pick.kind === LaunchKind.OpenedWith) {
          // At once, so no window takes the keyboard before the dialog.
          launch(pick, act, setOpeningWith);
        } else {
          afterAFramePainted(() => {
            launch(pick, act, setOpeningWith);
          });
        }
      },
      [act],
    ),
  );

  // While a desktop panel is open the page keeps the keyboard; see
  // `AppWindow`. Extension popups, dialogs, the labels to press from the
  // keyboard and the lock screen count.
  const behindDialog =
    windows.launcherOpen ||
    windows.clipboardOpen ||
    asks ||
    openingWith !== undefined ||
    overlays.held;
  const behindPanel =
    behindDialog ||
    windows.overviewOpen ||
    opened !== undefined ||
    notificationsOpen ||
    heldPanels > 0 ||
    hints !== undefined ||
    lock.locked;
  useDictationFocus(dictation, behindPanel ? undefined : windows.activeId);
  useLoginKeys(domicile, logins, { active: activeWindow, behindPanel });

  // The panels' callbacks and the lock screen's bar, memoized so a panel
  // redraws only when what it shows changes.
  const launcherClosed = useCallback(() => {
    setLauncherOrigin(undefined);
    launchPicks();
  }, [launchPicks]);
  const launcherDismissed = useCallback(() => {
    resume();
    act(WindowAction.LauncherDismissed());
  }, [act, resume]);
  const launched = useCallback(
    (pick: Launch) => {
      picked(pick);
      // It opens on the launcher's screen.
      stay();
      act(WindowAction.LauncherDismissed());
    },
    [act, picked, stay],
  );
  const overviewAimed = useCallback(
    (workspace: string) => {
      act(WindowAction.OverviewAimed(workspace));
    },
    [act],
  );
  const overviewDismissed = useCallback(() => {
    act(WindowAction.OverviewDismissed());
  }, [act]);
  const overviewPicked = useCallback(
    (workspace: string) => {
      act(WindowAction.OverviewPicked(workspace));
    },
    [act],
  );
  const overviewWindowPicked = useCallback(
    (id: string) => {
      act(WindowAction.OverviewWindowPicked(id));
    },
    [act],
  );
  const windowMovedTo = useCallback(
    (id: string, workspace: string) => {
      act(WindowAction.WindowMovedToWorkspace(id, workspace));
    },
    [act],
  );
  const copied = useCallback(
    (entry: number) => {
      domicile.clipboard.copy(entry);
      // It is for the window the clipboard opened over.
      stay();
    },
    [domicile, stay],
  );
  const removed = useCallback(
    (entry: number) => {
      domicile.clipboard.remove(entry);
    },
    [domicile],
  );
  const clipboardDismissed = useCallback(() => {
    resume();
    act(WindowAction.ClipboardDismissed());
  }, [act, resume]);
  const { screens: deskScreens, workspaces } = windows;
  const screenOf = useCallback(
    (appId: string) => screenOfApp({ screens: deskScreens, workspaces }, appId),
    [deskScreens, workspaces],
  );
  // A video in picture-in-picture opens on its window's screen, or on the
  // focused one while its window is on none.
  // A window sent to a workspace flies into its chip in the bar.
  const workspaceOf = useCallback(
    (id: string): string | undefined =>
      workspaceHolding({ workspaces }, id)?.name,
    [workspaces],
  );
  const pictureInPictureScreen = useCallback(
    (window: string): string =>
      screenHolding(windows, browserWindowId(window)) ?? windows.focused,
    [windows],
  );
  const workspaceBoxes = useMemo(() => workspaceBoxesOf(screens), [screens]);
  // The windows the launcher offers to switch to.
  const { activeId, recent, windows: openWindows } = windows;
  const nameOfApp = useAppNames(domicile, openWindows.map(applicationOf));
  const launcherWindows = useMemo(
    () =>
      launcherWindowsOf(
        { activeId, recent, windows: openWindows },
        workspaceOf,
        clientIcons,
        (id) => nameOfApp(id).name,
      ),
    [activeId, clientIcons, nameOfApp, openWindows, recent, workspaceOf],
  );
  // Frames with their bars; the page's own boxes leave those out and still
  // count a hidden tab.
  const shownWindows = useCallback(() => shownWindowsOf(screens), [screens]);
  // Closed inboxes' windows and windows their apps hid, which keep running,
  // are no one's to pick.
  const closedBrowsers = useMemo(() => closedBrowsersOf(windows), [windows]);
  // Shared, so the stage sees a change only when one is shown or hidden.
  const shutIds = useMemo(() => shutIdsOf(windows), [windows]);
  const shut = useShared(shutIds);
  // What the bars' items read. Each is its own context, so an item redraws
  // only when what it reads changes.
  const launcherControl = useMemo(
    () => ({
      toggle: (from?: Element) => {
        setLauncherOrigin(from);
        act(WindowAction.LauncherToggled());
      },
    }),
    [act],
  );
  const drawer = useMemo(
    () => ({
      handle: notificationsHandle,
      paused: notifications.pause !== undefined,
      unread: notifications.unread + inboxDrawer.unread,
    }),
    [
      inboxDrawer.unread,
      notifications.pause,
      notifications.unread,
      notificationsHandle,
    ],
  );
  const activeBrowser =
    windows.activeId === undefined ? undefined : browserIdOf(windows.activeId);
  // Looking at a browser window reads its notifications.
  useReadOnLook(domicile, inboxes, activeBrowser);
  // The tray shows the extensions of the last focused page's profile.
  const trayProfile = useFocusedProfile(domicile, activeBrowser);
  const trayState = useMemo(
    () => ({
      clicked: clickedExtension,
      extensions,
      installed: installedExtensions,
      items: tray,
      open: openExtension,
      opened,
      order: trayOrder,
      pins: trayPins,
      profile: trayProfile,
    }),
    [
      clickedExtension,
      extensions,
      installedExtensions,
      opened,
      openExtension,
      tray,
      trayOrder,
      trayProfile,
      trayPins,
    ],
  );
  // Kept while each screen shows the same workspace, though `screens` changes
  // with every window.
  const current = useShared(
    Object.fromEntries(
      screens.map((shown) => [shown.geometry.name, shown.current]),
    ),
  );
  // Kept while the same workspaces have agents, though `workspaces` changes
  // with every window.
  const agentWorkspaces = useShared(
    workspacesAgentsAreOn({ workspaces: windows.workspaces }, seats),
  );
  const sharedWorkspaces = useSharedWorkspaces(domicile, windows);
  const urgentWorkspaces = useUrgentWorkspaces(windows);
  // Kept while no window comes, goes or is retitled, though `windows` changes
  // with every focus and move.
  const workspaceTitles = useShared(titlesByWorkspace(windows));
  const shownWorkspaces = useMemo(
    () => ({
      agents: agentWorkspaces,
      current,
      focused: windows.focused,
      homes: windows.homes,
      mode: windows.mode,
      overviewOpen: windows.overviewOpen,
      select: (workspace: string) => {
        act(WindowAction.WorkspaceSelected(workspace));
      },
      shared: sharedWorkspaces,
      titles: workspaceTitles,
      toggleOverview: () => {
        act(WindowAction.OverviewToggled());
      },
      urgent: urgentWorkspaces,
    }),
    [
      act,
      agentWorkspaces,
      current,
      sharedWorkspaces,
      urgentWorkspaces,
      windows.focused,
      windows.homes,
      windows.mode,
      windows.overviewOpen,
      workspaceTitles,
    ],
  );

  // A global shortcuts review flags these.
  const shellChords = useMemo(() => ownedChords(keybindings), [keybindings]);

  // Browser windows' own keys come before extensions', as Chrome's do.
  useEffect(() => {
    domicile.extensions.reserveKeys(BROWSER_KEYS);
  }, [domicile]);

  // Read when a command asks, since these change apart from the desk's state.
  const listedIds = () =>
    listedIdsOf(domicile.windows.list, domicile.browser.windows ?? []);

  // The binding mode is desk-wide.
  useKeybindings({
    answer: (query) => answerQuery(query, windows, listedIds()),
    domicile,
    keybindings,
    keymaps: keymaps?.keymaps.map(({ name }) => name),
    launcherOpen: windows.launcherOpen,
    locked: lock.locked,
    mode: windows.mode,
    onAction,
    onModeChanged: (mode) => {
      act(WindowAction.ModeSet(mode));
    },
    openTree: (tree) => openTree(windows, listedIds(), tree),
    overviewOpen: windows.overviewOpen,
    windowNamed: (name) => windowNamed(windows, name),
  });

  useScreenFollowsPointer({
    act: followScreen,
    displays,
    focused: overlays.held ? undefined : windows.focused,
  });

  // Popups close when the overview, a fullscreen window or a scratchpad
  // window moves or covers what they point at.
  const popupScene = popupSceneOf(windows, screens);

  return (
    <PopupScene scene={popupScene}>
      <BarProviders
        clock={shellOptions.clock}
        drawer={drawer}
        holdKeyboard={holdKeyboard}
        keymap={shellOptions.keymap}
        launcher={launcherControl}
        shellLinks={shellLinks}
        tray={trayState}
        workspaces={shownWorkspaces}
      >
        {/*
        First, so it paints under everything. It does not wait for the
        desktop to connect.
      */}
        <Wallpaper
          away={away}
          files={files}
          held={flipping}
          photos={listedWallpapers ?? NO_WALLPAPERS}
          picture={backgroundPicture}
          still={!shellOptions.wallpaper.rotate}
          theme={theme}
        />
        {/*
        Every display the desktop has taken up. A new display appears one
        render after the host reports it, once the reducer gives it a
        workspace.
      */}
        {screens.map(({ geometry: { name } }) => (
          <Monitor
            bar={bar}
            focused={name === windows.focused}
            key={name}
            name={name}
          />
        ))}
        {/*
        Under every window and over the wallpaper: the overview's dimmed
        screens, tiles and names.
      */}
        {overviews !== undefined && (
          <OverviewBackdrop
            cards={windows.overviewCards}
            closing={overviewPhase === "closing"}
            onClosed={overviewClosed}
            overviews={overviews}
            progress={overviewPinch}
          />
        )}
        {/*
        Every window, once for the desk and after every bar, so a window wins a
        tie with a bar it overlaps; see `Stage`.
      */}
        {screens.length > 0 && (
          <Stage
            activeId={windows.activeId}
            behindDialog={behindDialog}
            behindPanel={behindPanel}
            clientIcons={clientIcons}
            domicile={domicile}
            draggingId={windows.draggingId}
            focusedId={windows.focusedId}
            fullscreenIds={fullscreenIds}
            handed={windows.handed}
            locked={lock.locked}
            modifiers={modifiers}
            {...stageActions}
            overview={sight}
            pickAsk={windows.pickAsk}
            popups={windows.popups}
            reloadAsk={windows.reloadAsk}
            reopens={windows.closed[0]?.kind}
            replayed={windows.replayed}
            scratchpad={windows.scratchpad}
            screenBoxes={screenBoxes}
            screens={screens}
            shut={shut}
            tabPictures={shellOptions.windows.tabPictures}
            unseen={unseen}
            windows={windows.windows}
            workspaceOf={workspaceOf}
          />
        )}
        {/*
        Over every window and under the toasts and panels, on every
        workspace. Not on the lock screen.
      */}
        <PictureInPictureFloats
          pageFor={pageOfThisDocument}
          pictureInPicture={domicile.pictureInPicture}
          screenFor={pictureInPictureScreen}
          shown={screens.length > 0 && !lock.locked}
          workspaces={workspaceBoxes}
        />
        {/*
        Over every window, while the overview is open. Not while a pinch is
        still opening it: it takes the keyboard.
      */}
        {overviews !== undefined && windows.overviewOpen && (
          <OverviewPicker
            aim={windows.overviewAim}
            cards={windows.overviewCards}
            focused={windows.focused}
            onAim={overviewAimed}
            onDismiss={overviewDismissed}
            onMove={windowMovedTo}
            onPick={overviewPicked}
            onPickWindow={overviewWindowPicked}
            overviews={overviews}
          />
        )}
        {/* Panels cover the whole desktop, not one screen. */}
        <PinnedDialog
          focused={windows.focused}
          hold={overlays.hold}
          onAway={launcherDismissed}
          open={windows.launcherOpen}
          visit={overlays.visitOf(Overlay.Launcher)}
        >
          {(pinned) => (
            <Launcher
              fromPrivate={activeIsPrivate(windows)}
              glances={glances}
              hint={launcherHint}
              line={windows.launcherLine}
              onClosed={launcherClosed}
              onDismiss={launcherDismissed}
              onLaunch={launched}
              open={windows.launcherOpen}
              opening={opening}
              opens={opensFile}
              origin={launcherOrigin}
              preview={preview}
              profiles={browserProfiles}
              screen={pinned ?? windows.focused}
              search={search}
              searchApps={apps.search}
              windows={launcherWindows}
            />
          )}
        </PinnedDialog>
        {openingWith !== undefined && (
          <PinnedDialog
            focused={windows.focused}
            hold={overlays.hold}
            open
            visit={overlays.visit}
          >
            {(pinned) => (
              <OpenWith
                domicile={domicile}
                onClose={() => {
                  setOpeningWith(undefined);
                }}
                onOpen={(argv) => {
                  setOpeningWith(undefined);
                  act(WindowAction.AppLaunched(argv));
                }}
                path={openingWith}
                screen={pinned ?? windows.focused}
              />
            )}
          </PinnedDialog>
        )}
        {/* Over the windows, on the screen with the keyboard. */}
        <PinnedDialog
          focused={windows.focused}
          hold={overlays.hold}
          open={portal.url !== undefined}
          visit={overlays.visit}
        >
          {(pinned) => (
            <PortalSignIn
              onDismiss={portal.dismiss}
              screen={pinned ?? windows.focused}
              url={portal.url}
            />
          )}
        </PinnedDialog>
        {/* Over the whole desktop, like the launcher. */}
        <PinnedDialog
          focused={windows.focused}
          hold={overlays.hold}
          onAway={clipboardDismissed}
          open={windows.clipboardOpen}
          visit={overlays.visitOf(Overlay.Clipboard)}
        >
          {(pinned) => (
            <Clipboard
              entries={clipboard}
              onCopy={copied}
              onDismiss={clipboardDismissed}
              onRemove={removed}
              open={windows.clipboardOpen}
              screen={pinned ?? windows.focused}
            />
          )}
        </PinnedDialog>
        {/* Not over the lock screen, which it would show words on. */}
        {!lock.locked && (
          <Dictation dictation={dictation} screen={windows.focused} />
        )}
        {/*
        Over the windows and the overview, and under every panel, so a toast
        never covers the launcher. On the screen with the keyboard. Hidden while locked or
        casting so notifications are not shown on the lock screen or a TV.
      */}
        <NotificationToasts
          manager={toasts}
          now={now}
          onAction={pressNotification}
          onReply={notifications.reply}
          over={windows.overviewOpen ? OVERVIEW_TOP : undefined}
          screen={windows.focused}
          shown={!(lock.locked || casting)}
        />
        {/* Like the toasts, on the screen with the keyboard. */}
        <LevelNotice press={levelPress} screen={windows.focused} />
        <KeymapNotice
          press={
            keymapSwitches === 0 || keymaps === undefined
              ? undefined
              : {
                  count: keymapSwitches,
                  description: keymaps.keymaps.find(
                    ({ name }) => name === keymaps.active,
                  )?.description,
                  keymap: keymaps.active,
                }
          }
          screen={windows.focused}
        />
        {/* Under the bell that opened it. */}
        <NotificationDrawer
          handle={notificationsHandle}
          inboxes={inboxes.length === 0 ? undefined : inboxDrawer.drawer}
          items={notifications.items}
          now={now}
          onAction={pressNotification}
          onClose={closeNotifications}
          onDismiss={notifications.dismiss}
          onOpen={openNotifications}
          onPause={notifications.pauseFor}
          onReply={notifications.reply}
          onResume={notifications.resume}
          open={notificationsOpen && !lock.locked}
          pause={notifications.pause}
          screen={notificationsOn}
        />
        {/*
        Applications' dialogs, over every panel, on the screen of the window
        that asked. A dialog with no parent window goes on the focused screen.
        Screen casts show in the bar's sharing item when it has one.
      */}
        <PortalDialogs
          closedBrowsers={closedBrowsers}
          domicile={domicile}
          holdKeyboard={overlays.hold}
          microphones={microphones}
          omitAgents={showsSharing(bar)}
          omitScreenCasts={showsSharing(bar)}
          screen={windows.focused}
          screenOf={screenOf}
          shellChords={shellChords}
          shownWindows={shownWindows}
          visit={overlays.visit}
        />
        {asking !== undefined && (
          <PinnedDialog
            focused={windows.focused}
            hold={overlays.hold}
            open
            visit={overlays.visit}
          >
            {(pinned) => (
              <MailPicker
                asker={asker === undefined ? undefined : appOf(asker).name}
                lastChoice={mailLinks.lastChoice}
                link={asking.link}
                onCancel={mailLinks.cancel}
                onChoose={({ address }) => {
                  mailLinks.choose(address);
                }}
                screen={pinned ?? windows.focused}
                senders={mailLinks.senders}
              />
            )}
          </PinnedDialog>
        )}
        <PinnedDialog
          focused={windows.focused}
          hold={overlays.hold}
          open={logins.asking !== undefined}
          visit={overlays.visit}
        >
          {(pinned) => (
            <FillLogin
              asking={logins.asking}
              domicile={domicile}
              onCancel={logins.cancel}
              onLeftToUser={logins.leaveToUser}
              onLogin={logins.fill}
              profile={trayProfile?.id}
              screen={pinned ?? windows.focused}
            />
          )}
        </PinnedDialog>
        {/* Like the toasts, and not on the lock screen. */}
        <LoginNotices
          manager={logins.notices}
          screen={windows.focused}
          shown={!lock.locked}
        />
        {/* Over the launcher and the overview, which it teaches. */}
        {tour.at !== undefined && !lock.locked && (
          <TourCard
            at={tour.at}
            launcher={tour.launcher}
            lessons={tour.lessons}
            onEnd={tour.end}
            onNext={tour.next}
            screen={windows.focused}
          />
        )}
        {/* Over every panel, whose controls it labels too. */}
        {hints !== undefined && (
          <HintLayer
            active={windows.activeId}
            listTargets={domicile.browser.hintTargets}
            newWindow={hints.newWindow}
            onClose={closeHints}
            onPickWindow={pickHintedWindow}
            pressTarget={domicile.browser.pressTarget}
          />
        )}
        {/*
        Last, over every panel, so the modal launcher and clipboard cannot take
        input on a locked desk.

        Input is already blocked by the compositor; only the compositor
        unlocks. See `lock/Lock.tsx`.
      */}
        <Lock
          bar={lockBar}
          checking={lock.checking}
          locked={lock.locked}
          onUnlock={lock.unlock}
          picture={lockPicture}
          refusals={lock.refusals}
          refused={lock.refused}
          screen={windows.focused}
        />
        <NoScreens />
      </BarProviders>
    </PopupScene>
  );
};

const logKeymapFailure = (error: unknown): void => {
  log.error("could not switch the keymap", error);
};

const logInhibitorFailure = (error: unknown): void => {
  log.error("could not switch the shortcuts inhibitor", error);
};

const logVirtualMonitorFailure = (error: unknown): void => {
  log.error("could not add or remove a virtual monitor", error);
};

/** The open overlay whose key `action` is, if any. */
const openOverlay = (
  { kind }: WindowAction,
  {
    clipboardOpen,
    launcherOpen,
  }: { clipboardOpen: boolean; launcherOpen: boolean },
): Overlay | undefined => {
  switch (kind) {
    case WindowActionKind.LauncherToggled: {
      return launcherOpen ? Overlay.Launcher : undefined;
    }
    case WindowActionKind.ClipboardToggled: {
      return clipboardOpen ? Overlay.Clipboard : undefined;
    }
    default: {
      return undefined;
    }
  }
};

/** The lock screen's bar on monitor `screen`. */
const lockBar = (screen: string) => (
  <LockBar layout={LOCK_BAR} screen={screen} />
);

/** Everything the bars' items and the windows read, desktop-wide. */
const BarProviders = ({
  children,
  clock,
  drawer,
  holdKeyboard,
  keymap,
  launcher,
  shellLinks,
  tray,
  workspaces,
}: {
  children: ReactNode;
  clock: ClockOptions;
  drawer: NotificationsDrawer;
  holdKeyboard: HoldKeyboard;
  keymap: KeymapOptions;
  launcher: LauncherControl;
  shellLinks: ShellLinks;
  tray: TrayState;
  workspaces: Workspaces;
}) => (
  <WorkspacesContext value={workspaces}>
    <LauncherContext value={launcher}>
      <NotificationsContext value={drawer}>
        <TrayContext value={tray}>
          <PanelKeyboardContext value={holdKeyboard}>
            <ClockOptionsContext value={clock}>
              <KeymapOptionsContext value={keymap}>
                <ShellLinksContext value={shellLinks}>
                  {children}
                </ShellLinksContext>
              </KeymapOptionsContext>
            </ClockOptionsContext>
          </PanelKeyboardContext>
        </TrayContext>
      </NotificationsContext>
    </LauncherContext>
  </WorkspacesContext>
);

/**
 * The focused window's place in the layout, or the whole screen when it has
 * no focused window.
 *
 * The warp aims for the middle of its contents. A window hidden behind a tab
 * has only its bar. An empty screen uses its center, as sway does.
 *
 * `undefined` while the keyboard is on no screen the desktop has taken up.
 */
const focusOf = (
  screens: readonly StageScreen[],
  focused: string,
  activeId: string | undefined,
): Focus | undefined => {
  const screen = screens.find(({ geometry }) => geometry.name === focused);
  const placement = screen?.screenful.placements.find(
    ({ id }) => id === activeId,
  );
  if (screen === undefined) {
    return undefined;
  } else if (activeId === undefined) {
    return {
      box: screen.geometry.screen,
      frame: screen.geometry.screen,
      id: undefined,
    };
  } else if (placement === undefined) {
    throw new Error(`shell: window ${activeId} is not laid out on its screen`);
  } else {
    return {
      box: placement.surface ?? placement.bar,
      frame: placement.frame,
      id: placement.id,
    };
  }
};

/**
 * Runs `then` once a frame drawn after now has been painted: the second
 * animation frame from now runs after the first one's paint.
 */
const afterAFramePainted = (then: () => void) => {
  requestAnimationFrame(() => {
    requestAnimationFrame(then);
  });
};

/** Does what the launcher picked, once it has closed. */
const launch = (
  picked: Launch,
  act: (action: WindowAction) => void,
  openWith: (path: string) => void,
) => {
  switch (picked.kind) {
    case LaunchKind.Ran: {
      act(WindowAction.AppLaunched(picked.command));
      break;
    }
    case LaunchKind.Opened: {
      act(WindowAction.FileOpened(picked.path));
      break;
    }
    case LaunchKind.OpenedWith: {
      openWith(picked.path);
      break;
    }
    case LaunchKind.Browsed: {
      act(
        WindowAction.BrowserOpened(
          picked.url,
          picked.isPrivate,
          picked.profile,
        ),
      );
      break;
    }
    case LaunchKind.Switched: {
      act(WindowAction.LauncherWindowPicked(picked.id));
      break;
    }
  }
};

/**
 * What each window's chrome does, as `Stage` takes it: every action goes
 * through `act`.
 *
 * @param pointing - whether a pointer event is the user's; see
 *   `usePointerWarp`.
 * @param hover - follows the user's pointer into a window.
 */
const stageActionsOf = (
  act: (action: WindowAction) => void,
  pointing: (at: Spot) => boolean,
  hover: (id: string, at: Spot) => void,
) => ({
  onBarPress: (id: string) => {
    act(WindowAction.WindowBarPressed(id));
  },
  onClose: (...closed: Parameters<typeof WindowAction.WindowClosed>) => {
    act(WindowAction.WindowClosed(...closed));
  },
  onDescription: (window: string, description: string) => {
    act(WindowAction.BrowserDescribed(window, description));
  },
  onDismiss: (id: string) => {
    act(WindowAction.ScratchpadDismissed(id));
  },
  onDrop: () => {
    act(WindowAction.WindowDropped());
  },
  onDropOn: (id: string, aim: Aim) => {
    switch (aim.kind) {
      case AimKind.Screen: {
        act(WindowAction.WindowDroppedOnScreen(id, aim.name));
        break;
      }
      case AimKind.Group:
      case AimKind.Strip:
      case AimKind.Tab:
      case AimKind.Window: {
        act(WindowAction.WindowDroppedOn(id, aim.node, aim.edge, aim.beside));
        break;
      }
    }
  },
  onFloat: (id: string) => {
    act(WindowAction.WindowFloated(id));
  },
  onFocusRequest: (id: string) => {
    act(WindowAction.FocusRequested(id));
  },
  onFullscreen: (id: string) => {
    act(WindowAction.WindowFullscreened(id));
  },
  onGrab: (id: string) => {
    act(WindowAction.WindowGrabbed(id));
  },
  onGroupClose: (...closed: Parameters<typeof WindowAction.GroupClosed>) => {
    act(WindowAction.GroupClosed(...closed));
  },
  onGroupDropOn: (group: NodeRef, aim: Aim) => {
    switch (aim.kind) {
      case AimKind.Screen: {
        act(WindowAction.GroupDroppedOnScreen(group, aim.name));
        break;
      }
      case AimKind.Group:
      case AimKind.Strip:
      case AimKind.Tab:
      case AimKind.Window: {
        act(WindowAction.GroupDroppedOn(group, aim.node, aim.edge, aim.beside));
        break;
      }
    }
  },
  onGroupFloat: (group: NodeRef) => {
    act(WindowAction.GroupFloated(group));
  },
  onGroupFullscreen: (group: NodeRef) => {
    act(WindowAction.GroupFullscreened(group));
  },
  onGroupGrab: (group: NodeRef) => {
    act(WindowAction.GroupGrabbed(group));
  },
  // Only when the pointer actually moved. A window sliding under a still
  // pointer also fires `pointerover`, and following it would steal focus. See
  // `usePointerWarp`.
  onHover: (id: string, at: Spot) => {
    if (pointing(at)) {
      hover(id, at);
    }
  },
  onIcon: (window: string, icon: string) => {
    act(WindowAction.BrowserIconChanged(window, icon));
  },
  // In page pixels, so a float can be dragged to another screen; see
  // `floatDragged`.
  onMove: (id: string, x: number, y: number) => {
    act(WindowAction.WindowMoved(id, x, y));
  },
  onNewTab: (id: string) => {
    act(WindowAction.NewTabPressed(id));
  },
  onNewTabRun: (id: string, args: readonly string[]) => {
    act(WindowAction.NewTabRun(id, args));
  },
  onOwnSize: (id: string, by: Rect) => {
    act(WindowAction.GrownToFit(id, by));
  },
  onPageFullscreen: (id: string, fullscreen: boolean) => {
    act(WindowAction.PageFullscreened(id, fullscreen));
  },
  onReopen: () => {
    act(WindowAction.WindowReopened());
  },
  // Converted to the float's screen's pixels.
  onResize: (id: string, box: Rect, on: Geometry) => {
    act(
      WindowAction.WindowResized(id, {
        ...box,
        x: box.x - on.screen.x,
        y: box.y - on.screen.y,
      }),
    );
  },
  onSearchPages: () => {
    act(WindowAction.LauncherToggled(`${PAGES_TAG} `));
  },
  onSelect: (id: string) => {
    act(WindowAction.WindowSelected(id));
  },
  // The tiling is laid out in the screen's workspace box, so a dragged pixel
  // is a share of that.
  onStretch: (id: string, edge: Direction, stretch: Stretch, on: Geometry) => {
    act(WindowAction.WindowStretched(id, edge, stretch, on.workspace));
  },
  onTabDrop: (target: NodeRef, edge: Direction, url: string) => {
    act(WindowAction.TabDropped(target, edge, url));
  },
  onTabDuplicate: (id: string, edge: Direction) => {
    act(WindowAction.TabDuplicated(id, edge));
  },
  onTabReload: (id: string) => {
    act(WindowAction.TabReloaded(id));
  },
  onTabsClose: (ids: readonly string[]) => {
    for (const id of ids) {
      act(WindowAction.WindowClosed(id, undefined));
    }
  },
  onUrgent: (window: string, urgent: boolean) => {
    act(WindowAction.BrowserUrgent(window, urgent));
  },
});
