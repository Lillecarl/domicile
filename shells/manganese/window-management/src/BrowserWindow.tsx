/// <reference types="@domicile-desktop/sdk-react/elements" />

import { AddressBar } from "@domicile-desktop/manganese-browser/AddressBar";
import { AppAddress } from "@domicile-desktop/manganese-browser/AppAddress";
import { AppMenuBar } from "@domicile-desktop/manganese-browser/AppMenuBar";
import {
  AgentAppPopupMenu,
  AppPopupMenu,
} from "@domicile-desktop/manganese-browser/AppPopupMenu";
import {
  leftOrigin,
  siteOf,
} from "@domicile-desktop/manganese-browser/app-origin";
import {
  BrowserCommand,
  browserCommandFor,
  runsOnPress,
} from "@domicile-desktop/manganese-browser/browser-command";
import { FindBar } from "@domicile-desktop/manganese-browser/FindBar";
import { LinkTarget } from "@domicile-desktop/manganese-browser/LinkTarget";
import { mediaDeviceChoiceFor } from "@domicile-desktop/manganese-browser/media-devices";
import { PageBubble } from "@domicile-desktop/manganese-browser/PageBubble";
import { PageElementPicker } from "@domicile-desktop/manganese-browser/PageElementPicker";
import {
  AgentPageMenu,
  PageMenu,
} from "@domicile-desktop/manganese-browser/PageMenu";
import { PageProblem } from "@domicile-desktop/manganese-browser/PageProblem";
import { PageTooltip } from "@domicile-desktop/manganese-browser/PageTooltip";
import { PageViews } from "@domicile-desktop/manganese-browser/PageViews";
import { pageHistoryFor } from "@domicile-desktop/manganese-browser/page-history";
import type {
  PageContext,
  PageMenuItem,
} from "@domicile-desktop/manganese-browser/page-menu";
import {
  choosePageCommand,
  pageMenuFor,
} from "@domicile-desktop/manganese-browser/page-menu";
import { useAppMenuBar } from "@domicile-desktop/manganese-browser/useAppMenuBar";
import { useAppMessageBox } from "@domicile-desktop/manganese-browser/useAppMessageBox";
import { useAppPopupMenu } from "@domicile-desktop/manganese-browser/useAppPopupMenu";
import { useAppWindowLooks } from "@domicile-desktop/manganese-browser/useAppWindowLooks";
import { useAppWindowState } from "@domicile-desktop/manganese-browser/useAppWindowState";
import {
  useBrowserProfile,
  useExtensionName,
  useIsAppsOwnPage,
  usePinnedSite,
  useProfileExtensions,
} from "@domicile-desktop/manganese-browser/useBrowserProfile";
import { useFileRequest } from "@domicile-desktop/manganese-browser/useFileRequest";
import { useHistoryAvailability } from "@domicile-desktop/manganese-browser/useHistoryAvailability";
import { useLoading } from "@domicile-desktop/manganese-browser/useLoading";
import { useLoadProgress } from "@domicile-desktop/manganese-browser/useLoadProgress";
import {
  MenuOpener,
  useMenuOpener,
} from "@domicile-desktop/manganese-browser/useMenuOpener";
import { usePageDescription } from "@domicile-desktop/manganese-browser/usePageDescription";
import { usePageFullscreen } from "@domicile-desktop/manganese-browser/usePageFullscreen";
import { usePageIcon } from "@domicile-desktop/manganese-browser/usePageIcon";
import { usePageMenu } from "@domicile-desktop/manganese-browser/usePageMenu";
import { usePageProblem } from "@domicile-desktop/manganese-browser/usePageProblem";
import { useRefusedDownloads } from "@domicile-desktop/manganese-browser/useRefusedDownloads";
import { useShownPage } from "@domicile-desktop/manganese-browser/useShownPage";
import { useSitePermissions } from "@domicile-desktop/manganese-browser/useSitePermissions";
import { useSitePrivacy } from "@domicile-desktop/manganese-browser/useSitePrivacy";
import { useZoom } from "@domicile-desktop/manganese-browser/useZoom";
import { useZoomPopup } from "@domicile-desktop/manganese-browser/useZoomPopup";
import { ZoomPanel } from "@domicile-desktop/manganese-browser/ZoomPanel";
import {
  zoomedIn,
  zoomedOut,
} from "@domicile-desktop/manganese-browser/zoom-steps";
import { AppMessageBox } from "@domicile-desktop/manganese-page-requests/AppMessageBox";
import { DeviceAsk } from "@domicile-desktop/manganese-page-requests/DeviceAsk";
import { ExternalAppAsk } from "@domicile-desktop/manganese-page-requests/ExternalAppAsk";
import { IdentityAsk } from "@domicile-desktop/manganese-page-requests/IdentityAsk";
import { PageDialog } from "@domicile-desktop/manganese-page-requests/PageDialog";
import { PermissionAsk } from "@domicile-desktop/manganese-page-requests/PermissionAsk";
import { PickerAsk } from "@domicile-desktop/manganese-page-requests/PickerAsk";
import { PromptAsk } from "@domicile-desktop/manganese-page-requests/PromptAsk";
import { PageModalReachContext } from "@domicile-desktop/manganese-page-requests/page-modal-reach";
import { SignInAsk } from "@domicile-desktop/manganese-page-requests/SignInAsk";
import { useDeviceRequest } from "@domicile-desktop/manganese-page-requests/useDeviceRequest";
import { useDialogRequest } from "@domicile-desktop/manganese-page-requests/useDialogRequest";
import { useExternalAppRequest } from "@domicile-desktop/manganese-page-requests/useExternalAppRequest";
import { useIdentityRequest } from "@domicile-desktop/manganese-page-requests/useIdentityRequest";
import { useLinkOpener } from "@domicile-desktop/manganese-page-requests/useLinkOpener";
import type { PermissionRequest } from "@domicile-desktop/manganese-page-requests/usePermissionRequest";
import { usePermissionRequest } from "@domicile-desktop/manganese-page-requests/usePermissionRequest";
import { usePickerRequest } from "@domicile-desktop/manganese-page-requests/usePickerRequest";
import { usePromptRequest } from "@domicile-desktop/manganese-page-requests/usePromptRequest";
import { useSignInRequest } from "@domicile-desktop/manganese-page-requests/useSignInRequest";
import {
  acceleratedBy,
  openedByMnemonic,
} from "@domicile-desktop/sdk/app-menu";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import { logger } from "@domicile-desktop/sdk/logger";
import { PreviewedWindow } from "@domicile-desktop/sdk/previewed-window";
import {
  WEBVIEW_DIALOG_EVENT,
  WEBVIEW_FOCUS_REQUEST_EVENT,
  WEBVIEW_GUEST_FOCUS_EVENT,
  WEBVIEW_GUEST_KEYDOWN_EVENT,
  WEBVIEW_GUEST_KEYUP_EVENT,
  WEBVIEW_ZOOM_IN_REQUEST_EVENT,
  WEBVIEW_ZOOM_OUT_REQUEST_EVENT,
} from "@domicile-desktop/sdk/webview-element";
import { FilePicker } from "@domicile-desktop/sdk-component-library/FilePicker";
import { desktopFolders } from "@domicile-desktop/sdk-component-library/folders";
import type { ComponentProps, FocusEvent, RefCallback } from "react";
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { css, cx } from "../styled-system/css";
import { flex } from "../styled-system/patterns";
import { copiedText } from "./copied-text";
import { endsOwnAnimation } from "./own-animation";
import { CROSSING } from "./placement";
import type { Rect } from "./rect";
import type { Restack } from "./restacking";
import { SlidingScreen } from "./sliding-screen";
import { useLowered } from "./useLowered";
import { useReclaimFocus } from "./useReclaimFocus";
import type { Settler } from "./useSettling";
import { UPRIGHT, useSettling } from "./useSettling";
import { BLANK_PAGE } from "./window";
import type { WindowMotion } from "./window-motion";
import { isLeaving, isMoving, isSlidingIn } from "./window-motion";
import {
  bottomCornerStyles,
  clickThroughStyles,
  clippedAlong,
  contentsScaledAbout,
  edgeStyles,
  heldStyles,
  keptAt,
  movingStyles,
  originOf,
  placedAt,
  settlingStyles,
  shuffledBy,
  windowStyles,
} from "./window-styles";

const log = logger("windows");

type Props = {
  /**
   * Whether a dialog covers the desktop, such as the launcher or a portal's.
   * What a page asks from its address bar goes out of sight behind it.
   */
  behindDialog?: boolean | undefined;
  /**
   * Whether a desktop panel, such as the launcher, covers the desktop. Opening
   * one hands the page the keyboard, and the engine then refocuses the last
   * guest as if clicked. A covered page cannot be clicked, so that is not a
   * user reach (see `onReach`).
   */
  behindPanel: boolean;
  /**
   * Used to tell the host that no client holds the keyboard, and to list
   * directories for the file picker. The page lives in the shell's own window,
   * so focusing it takes focus from any client.
   */
  domicile: Domicile;
  /** Whether the pointer passes through this window, as during a drag. */
  clickThrough: boolean;
  /**
   * Whether another tab in its container covers it. A covered page cannot be
   * clicked, so its guest taking focus is not a user reach (see `onReach`).
   */
  covered: boolean;
  /**
   * Whether it just moved to another tab group, so it eases there over the
   * strips it passes. See `crossing.ts`.
   */
  crossing?: boolean | undefined;
  /** The window's `z-index`, which the SDK reports to the host. */
  depth: number;
  /**
   * Whether the user is dragging or resizing this window, so its box follows
   * the pointer.
   */
  dragging: boolean;
  /** Whether the shell considers this window focused. */
  focused: boolean;
  /**
   * Whether the desk is locked. While locked the lock screen owns the
   * keyboard, so a focused window never holds it (see `holdsKeyboard`): a
   * guest left focused would take the keys the compositor routes to the lock
   * screen. Distinct from {@link Props.behindPanel}, which a window may hold
   * the keyboard behind (a page opened from an extension's popup). Defaults
   * to unlocked.
   */
  locked?: boolean | undefined;
  /**
   * The box spanning the title bar and contents; the transform origin (see
   * {@link scaledAbout}). `undefined` when {@link Props.rect} is.
   */
  frame: Rect | undefined;
  /**
   * Its tab in the strip, which its contents grow out of as it opens (see
   * {@link contentsScaledAbout}).
   */
  tab?: Rect | undefined;
  /** Whether this window is fullscreen, which removes its edge and corners. */
  fullscreen: boolean;
  /** Whether an agent's seat holds this window, rather than the user. */
  heldByAnAgent?: boolean | undefined;
  /** Lists a directory for the file picker. */
  folders?: typeof desktopFolders;
  /**
   * The window's current animation, if any.
   *
   * A leaving window keeps showing its page but requests no keyboard, takes
   * no pointer and is inert.
   */
  motion: WindowMotion;
  /**
   * Called when the motion's animation ends, so a closed window can be
   * removed. Uses the animation event so the duration lives only in CSS.
   */
  onMotionEnded: () => void;
  /**
   * The page's description, `""` for none, with {@link Props.window}. See
   * `usePageDescription`.
   */
  onDescription: (window: string, description: string) => void;
  /**
   * The page's icon URL, `""` for none, with {@link Props.window}. See
   * `usePageIcon`.
   */
  onIcon: (window: string, icon: string) => void;
  /**
   * The page entered or left fullscreen, as a video's fullscreen button does.
   * The window should fill its screen while it is. See `usePageFullscreen`.
   */
  /**
   * Called when the page (`window.focus()`, or `client.focus()` from a
   * notification click) or an extension asks for this window in front. See
   * `WEBVIEW_FOCUS_REQUEST_EVENT`.
   */
  onFocusRequest: () => void;
  onPageFullscreen: (fullscreen: boolean) => void;
  /**
   * Called when the user moves focus into this window (page or address bar).
   * Fires for every click, since a click raises the window even when it is
   * already focused.
   *
   * Clicks inside the guest page send no pointer or focus events to this
   * document, so the element reports them with
   * {@link WEBVIEW_GUEST_FOCUS_EVENT}.
   */
  onReach: () => void;
  /** Ctrl+Shift+A: pick one of the open pages, as in Chrome's tab search. */
  onSearchPages: () => void;
  /**
   * Whether the window wants the user's attention, with {@link Props.window}:
   * as it mounts, then on each change.
   */
  onUrgent?: ((window: string, urgent: boolean) => void) | undefined;
  /**
   * How many times `browser pick` has run, when this window was the last it
   * ran on. A new count turns the pick mode on or off.
   */
  pickAsk?: number | undefined;
  /**
   * How many times a tab's menu has reloaded a page, when this window's was
   * the last. A new count reloads the page.
   */
  reloadAsk?: number | undefined;
  /**
   * The `chrome.windows` id for an extension popup window, or `undefined` for
   * a normal browser window. Popup windows have no address bar, as in Chrome.
   */
  popupWindow?: number | undefined;
  /**
   * The address the page was at when the window's address bar was hidden, or
   * `undefined` while it has one: an app window's start, or where the
   * `address-bar` command hid it. Off that origin the window shows a
   * read-only address. See docs/architecture/WEB-APPS.md.
   */
  barHiddenAt?: string | undefined;
  /**
   * Whether the page is private. The address bar says so, and the page's new
   * windows are private too.
   */
  isPrivate?: boolean;
  /**
   * The contents' box, or `undefined` when off screen (another workspace, or
   * behind a tab).
   */
  rect: Rect | undefined;
  /**
   * Whether the user is resizing windows with the pointer. Sets the
   * `<webview>`'s `resizing` attribute, so the engine shows each new box
   * without waiting for the page to draw at it.
   */
  resizing: boolean;
  /** The restack shuffle in progress, if any. See `shuffledBy`. */
  restack?: Restack | undefined;
  /** Eases the window into a new box; see `useSettling`. */
  settler?: Settler | undefined;
  /** Whether a fullscreen window covers it. See `fullscreen-cover.ts`. */
  underFullscreen?: boolean | undefined;
  /**
   * Whether nobody sees the page where it is drawn: behind another tab, under
   * the wallpaper on a hidden workspace, or in the overview. Sets the
   * `<webview>`'s `unseen` attribute, so the engine draws none of its popups,
   * such as an agent's `<select>` list, over the desk.
   */
  unseen?: boolean | undefined;
  /**
   * The engine's browser window id, set as the view's `window` attribute.
   *
   * The engine reads it once when the view is inserted, so it must not change.
   * A recreated view is refused while the first one holds the page.
   */
  window: string;
};

/**
 * A browser window: an address bar over a `<webview>`. See
 * `docs/SHELL-BROWSER-WINDOWS.md` and
 * `shells/manganese/window-management/docs/FOCUS-INTERNALS.md`.
 */
export const BrowserWindow = ({
  barHiddenAt,
  behindDialog = false,
  behindPanel,
  clickThrough,
  covered,
  crossing = false,
  depth,
  domicile,
  dragging,
  focused,
  frame,
  fullscreen,
  heldByAnAgent = false,
  isPrivate = false,
  folders: foldersOf = desktopFolders,
  locked = false,
  motion,
  onDescription,
  onFocusRequest,
  onIcon,
  onMotionEnded,
  onPageFullscreen,
  onReach,
  onSearchPages,
  onUrgent,
  pickAsk,
  popupWindow,
  rect,
  reloadAsk,
  resizing,
  restack,
  settler,
  tab,
  underFullscreen = false,
  unseen = false,
  window,
}: Props) => {
  // A leaving window still draws as focused but stops taking the keyboard,
  // which has moved to the next window. A locked desk stops it too: the lock
  // screen owns the keyboard, so the window must neither take the keyboard nor
  // keep a focused guest, which would catch the keys meant for the lock
  // screen. This releases focus off a guest as the desk locks (see the
  // `releaseFocus` effect) and refuses every path that would give it back.
  const leaving = isLeaving(motion);
  const holdsKeyboard = focused && !leaving && !locked;
  // Whether nothing can click the page, so its guest taking focus is the
  // engine's doing rather than the user's.
  const unclickable = covered || behindPanel;
  // `null` because React passes `null` to a callback ref on unmount.
  const [view, setView] = useState<HTMLWebViewElement | null>(null);
  /** The page and the app's views over it, whose keys bubble up to it. */
  const [page, setPage] = useState<HTMLDivElement | null>(null);
  // The page or app view that last had focus, which gets the keyboard back
  // with the window, as Electron's focus manager restores a window's focused
  // view. Claude Desktop's chat is a view over its title bar page.
  const [lastFocused, setLastFocused] = useState<
    HTMLWebViewElement | undefined
  >(undefined);
  const pageFocus = lastFocused?.isConnected
    ? lastFocused
    : (view ?? undefined);
  // The whole window, used to check whether focus is inside it and to ease it
  // into a new box. A ref because only effects read it.
  const element = useRef<HTMLElement>(null);
  const lowered = useLowered(depth);
  const sliding = useContext(SlidingScreen);
  // The box the window eases from, while it settles.
  const [settlingFrom, setSettlingFrom] = useState<Rect | undefined>(undefined);
  useSettling({
    dragged: dragging,
    element: element,
    onSettling: setSettlingFrom,
    origin:
      rect === undefined || frame === undefined
        ? undefined
        : originOf(frame, rect),
    over: crossing ? CROSSING : undefined,
    rect,
    settler,
    still: dragging || isMoving(motion),
  });
  // The page's actual URL and connection security, including navigations
  // the shell did not start (links, redirects, form posts).
  const shown = useShownPage(view);
  const address = addressOf(shown.url);
  const pageProfile = useBrowserProfile(domicile, window);
  const isAppsOwnPage = useIsAppsOwnPage(domicile, window);
  usePageIcon(view, window, onIcon);
  usePageDescription(view, window, onDescription);
  const { canGoBack, canGoForward } = useHistoryAvailability(view);
  const loading = useLoading(view);
  const loadProgress = useLoadProgress(view);
  // The zoom popup over the page. Only while the page is in front, so it
  // never sits over another window.
  const {
    close: closePopup,
    cue: popupCue,
    open: zoomShown,
    show: showPopup,
  } = useZoomPopup(holdsKeyboard && !covered);
  const zoom = useZoom(view);
  // A fullscreen page, such as a video, fills the window without its bar.
  // So does one of an Electron app's views over it.
  const ownPageFullscreen = usePageFullscreen(
    view,
    fullscreen,
    onPageFullscreen,
  );
  const [viewFullscreen, setViewFullscreen] = useState(false);
  const pageFullscreen = ownPageFullscreen || viewFullscreen;
  // An Electron app's win.setFullScreen does as a fullscreen page does, and
  // the app hears what the window is.
  useAppWindowState(domicile, window, fullscreen, onPageFullscreen);
  // True while `focusOwn` is calling `focus()`. Focus events fire
  // synchronously inside that call, so this marks them as not user reaches.
  const focusing = useRef(false);
  const folders = useMemo(
    () => foldersOf(domicile.files),
    [domicile, foldersOf],
  );
  // A pending file request from the page, or from one of an Electron app's
  // views over it, as an upload or a download in either asks for a path. The
  // request bubbles, so the element around them all hears it. The engine
  // draws no dialog; see `useFileRequest`.
  const asking = useFileRequest(page, folders);
  // The file picker's input. While open it takes the window's keyboard.
  const [pickerBox, setPickerBox] = useState<HTMLInputElement | null>(null);
  // Whether the find bar is open, and its input.
  const [finding, setFinding] = useState(false);
  const [findBox, setFindBox] = useState<HTMLInputElement | null>(null);
  // The address field, which Ctrl+L and Alt+D focus. None while the window
  // has no address bar.
  const [addressBox, setAddressBox] = useState<HTMLInputElement | null>(null);
  // The context menu the page asked for. The engine draws none.
  const [menu, dismissMenu] = usePageMenu(view);
  const whoseWindow = { focused, heldByAnAgent };
  const menuOpener = useMenuOpener(menu, whoseWindow, dismissMenu);
  // The page's site's permissions, and the request it is waiting on. The
  // engine draws no prompt; the address bar's site permissions panel does, or
  // this window over the page when it has no address bar.
  const sitePermissions = useSitePermissions(view);
  // What the page blocks, for the address bar's protections button.
  const privacy = useSitePrivacy(view);
  const {
    forget: forgetRefusal,
    refused: downloadsBlocked,
    request: permissionRequest,
  } = useRefusedDownloads(
    usePermissionRequest(view),
    shown.url,
    sitePermissions,
  );
  // What asks that request: the address bar's panel, or the question over the
  // page. It leaves the keyboard where the user types, and is focused only as
  // the window gets it.
  const [permissionBox, setPermissionBox] = useState<HTMLElement | null>(null);
  // The device the page asked for. The engine draws no chooser; this window
  // asks over the page, address bar or not.
  const deviceRequest = useDeviceRequest(view);
  const [deviceBox, setDeviceBox] = useState<HTMLElement | null>(null);
  // The `alert()`, `confirm()`, `prompt()` or `beforeunload` the page is
  // paused on, and the element in it to focus. The engine draws no dialog.
  const dialogRequest = useDialogRequest(view);
  const [dialogBox, setDialogBox] = useState<HTMLElement | null>(null);
  // Whether the user sees the window, so what is drawn over the whole desk for
  // it may be up. A window raised over others stays in sight, since a press on
  // such a panel raises its window.
  const visible =
    rect !== undefined &&
    !(
      behindDialog ||
      covered ||
      leaving ||
      locked ||
      underFullscreen ||
      unseen ||
      isSlidingIn(motion)
    );
  // The permission panel is drawn over the page's dialog too.
  const inSight = visible && dialogRequest === undefined;
  // The page's dialog while it reaches past a window too small for it.
  const [reaching, setReaching] = useState<HTMLElement | null>(null);
  const pastWindow = useMemo(
    () => ({ isPrivate, ref: setReaching }),
    [isPrivate],
  );
  // The request whose panel was last out of sight. As it comes back the
  // keyboard is the page's, so what the user types answers nothing.
  const [unseenRequest, setUnseenRequest] =
    useState<typeof permissionRequest>(undefined);
  if (!inSight && unseenRequest !== permissionRequest) {
    setUnseenRequest(permissionRequest);
  }
  const permissionFocus =
    permissionRequest === unseenRequest ? null : permissionBox;
  // The message box an Electron app asks over this window, and the button
  // in it to focus. The engine draws no dialog.
  const appBox = useAppMessageBox(domicile, window);
  // A popup menu the app opened (`Menu.popup`), such as its menu button's.
  const appPopup = useAppPopupMenu(domicile, window);
  const popupOpener = useMenuOpener(appPopup, whoseWindow, appPopup?.putAway);
  const [appBoxButton, setAppBoxButton] = useState<HTMLElement | null>(null);
  // The link for an application the page opened, the application that opens
  // it, and the element to focus. The engine draws no dialog.
  const externalApp = useExternalAppRequest(view);
  const linkOpener = useLinkOpener(domicile, externalApp?.url);
  const [appAskBox, setAppAskBox] = useState<HTMLElement | null>(null);
  // The user name and password a site or proxy asked for, and the field to
  // focus. The engine draws no dialog.
  const signIn = useSignInRequest(view);
  const [signInBox, setSignInBox] = useState<HTMLElement | null>(null);
  // File access, a certificate, Bluetooth pairing or an extension's
  // permissions, and the element to focus. The engine draws no dialog.
  const prompt = usePromptRequest(view);
  const [promptBox, setPromptBox] = useState<HTMLElement | null>(null);
  // The "Sign in with" step the site's sign-in is on, and the element to
  // focus when it asks over the page. The engine draws no account chooser.
  const identity = useIdentityRequest(view);
  const [identityBox, setIdentityBox] = useState<HTMLElement | null>(null);
  // The color, date or list picker a form control in the page opened, and
  // the element in it to focus. The engine draws no picker.
  const pagePicker = usePickerRequest(view);
  const [pagePickerBox, setPagePickerBox] = useState<HTMLElement | null>(null);
  // Why the page shows nothing: a failed load or a crash, which the shell
  // draws over the blank page; and its first answer, to focus. Not
  // always a fault: Claude Desktop ends its window's page to save memory while
  // its chat view covers it.
  const problem = usePageProblem(view);
  const [problemBox, setProblemBox] = useState<HTMLElement | null>(null);
  // Whether the user is picking elements of the page, and the note they write
  // about them.
  const [picking, setPicking] = useState(false);
  const [pickNote, setPickNote] = useState<HTMLElement | null>(null);
  // Where the user asked to hide something, which picking then starts from.
  const [hideAt, setHideAt] = useState<{ x: number; y: number } | undefined>(
    undefined,
  );
  const [ranPick, setRanPick] = useState(pickAsk);
  if (pickAsk !== ranPick) {
    setRanPick(pickAsk);
    if (pickAsk !== undefined) {
      setPicking(!picking);
      setHideAt(undefined);
    }
  }
  // What must be answered before anything else in the page.
  const blocking =
    pickerBox ?? appBoxButton ?? dialogBox ?? signInBox ?? promptBox;
  // What the page waits on, which takes the keyboard while it is open. So does
  // the pick mode's note. The page's problem takes it only from the page: an
  // app's view the user works in may cover the problem.
  const waiting =
    blocking ??
    deviceBox ??
    identityBox ??
    appAskBox ??
    pagePickerBox ??
    (pageFocus === view ? problemBox : null) ??
    pickNote;

  // Focuses an element in this window without reporting it as a user reach.
  // All programmatic focus here must go through this.
  //
  // Never scrolls: a window arriving with a workspace switch is off screen,
  // and scrolling it into view would scroll the whole desk.
  const focusOwn = useCallback((target: HTMLElement) => {
    focusing.current = true;
    target.focus({ preventScroll: true });
    focusing.current = false;
  }, []);

  // Reports a click in the guest page (see `onReach`).
  //
  // Ignored while nothing can click the page. When the page regains the
  // keyboard (such as when the launcher opens), the engine refocuses the last
  // guest and fires this event as if clicked, which would raise a hidden tab
  // or move focus to another screen.
  useEffect(() => {
    if (view === null) {
      return undefined;
    } else {
      const reached = () => {
        if (!(focusing.current || unclickable)) {
          onReach();
        }
      };
      view.addEventListener(WEBVIEW_GUEST_FOCUS_EVENT, reached);
      return () => {
        view.removeEventListener(WEBVIEW_GUEST_FOCUS_EVENT, reached);
      };
    }
  }, [onReach, unclickable, view]);

  // Remembers which page or view took focus. See `lastFocused`.
  useEffect(() => {
    if (page === null) {
      return undefined;
    } else {
      const entered = ({ target }: Event) => {
        if (isWebView(target)) {
          setLastFocused(target);
        }
      };
      page.addEventListener("focusin", entered);
      return () => {
        page.removeEventListener("focusin", entered);
      };
    }
  }, [page]);

  // The page or an extension asked to raise this window (see
  // `onFocusRequest`), or one of the app's views asked for the keyboard
  // (`webContents.focus()`).
  //
  // A view only moves the keyboard inside its window, and gets it when the
  // user comes back if they are elsewhere. It never raises the window, as on
  // Wayland, where Electron's request is refused: an app that asks just after
  // the user picked another tab, before it hears its window lost the
  // keyboard, would take the window back.
  useEffect(() => {
    if (page === null) {
      return undefined;
    } else {
      // Only a page fires it, and everything over the page is the shell's.
      const asked = ({ target }: Event) => {
        if (isWebView(target)) {
          setLastFocused(target);
          if (holdsKeyboard && !behindPanel) {
            focusOwn(target);
          }
          if (target === view) {
            onFocusRequest();
          }
        } else {
          throw new Error("browser window: a focus request from no page");
        }
      };
      page.addEventListener(WEBVIEW_FOCUS_REQUEST_EVENT, asked);
      return () => {
        page.removeEventListener(WEBVIEW_FOCUS_REQUEST_EVENT, asked);
      };
    }
  }, [behindPanel, focusOwn, holdsKeyboard, onFocusRequest, page, view]);

  // A page asking to stay is closing, perhaps behind a tab. Raise it so the
  // user sees the question, as Chrome switches to the tab.
  useEffect(() => {
    if (view === null) {
      return undefined;
    } else {
      const asked = ({ dialogType }: DomicileDialogEvent) => {
        if (dialogType === "beforeunload") {
          onFocusRequest();
        }
      };
      view.addEventListener(WEBVIEW_DIALOG_EVENT, asked);
      return () => {
        view.removeEventListener(WEBVIEW_DIALOG_EVENT, asked);
      };
    }
  }, [onFocusRequest, view]);

  // Zooms the page to `next` of its zoom at press time, not render state,
  // because zoom is per site and another window may have changed it.
  const zoomBy = useCallback(
    (next: (zoom: number) => number) => {
      driverOf(view)((loaded) => {
        loaded.setZoom(next(loaded.zoom));
        showPopup();
      });
    },
    [showPopup, view],
  );

  // Runs a browser command from a chord in the address bar, a chord the page
  // did not handle, or a button.
  const run = useCallback(
    (command: BrowserCommand) => {
      if (view === null) {
        throw new Error("browser window: no view to drive");
      } else {
        switch (command) {
          case BrowserCommand.Back: {
            view.goBack();
            break;
          }
          // An open bar refocuses with its text selected, as in Chrome. A new
          // bar focuses on mount; see the effect below.
          case BrowserCommand.Find: {
            setFinding(true);
            if (findBox !== null) {
              focusOwn(findBox);
              findBox.select();
            }
            break;
          }
          // As Chrome's focus-location: the field takes the keyboard with its
          // text selected. A window with no bar, such as an app's, has no
          // field, and the key does nothing there, as in Chrome.
          case BrowserCommand.FocusAddress: {
            if (addressBox !== null) {
              focusOwn(addressBox);
              addressBox.select();
            }
            break;
          }
          case BrowserCommand.Forward: {
            view.goForward();
            break;
          }
          // The view asks the desktop for a DevTools window, as a
          // `target="_blank"` link does.
          case BrowserCommand.Inspect: {
            view.inspect();
            break;
          }
          case BrowserCommand.Pick: {
            setPicking((on) => !on);
            setHideAt(undefined);
            break;
          }
          case BrowserCommand.Print: {
            view.print();
            break;
          }
          case BrowserCommand.Reload: {
            forgetRefusal();
            view.reload();
            break;
          }
          case BrowserCommand.SearchPages: {
            onSearchPages();
            break;
          }
          case BrowserCommand.ZoomIn: {
            zoomBy(zoomedIn);
            break;
          }
          case BrowserCommand.ZoomOut: {
            zoomBy(zoomedOut);
            break;
          }
          case BrowserCommand.ZoomReset: {
            zoomBy(unzoomed);
            break;
          }
        }
      }
    },
    [addressBox, findBox, focusOwn, forgetRefusal, onSearchPages, view, zoomBy],
  );

  // A count from before the window drew has run.
  const ranReload = useRef(reloadAsk);
  useEffect(() => {
    if (reloadAsk !== ranReload.current) {
      ranReload.current = reloadAsk;
      if (reloadAsk !== undefined) {
        run(BrowserCommand.Reload);
      }
    }
  }, [reloadAsk, run]);

  // An Electron app's menu bar, the menu open on it, and whether Alt showed a
  // bar that hides until Alt (`autoHideMenuBar`).
  const menuBar = useAppMenuBar(domicile, window);
  // What an Electron app asks of its window's looks and input.
  const looks = useAppWindowLooks(domicile, window);
  // The page's dialog the user had the window's keyboard for. The page waits
  // on any other, so the window wants attention, as a client's refused the
  // keyboard does until it gets it.
  const [attended, setAttended] = useState<typeof dialogRequest>(undefined);
  if (holdsKeyboard && attended !== dialogRequest) {
    setAttended(dialogRequest);
  }
  const urgent =
    looks.urgent || (dialogRequest !== undefined && dialogRequest !== attended);
  const tellUrgent = useEffectEvent((urgent: boolean) => {
    onUrgent?.(window, urgent);
  });
  useEffect(() => {
    tellUrgent(urgent);
  }, [urgent]);
  const [openMenu, setOpenMenu] = useState<number | undefined>(undefined);
  const [menuBarShown, setMenuBarShown] = useState(false);
  // Whether Alt is down with nothing pressed with it, so letting it go is a
  // tap that shows or hides an auto-hidden bar.
  const altAlone = useRef(false);
  const shownMenuBar =
    menuBar?.visible === true &&
    !pageFullscreen &&
    (!menuBar.autoHide || menuBarShown || openMenu !== undefined)
      ? menuBar
      : undefined;
  const openedMenu = useCallback((opened: number | undefined) => {
    setOpenMenu(opened);
    // A choice or Escape puts an auto-hidden bar away, as on Electron.
    if (opened === undefined) {
      setMenuBarShown(false);
    }
  }, []);
  const chooseMenuEntry = useCallback(
    (id: number) => {
      domicile.browser.clickMenu(window, id);
    },
    [domicile, window],
  );

  // Focuses the find bar when it opens.
  useEffect(() => {
    if (findBox !== null) {
      focusOwn(findBox);
    }
  }, [findBox, focusOwn]);

  // Keys pressed in the guest never reach this document. The engine forwards
  // chords the page did not handle, and Ctrl+wheel as zoom requests, so sites
  // keep their own bindings as in Chrome. See `WEBVIEW_GUEST_KEYDOWN_EVENT`.
  // An Electron app's views are part of its window, so the app's keys are
  // heard from them too; the browser's keys act on the window's own page, so
  // only that page's run them.
  useEffect(() => {
    if (view === null || page === null) {
      return undefined;
    } else {
      const pressed = (event: KeyboardEvent) => {
        altAlone.current =
          event.key === "Alt" &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          (altAlone.current || !event.repeat);
        // An app's accelerators come before the browser's keys, as its menu
        // runs them in Electron, and Alt with a mnemonic opens a menu.
        const accelerated =
          menuBar === undefined
            ? undefined
            : acceleratedBy(menuBar.shortcuts, event);
        const mnemonic =
          menuBar === undefined || !menuBar.visible
            ? undefined
            : openedByMnemonic(menuBar.entries, event);
        // A reload or another page loses what is unsaved in an Electron app, so
        // only the app's menu does it.
        const command =
          event.target === view ? browserCommandFor(event) : undefined;
        const isAppsKey =
          isAppsOwnPage &&
          command !== undefined &&
          NOT_ON_APPS_PAGES.has(command);
        if (accelerated !== undefined) {
          chooseMenuEntry(accelerated.id);
        } else if (mnemonic !== undefined) {
          setOpenMenu(mnemonic.id);
        } else if (
          command !== undefined &&
          !isAppsKey &&
          runsOnPress(event, command)
        ) {
          run(command);
        }
      };
      const released = (event: KeyboardEvent) => {
        if (event.key === "Alt" && altAlone.current) {
          altAlone.current = false;
          if (menuBar?.visible === true && menuBar.autoHide) {
            setMenuBarShown((shown) => !shown);
          }
        }
      };
      const zoomIn = () => {
        zoomBy(zoomedIn);
      };
      const zoomOut = () => {
        zoomBy(zoomedOut);
      };
      // The engine takes the desktop's chords, so `pressed` hears none.
      const stopShortcuts = domicile.keyboard.on("shortcut", () => {
        altAlone.current = false;
      });
      page.addEventListener(WEBVIEW_GUEST_KEYDOWN_EVENT, pressed);
      page.addEventListener(WEBVIEW_GUEST_KEYUP_EVENT, released);
      view.addEventListener(WEBVIEW_ZOOM_IN_REQUEST_EVENT, zoomIn);
      view.addEventListener(WEBVIEW_ZOOM_OUT_REQUEST_EVENT, zoomOut);
      return () => {
        stopShortcuts();
        page.removeEventListener(WEBVIEW_GUEST_KEYDOWN_EVENT, pressed);
        page.removeEventListener(WEBVIEW_GUEST_KEYUP_EVENT, released);
        view.removeEventListener(WEBVIEW_ZOOM_IN_REQUEST_EVENT, zoomIn);
        view.removeEventListener(WEBVIEW_ZOOM_OUT_REQUEST_EVENT, zoomOut);
      };
    }
  }, [chooseMenuEntry, isAppsOwnPage, menuBar, page, run, view, zoomBy]);

  // Gives the keyboard to the focused window's page.
  //
  // - Calls `focusChrome` so the compositor stops sending keys to the last
  //   client and the engine stops forwarding this document's keys to it. The
  //   engine does this for `<app>` but not for `<webview>`.
  // - Skips the page if focus is already in this window. Otherwise a click in
  //   the address bar would have its focus pulled into the page.
  // - Focuses the file picker or the page's dialog instead while one is open,
  //   since the page is waiting on it. A failed load waits on nothing, so it
  //   leaves an address being typed alone.
  // - Focuses the site permissions panel while it asks, unless it was out of
  //   sight.
  const giveKeyboard = (
    waiting: HTMLElement | null,
    permissionFocus: HTMLElement | null,
  ) => {
    if (holdsKeyboard && pageFocus !== undefined) {
      domicile.windows.focusShell();
      const typesAddress =
        addressBox !== null && addressBox === document.activeElement;
      if (waiting !== null && !(waiting === problemBox && typesAddress)) {
        focusOwn(waiting);
      } else if (!holdsFocus(element.current)) {
        focusOwn(permissionFocus ?? pageFocus);
      }
    }
  };
  // As the window gets the keyboard, or another of its pages does. Even behind
  // a desktop panel: a page opened from an extension's popup shuts the popup.
  const windowReached = useEffectEvent(() => {
    giveKeyboard(waiting, permissionFocus);
  });
  useEffect(() => {
    if (holdsKeyboard && pageFocus !== undefined) {
      windowReached();
    }
  }, [holdsKeyboard, pageFocus]);
  // As what the page waits on changes, or its permissions panel comes or goes.
  // Leaves the keyboard in a desktop panel, such as the launcher, until it
  // closes.
  const pageAsks = useEffectEvent(
    (waiting: HTMLElement | null, permissionFocus: HTMLElement | null) => {
      if (!behindPanel) {
        giveKeyboard(waiting, permissionFocus);
      }
    },
  );
  useEffect(() => {
    pageAsks(waiting, permissionFocus);
  }, [permissionFocus, waiting]);
  // As that panel closes, since the page may have taken the keyboard behind it.
  // `useReclaimFocus` gives a page that waits on nothing its own back.
  const panelClosed = useEffectEvent(() => {
    if (waiting !== null) {
      giveKeyboard(waiting, permissionFocus);
    }
  });
  useEffect(() => {
    if (!behindPanel) {
      panelClosed();
    }
  }, [behindPanel]);

  // As the last of an Electron app's menus closes, since a press on the bar
  // moved focus to it. What a choice opened keeps the keyboard.
  //
  // After the key's or press's task: ArrowLeft closes a menu before it opens
  // the one beside it, and the page would see focus come and go.
  const menusPutAway = useEffectEvent(() => {
    if (
      holdsKeyboard &&
      !behindPanel &&
      pageFocus !== undefined &&
      isFocusOnMenus()
    ) {
      focusOwn(waiting ?? permissionFocus ?? pageFocus);
    }
  });
  const isMenuOpen = openMenu !== undefined;
  const hadMenuOpen = useRef(false);
  useEffect(() => {
    if (isMenuOpen) {
      hadMenuOpen.current = true;
      return undefined;
    } else if (hadMenuOpen.current) {
      const settled = setTimeout(() => {
        hadMenuOpen.current = false;
        menusPutAway();
      }, 0);
      return () => {
        clearTimeout(settled);
      };
    } else {
      return undefined;
    }
  }, [isMenuOpen]);

  // Takes the keyboard back for the file picker or the page's dialog when the
  // waiting page takes focus. The PDF viewer refocuses its own button after
  // asking where to save, and the keys would follow it into the page. Not
  // behind a panel, where that is the engine's doing (see `onReach`).
  useEffect(() => {
    if (view === null || waiting === null || behindPanel) {
      return undefined;
    } else {
      const reclaim = () => {
        focusOwn(waiting);
      };
      view.addEventListener(WEBVIEW_GUEST_FOCUS_EVENT, reclaim);
      return () => {
        view.removeEventListener(WEBVIEW_GUEST_FOCUS_EVENT, reclaim);
      };
    }
  }, [behindPanel, focusOwn, view, waiting]);

  // Releases focus when the window loses it. The engine forwards keys from this
  // document to clients, but keys sent to a focused guest never reach the
  // document. A guest left focused would block typing into every client.
  useEffect(() => {
    if (!holdsKeyboard) {
      releaseFocus(element.current);
      releaseFocus(reaching);
    }
  }, [holdsKeyboard, reaching]);

  // Restores focus if chrome takes it later, such as when another window
  // closes. See `useReclaimFocus`. Targets the picker or the dialog while one
  // is open. Not behind a panel or the lock screen, whose keys must not reach
  // the page.
  useReclaimFocus<HTMLElement>(
    waiting ?? permissionFocus ?? pageFocus ?? null,
    holdsKeyboard && !behindPanel,
    focusOwn,
  );

  const withView = driverOf(view);

  // Opens a link from the page in another browser window: in this one's
  // profile when it is private, so the link stays private, and otherwise in
  // its site's.
  const openWindow = (url: string): void => {
    openBrowserWindow(domicile, url, {
      isPrivate,
      profile: isPrivate ? pageProfile?.profile.id : undefined,
    });
  };

  const drive = (command: (view: HTMLWebViewElement) => void) => () => {
    withView(command);
  };

  // A popup, a window whose bar is hidden or a fullscreen page has no address
  // bar.
  const hasAddressBar =
    popupWindow === undefined && barHiddenAt === undefined && !pageFullscreen;

  // The permission request to ask over the page, with no address bar to ask
  // it.
  const askedOverPage = hasAddressBar ? undefined : permissionRequest;

  // Reports focus entering this window as a user reach.
  const reach = (event: FocusEvent) => {
    // Skips focus from `focusOwn` and an unclickable guest regaining focus,
    // which also fires `focusin` on the view.
    if (!(focusing.current || (unclickable && event.target === view))) {
      onReach();
    }
  };

  // Closes the find bar and refocuses the page, keeping the current match
  // selected, as Escape does in Chrome.
  const stopFinding = () => {
    withView((loaded) => {
      loaded.stopFinding();
      focusOwn(loaded);
    });
    setFinding(false);
  };

  const stopPicking = useCallback(() => {
    setPicking(false);
    setHideAt(undefined);
  }, []);

  /** The page as it draws, for the pick mode to number. */
  const pictureOfPage = async (): Promise<string> => {
    const picture = await domicile.capture.preview(
      PreviewedWindow.Browser(window),
    );
    return picture.match({
      Err: (error) => {
        throw new Error("browser window: the page can't be pictured", {
          cause: error,
        });
      },
      Ok: (png) => png,
    });
  };

  /** What the menu for `context` offers, and what each choice does. */
  const pageMenuOf = (context: PageContext) => ({
    extensionItems: context.extensionItems,
    items: pageMenuFor(context, {
      canGoBack,
      canGoForward,
      canHide: privacy !== undefined && privacy.mode !== "off",
      zoom,
    }),
    onChoose: (item: PageMenuItem) => {
      choosePageCommand(item, context, {
        browse: run,
        hideAt: (at) => {
          setHideAt(at);
          setPicking(true);
        },
        openWindow,
      });
    },
    onChooseExtensionItem: context.runExtensionItem,
    onClose: dismissMenu,
  });

  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: a window is not a control; focus raises the window, and keydown runs browser chords pressed in its chrome
    <section
      aria-label="Browser"
      className={cx(
        windowStyles,
        browserStyles,
        // The title bar draws the top edge. Fullscreen has no edge or corners.
        !fullscreen && edgeStyles,
        !fullscreen && bottomCornerStyles,
        noTopEdgeStyles,
        movingStyles({ contents: true, motion }),
        // An Electron app's window that ignores the mouse lets it through to
        // what is under it (`setIgnoreMouseEvents`).
        (clickThrough || leaving || looks.ignoresPointer) && clickThroughStyles,
        urgentStyles,
        // The page's box takes its new size at once; `useSettling` eases it.
        // Colors still ease; see `settlingStyles`.
        settlingStyles({ lowered }),
        dragging && heldStyles,
      )}
      // Exposes the motion on the element for tests and debugging.
      data-motion={motion}
      data-urgent={urgent ? "" : undefined}
      hidden={rect === undefined}
      // A leaving window is unreachable by keyboard.
      inert={leaving}
      // Ignores animations bubbling up from descendants, such as the page
      // notices, and the end of a motion this one replaced.
      onAnimationEnd={(event) => {
        if (endsOwnAnimation(event)) {
          onMotionEnded();
        }
      }}
      // Focus rather than press, so keyboard focus counts too. Page clicks
      // arrive through `WEBVIEW_GUEST_FOCUS_EVENT`; see `onReach`.
      onFocus={reach}
      // Browser chords pressed in the address bar. `preventDefault` keeps the
      // input from also handling them. In what the page must have answered,
      // such as its file picker, they do nothing: the page behind stays put.
      onKeyDown={(event) => {
        const command = browserCommandFor(event);
        if (command !== undefined) {
          event.preventDefault();
          if (
            runsOnPress(event, command) &&
            (blocking === null || !(holdsFocus(page) || holdsFocus(reaching)))
          ) {
            run(command);
          }
        }
      }}
      ref={element}
      // Inline because the box is a runtime value Panda cannot extract.
      style={
        rect === undefined || frame === undefined
          ? undefined
          : {
              ...placedAt(rect, depth),
              ...clippedAlong(sliding, rect),
              ...contentsScaledAbout(motion, frame, tab, rect),
              ...shuffledBy(restack),
            }
      }
    >
      {/*
        Kept at its own size while the window eases into a new box, which
        clips it, so the page is cropped rather than stretched.
      */}
      <div
        className={contentsStyles}
        // Inline because the size is a runtime value Panda cannot extract.
        style={rect === undefined ? undefined : keptAt(settlingFrom, rect)}
        {...{ [UPRIGHT]: "" }}
      >
        {hasAddressBar && (
          <PageAddressBar
            address={address}
            canGoBack={canGoBack}
            canGoForward={canGoForward}
            cramped={lacksRoom(frame, QUESTION_ROOM)}
            domicile={domicile}
            downloadsBlocked={downloadsBlocked}
            focusOwn={focusOwn}
            forgetRefusal={forgetRefusal}
            holdZoom={zoomShown}
            // Only while it matters, since it changes with each workspace
            // switch. A panel the user opened closes with its `PopupScene`.
            inSight={inSight || permissionRequest === undefined}
            isPrivate={isPrivate}
            loading={loading}
            loadProgress={loadProgress}
            permissionRequest={permissionRequest}
            permissionRequestRef={setPermissionBox}
            privacy={privacy}
            ref={setAddressBox}
            security={shown.security}
            sitePermissions={sitePermissions}
            view={view}
            visited={shown.visited}
            window={window}
            zoom={zoom}
            zoomBy={zoomBy}
          />
        )}
        {shownMenuBar !== undefined && (
          <AppMenuBar
            entries={shownMenuBar.entries}
            onChoose={chooseMenuEntry}
            onOpen={openedMenu}
            open={openMenu}
          />
        )}
        {/* An Electron app's window draws no address, as Electron's has none. */}
        {barHiddenAt !== undefined &&
          !isAppsOwnPage &&
          !pageFullscreen &&
          shown.url !== "" &&
          leftOrigin(barHiddenAt, address) && (
            <AppAddress
              address={address}
              isPrivate={isPrivate}
              security={shown.security}
            />
          )}
        {/*
        Wraps the page so the find bar and file picker cover the page but not
        the address bar.
      */}
        <div
          className={pageStyles}
          // What is drawn over the page can name its site, which an agent must
          // not see of a private window.
          data-domicile-private={isPrivate ? "" : undefined}
          ref={setPage}
          // Inline because an Electron app's shape (`setShape`) is a runtime
          // value Panda cannot extract. The page draws and takes input only
          // within it.
          style={
            looks.clipPath === undefined
              ? undefined
              : { clipPath: looks.clipPath }
          }
        >
          <webview
            className={viewStyles}
            ref={setView}
            // Also while the window settles, so the engine neither holds the
            // shell for the page nor stretches its old frame, and while it
            // slides in, so the slide does not wait for the page to draw
            // again.
            resizing={
              resizing || settlingFrom !== undefined || isSlidingIn(motion)
                ? ""
                : undefined
            }
            unseen={unseen ? "" : undefined}
            // React sets attributes before insertion, when the engine reads it.
            // See `window`.
            window={window}
          />
          {/* Under the app's views, as the page it stands in for is. */}
          {problem !== undefined && (
            <PageProblem
              canGoBack={canGoBack}
              // A new page per problem, so Details starts closed.
              key={problem.kind === "gone" ? problem.reason : problem.url}
              onGoBack={drive((loaded) => {
                loaded.goBack();
              })}
              onProceed={drive((loaded) => {
                loaded.proceedPastWarning();
              })}
              onReload={drive((loaded) => {
                loaded.reload();
              })}
              problem={problem}
              ref={setProblemBox}
            />
          )}
          <PageViews
            domicile={domicile}
            fullscreen={fullscreen}
            onPageFullscreen={(isPageFullscreen) => {
              setViewFullscreen(isPageFullscreen);
              onPageFullscreen(isPageFullscreen);
            }}
            onReach={onReach}
            unclickable={unclickable}
            window={window}
          />
          {pagePicker !== undefined && (
            <PickerAsk
              // A new picker per request, so each starts at the page's value.
              key={[
                pagePicker.kind,
                pagePicker.value,
                pagePicker.anchor.x,
                pagePicker.anchor.y,
              ].join("\n")}
              ref={setPagePickerBox}
              request={pagePicker}
            />
          )}
          <LinkTarget view={view} />
          <PageTooltip view={view} />
          <PageElementPicker
            address={address}
            hideAt={hideAt}
            isPrivate={isPrivate}
            listedAs={() =>
              domicile.browser.windows?.find(({ id }) => id === window)
                ?.toplevelId
            }
            onStop={stopPicking}
            picking={picking}
            picture={pictureOfPage}
            ref={setPickNote}
            site={
              privacy === undefined || privacy.mode === "off"
                ? undefined
                : privacy.site
            }
            view={view}
          />
          <PageBubble
            closesAfter={ZOOM_POPUP_MS}
            cue={popupCue}
            label="Zoom"
            onClose={closePopup}
            open={zoomShown}
          >
            <ZoomPanel
              onZoomIn={() => {
                zoomBy(zoomedIn);
              }}
              onZoomOut={() => {
                zoomBy(zoomedOut);
              }}
              onZoomReset={() => {
                zoomBy(unzoomed);
              }}
              zoom={zoom}
            />
          </PageBubble>
          {finding && (
            <FindBar
              onClose={stopFinding}
              onFind={(text, backward) => {
                withView((loaded) => {
                  loaded.find(text, backward);
                });
              }}
              ref={setFindBox}
              view={view}
            />
          )}
          {menu !== undefined && menuOpener === MenuOpener.User && (
            <PageMenu {...pageMenuOf(menu.context)} at={menu.at} />
          )}
          {/*
            Not while nobody sees the page. The agent's press on an item would
            land on what the user sees over it.
          */}
          {menu !== undefined && menuOpener !== MenuOpener.User && !unseen && (
            <AgentPageMenu
              {...pageMenuOf(menu.context)}
              at={{ x: menu.context.x, y: menu.context.y }}
            />
          )}
          {appPopup !== undefined &&
            view !== null &&
            popupOpener === MenuOpener.User && (
              <AppPopupMenu
                at={pagePoint(view, appPopup.popup.at)}
                entries={appPopup.popup.entries}
                key={appPopup.key}
                onAnswer={appPopup.answer}
              />
            )}
          {appPopup !== undefined &&
            popupOpener !== MenuOpener.User &&
            !unseen && (
              <AgentAppPopupMenu
                at={appPopup.popup.at}
                entries={appPopup.popup.entries}
                key={appPopup.key}
                onAnswer={appPopup.answer}
              />
            )}
          {askedOverPage !== undefined && (
            <PermissionAskOverPage
              domicile={domicile}
              ref={setPermissionBox}
              request={askedOverPage}
            />
          )}
          <PageModalReachContext
            value={
              visible && lacksRoom(frame, DIALOG_ROOM) ? pastWindow : undefined
            }
          >
            {/*
              Each serial is numbered per kind of request, so its key names the
              kind: siblings with one key would be drawn again on every render.
            */}
            {dialogRequest !== undefined && (
              <PageDialog
                key={`dialog ${dialogRequest.serial.toString()}`}
                ref={setDialogBox}
                request={dialogRequest}
              />
            )}
            {dialogRequest === undefined && signIn !== undefined && (
              <SignInAsk
                // A new form per server, so none gets what was typed for
                // another.
                key={[signIn.url, signIn.realm].join("\n")}
                ref={setSignInBox}
                request={signIn}
              />
            )}
            {dialogRequest === undefined &&
              signIn === undefined &&
              prompt !== undefined && (
                <PromptAsk
                  // A new answer per prompt, so each starts unanswered.
                  key={`prompt ${prompt.serial.toString()}`}
                  ref={setPromptBox}
                  request={prompt}
                />
              )}
            {dialogRequest === undefined &&
              signIn === undefined &&
              prompt === undefined &&
              deviceRequest !== undefined && (
                <DeviceAsk
                  // A new list per request, so each starts with none picked.
                  key={`device ${deviceRequest.serial.toString()}`}
                  ref={setDeviceBox}
                  request={deviceRequest}
                />
              )}
            {dialogRequest === undefined &&
              signIn === undefined &&
              prompt === undefined &&
              deviceRequest === undefined &&
              identity !== undefined && (
                <IdentityAsk
                  // A new card per step, so each starts unanswered.
                  key={identity.step}
                  onOpenLink={openWindow}
                  ref={setIdentityBox}
                  request={identity}
                />
              )}
            {dialogRequest === undefined &&
              signIn === undefined &&
              prompt === undefined &&
              deviceRequest === undefined &&
              externalApp !== undefined &&
              linkOpener !== undefined && (
                <ExternalAppAsk
                  app={linkOpener}
                  key={`app ${externalApp.serial.toString()}`}
                  ref={setAppAskBox}
                  request={externalApp}
                />
              )}
            {appBox !== undefined && (
              <AppMessageBox
                box={appBox.box}
                // A new box per box the app asks, so each starts with its
                // own checkbox.
                key={appBox.box.id}
                onAnswer={appBox.answer}
                ref={setAppBoxButton}
              />
            )}
          </PageModalReachContext>
          {asking !== undefined && (
            <FilePicker
              // A new picker per request, so each starts empty.
              key={`files ${asking.serial.toString()}`}
              ref={setPickerBox}
              request={asking}
            />
          )}
        </div>
      </div>
    </section>
  );
};

/**
 * The page's permission request, in a window with no address bar to ask it.
 * Escape dismisses it, as it does in the address bar's panel.
 */
const PermissionAskOverPage = ({
  domicile,
  ref,
  request,
}: {
  domicile: Domicile;
  /** Gets the question, to focus as its window gets the keyboard. */
  ref: RefCallback<HTMLElement>;
  request: PermissionRequest;
}) => {
  const extension = useExtensionName(domicile, request.origin);
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Escape closes the question wherever focus is in it, as PageModal's does
    // biome-ignore lint/a11y/noStaticElementInteractions: as above
    <div
      className={askStyles}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          request.dismiss();
        }
      }}
      ref={ref}
      tabIndex={-1}
    >
      <PermissionAsk
        asker={extension ?? siteOf(request.origin)}
        request={request}
      />
    </div>
  );
};

/**
 * The smallest window, in CSS pixels, whose frame holds the address bar's
 * panel down to a question's answers.
 */
const QUESTION_ROOM = { height: 260, width: 300 };

/**
 * The smallest window, in CSS pixels, whose page holds a dialog of a few lines
 * and its buttons.
 */
const DIALOG_ROOM = { height: 360, width: 340 };

/** Whether a window's `frame` is smaller than `room` either way. */
const lacksRoom = (
  frame: Rect | undefined,
  room: { height: number; width: number },
): boolean =>
  frame !== undefined &&
  (frame.height < room.height || frame.width < room.width);

type PageAddressBarProps = Pick<
  ComponentProps<typeof AddressBar>,
  | "address"
  | "canGoBack"
  | "canGoForward"
  | "cramped"
  | "downloadsBlocked"
  | "holdZoom"
  | "inSight"
  | "isPrivate"
  | "loading"
  | "loadProgress"
  | "permissionRequest"
  | "permissionRequestRef"
  | "privacy"
  | "ref"
  | "security"
  | "sitePermissions"
  | "visited"
  | "zoom"
> & {
  domicile: Domicile;
  /** Focuses an element in the window; see `BrowserWindow`. */
  focusOwn: (target: HTMLElement) => void;
  /** Lets the page download again; see `useRefusedDownloads`. */
  forgetRefusal: () => void;
  view: HTMLWebViewElement | null;
  /** The engine's browser window id. */
  window: string;
  /** Zooms the page to what `next` makes of its zoom. */
  zoomBy: (next: (zoom: number) => number) => void;
};

/**
 * A browser window's address bar, driving its page.
 *
 * Memoized, and takes only what stays the same while the page does: it is most
 * of a window's elements, and every window on the desk renders at each
 * workspace switch, as its motion changes.
 */
const PageAddressBar = memo(
  ({
    address,
    domicile,
    focusOwn,
    forgetRefusal,
    view,
    window,
    zoomBy,
    ...page
  }: PageAddressBarProps) => {
    const profile = useBrowserProfile(domicile, window);
    const pinned = usePinnedSite(domicile, address);
    const extensions = useProfileExtensions(domicile, profile?.profile);
    const permissionAsker = useExtensionName(
      domicile,
      page.permissionRequest?.origin,
    );
    // The camera and microphone a page that names none gets, picked in the
    // site permissions panel.
    const mediaDevices = useMemo(
      () => (view === null ? undefined : mediaDeviceChoiceFor(view)),
      [view],
    );
    const withView = driverOf(view);
    const drive = (command: (view: HTMLWebViewElement) => void) => () => {
      withView(command);
    };

    const navigate = (url: string) => {
      forgetRefusal();
      withView((loaded) => {
        // The attribute works without engine support; on a browser without
        // `<webview>` the property would not update the DOM.
        loaded.setAttribute("src", url);
        // As Chrome's address bar does, so the next key is the page's.
        focusOwn(loaded);
      });
    };

    return (
      <AddressBar
        {...page}
        address={address}
        copiedText={() => copiedText(domicile)}
        // Cheap, so read each render rather than memoized with the view.
        history={view === null ? undefined : pageHistoryFor(view)}
        mediaDevices={mediaDevices}
        onBack={drive((loaded) => {
          loaded.goBack();
        })}
        onBackInNewWindow={drive((loaded) => {
          loaded.goBackInNewWindow();
        })}
        onForward={drive((loaded) => {
          loaded.goForward();
        })}
        onForwardInNewWindow={drive((loaded) => {
          loaded.goForwardInNewWindow();
        })}
        onLeave={drive((loaded) => {
          focusOwn(loaded);
        })}
        onNavigate={navigate}
        onNavigateInNewWindow={(url) => {
          typedProfile(domicile, {
            from: address,
            isPrivate: page.isPrivate,
            profile: profile?.profile.id,
            to: url,
          })
            .then((opensIn) => {
              openBrowserWindow(domicile, url, {
                isPrivate: page.isPrivate,
                profile: opensIn,
              });
            })
            .catch((error: unknown) => {
              log.error("Couldn't open the typed address", error);
            });
        }}
        onOpenBlockedPopup={(id) => {
          withView((loaded) => {
            loaded.openBlockedPopup(id);
          });
        }}
        onOpenPrivacySettings={() => {
          domicile.processes.launch(["domicile-settings", "privacy"]);
        }}
        onReload={drive((loaded) => {
          forgetRefusal();
          loaded.reload();
        })}
        onSetAdBlocking={(mode, scope) => {
          withView((loaded) => {
            try {
              loaded.setBlockAdsAndTrackers(mode, scope);
            } catch (error: unknown) {
              log.error(
                `Couldn't set ad blocking to ${mode ?? "the default"} for this ${scope}`,
                error,
              );
            }
          });
        }}
        onSetPrivacyProtection={(protection, on, scope) => {
          withView((loaded) => {
            try {
              loaded.setPrivacyProtection(protection, on, scope);
            } catch (error: unknown) {
              log.error(
                `Couldn't set ${protection} to ${String(on)} for this ${scope}`,
                error,
              );
            }
          });
        }}
        onSetSitePermission={(permission, setting) => {
          withView((loaded) => {
            if (permission === "automatic-downloads" && setting !== "block") {
              forgetRefusal();
            }
            loaded.setSitePermission(permission, setting);
          });
        }}
        onShowAllHistory={() => {
          domicile.processes.launch(["domicile-history"]);
        }}
        onShowHidden={() => {
          withView((loaded) => {
            for (const { selector } of page.privacy?.hidden ?? []) {
              loaded.showElement(selector);
            }
          });
        }}
        onStop={drive((loaded) => {
          loaded.stop();
        })}
        onZoomIn={() => {
          zoomBy(zoomedIn);
        }}
        onZoomOut={() => {
          zoomBy(zoomedOut);
        }}
        onZoomReset={() => {
          zoomBy(unzoomed);
        }}
        permissionAsker={permissionAsker}
        profile={
          profile === undefined
            ? undefined
            : {
                ...profile,
                extensions,
                onMove: (id) => {
                  domicile.browser.reopen(window, id);
                },
                onOpenInNew: (id) => {
                  domicile.browser.open(address, { profile: id });
                },
                onPin: (id) => {
                  if (pinned !== undefined) {
                    domicile.browser
                      .pin(pinned.site, id)
                      .catch((error: unknown) => {
                        log.error(
                          `Couldn't pin ${pinned.site} to profile ${id}`,
                          error,
                        );
                      });
                  }
                },
                onSwitchExtension: (id, on) => {
                  domicile.browser
                    .setExtensionEnabled(profile.profile.id, id, on)
                    .catch((error: unknown) => {
                      log.error(
                        `Couldn't switch ${id} ${on ? "on" : "off"} in profile ${profile.profile.id}`,
                        error,
                      );
                    });
                },
                pinned,
              }
        }
      />
    );
  },
);

/** The zoom a page is reset to. */
const unzoomed = (): number => 1;

/**
 * Runs commands on `view`. It is attached before any control can be pressed,
 * so a missing view is a bug.
 */
const driverOf =
  (view: HTMLWebViewElement | null) =>
  (command: (view: HTMLWebViewElement) => void): void => {
    if (view === null) {
      throw new Error("browser window: no view to drive");
    } else {
      command(view);
    }
  };

/** Whether a focus event's target is a page: the window's or a view's. */
const isWebView = (target: EventTarget | null): target is HTMLWebViewElement =>
  target instanceof HTMLElement && target.localName === "webview";

/**
 * Whether focus is anywhere in `frame`, such as this window, page or chrome.
 *
 * The engine fork makes a `<webview>` with a focused guest the document's
 * `activeElement`, so page focus counts. `frame` is `null` before the ref
 * attaches.
 */
const holdsFocus = (frame: HTMLElement | null): boolean =>
  frame?.contains(document.activeElement) === true;

/** Whether focus is on a menu, its bar, or nothing, as a closing menu leaves it. */
const isFocusOnMenus = (): boolean => {
  const held = document.activeElement;
  return (
    held === null ||
    held === document.body ||
    held.closest("[role=menubar], [role=menu]") !== null
  );
};

/**
 * Blurs the focused element if it is in this window.
 *
 * Blurring returns focus to the document, where the engine listens for keys
 * to forward to clients. Blink's `Element::blur` also moves the browser
 * process's focused frame off the guest.
 */
const releaseFocus = (frame: HTMLElement | null): void => {
  const held = document.activeElement;
  if (holdsFocus(frame) && held instanceof HTMLElement) {
    held.blur();
  }
};

const browserStyles = flex({
  // Unlike a client surface, a page needs a background, and `windowStyles`
  // sets none.
  backgroundColor: "background",
  direction: "column",
  // Clips the page to the frame's rounded bottom corners.
  overflow: "hidden",
});

/**
 * Fills the window. Kept upright about its top left corner while the window
 * eases, as the engine keeps a frame the page has not redrawn yet
 * (`resizing`).
 */
const contentsStyles = flex({
  blockSize: "full",
  direction: "column",
  flexShrink: 0,
  inlineSize: "full",
  transformOrigin: "0 0",
});

// Fills the height below the address bar and positions the overlays.
// How long the zoom popup stays up: briefly, as in Chrome, since the page
// shows the zoom.
const ZOOM_POPUP_MS = 2000;

const pageStyles = flex({
  direction: "column",
  flex: 1,
  minBlockSize: 0,
  minInlineSize: 0,
  position: "relative",
});

// At the top of the page, where Chrome's prompts hang from its address bar,
// and lifted off it.
const askStyles = css({
  borderRadius: "lg",
  boxShadow: "lifted",
  inlineSize: 88,
  insetBlockStart: 2,
  insetInlineStart: "50%",
  maxInlineSize: "calc(100% - {spacing.4})",
  outlineStyle: "none",
  position: "absolute",
  transform: "translateX(-50%)",
});

// A `<webview>` is a replaced element with a 300x150 intrinsic size, so it
// must be stretched. `min-block-size: 0` lets it shrink below that size so
// the page does not overflow the window. `display` is unset because flex items
// are blockified anyway.
const viewStyles = css({
  borderStyle: "none",
  flex: 1,
  minBlockSize: 0,
  minInlineSize: 0,
});

// A window that wants the user's attention, as sway draws an urgent window's
// border. An attribute selector, so it outranks the edge's own color.
const urgentStyles = css({ "&[data-urgent]": { borderColor: "warning" } });

// The browser commands whose keys do nothing on an app's own page.
const NOT_ON_APPS_PAGES: ReadonlySet<BrowserCommand> = new Set([
  BrowserCommand.Back,
  BrowserCommand.Forward,
  BrowserCommand.Reload,
]);

// The title bar draws the top edge.
const noTopEdgeStyles = css({ borderBlockStartWidth: 0 });

/**
 * The address bar's URL: the one the browser reports, or `about:blank` when it
 * reports none. A page can write to a window it opened until that window's own
 * page arrives, so where the window is going does not name what it shows.
 */
const addressOf = (reported: string): string =>
  reported === "" ? BLANK_PAGE : reported;

/** Opens a window at `url`: in `profile`, or else in the one its site has. */
const openBrowserWindow = (
  domicile: Pick<Domicile, "browser">,
  url: string,
  { isPrivate, profile }: { isPrivate: boolean; profile: string | undefined },
): void => {
  if (profile !== undefined) {
    domicile.browser.open(url, { profile });
  } else if (isPrivate) {
    domicile.browser.openPrivate(url);
  } else {
    domicile.browser.open(url);
  }
};

/**
 * The profile Enter would load a typed address in: the page's, unless the
 * address is a site of another. See
 * `docs/architecture/BROWSER-PROFILES.md`.
 */
const typedProfile = async (
  domicile: Pick<Domicile, "browser">,
  {
    from,
    isPrivate,
    profile,
    to,
  }: {
    from: string;
    isPrivate: boolean;
    profile: string | undefined;
    to: string;
  },
): Promise<string | undefined> => {
  if (isPrivate) {
    return profile;
  } else {
    const [here, there] = await Promise.all([
      domicile.browser.profileFor(from),
      domicile.browser.profileFor(to),
    ]);
    return here === there ? profile : there;
  }
};

/** A point in `view`'s page, in the viewport's CSS pixels. */
const pagePoint = (view: HTMLElement, at: { x: number; y: number }) => {
  const box = view.getBoundingClientRect();
  return { x: box.left + at.x, y: box.top + at.y };
};
