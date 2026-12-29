import type {
  AskedKind,
  AskedRequest,
  DialogDesktop,
  Microphone,
  PortalDialogComponents,
  PortalDialogProps,
} from "@domicile-desktop/manganese-portal-dialog/portal-dialog-props";
import type { ShownWindow } from "@domicile-desktop/manganese-portal-dialog/shown-windows";
import { drawnWindows } from "@domicile-desktop/manganese-portal-dialog/shown-windows";
import { AccessPortalDialog } from "@domicile-desktop/manganese-portal-dialog-access";
import { AccountPortalDialog } from "@domicile-desktop/manganese-portal-dialog-account";
import { AgentPortalDialog } from "@domicile-desktop/manganese-portal-dialog-agent";
import { AppChooserPortalDialog } from "@domicile-desktop/manganese-portal-dialog-app-chooser";
import { DynamicLauncherPortalDialog } from "@domicile-desktop/manganese-portal-dialog-dynamic-launcher";
import { FileChooserPortalDialog } from "@domicile-desktop/manganese-portal-dialog-file-chooser";
import { GlobalShortcutsPortalDialog } from "@domicile-desktop/manganese-portal-dialog-global-shortcuts";
import { InputCapturePortalDialog } from "@domicile-desktop/manganese-portal-dialog-input-capture";
import { PrintPortalDialog } from "@domicile-desktop/manganese-portal-dialog-print";
import { RemoteDesktopPortalDialog } from "@domicile-desktop/manganese-portal-dialog-remote-desktop";
import { ScreenCastPortalDialog } from "@domicile-desktop/manganese-portal-dialog-screen-cast";
import type { Recording } from "@domicile-desktop/manganese-portal-dialog-screen-cast/RecordingToolbar";
import { RecordingToolbar } from "@domicile-desktop/manganese-portal-dialog-screen-cast/RecordingToolbar";
import { ScreenshotPortalDialog } from "@domicile-desktop/manganese-portal-dialog-screenshot";
import { PickColorPortalDialog } from "@domicile-desktop/manganese-portal-dialog-screenshot/PickColorDialog";
import { UsbPortalDialog } from "@domicile-desktop/manganese-portal-dialog-usb";
import { WallpaperPortalDialog } from "@domicile-desktop/manganese-portal-dialog-wallpaper";
import { CastClaimKind } from "@domicile-desktop/sdk/cast";
import type { Browser } from "@domicile-desktop/sdk/desktop/browser";
import type { Portals } from "@domicile-desktop/sdk/desktop/portals";
import type { GlobalShortcutsDesktop } from "@domicile-desktop/sdk/global-shortcuts";
import { fireGlobalShortcuts } from "@domicile-desktop/sdk/global-shortcuts";
import type { Capturing, PortalRequest } from "@domicile-desktop/sdk/portal";
import {
  CapturingKind,
  CastSourceKind,
  PortalAnswer,
  PortalKind,
} from "@domicile-desktop/sdk/portal";
import { desktopFolders } from "@domicile-desktop/sdk-component-library/folders";
import type { Visit } from "@domicile-desktop/sdk-component-library/ModalDialog";
import {
  DialogOrigin,
  PinnedDialog,
} from "@domicile-desktop/sdk-component-library/ModalDialog";
import type { NamingDesktop } from "@domicile-desktop/sdk-component-library/useAppNames";
import { useAppNames } from "@domicile-desktop/sdk-component-library/useAppNames";
import { useLeavingRows } from "@domicile-desktop/sdk-component-library/useLeavingRows";
import { usePortalRequests } from "@domicile-desktop/sdk-react/portals";
import { useWatch } from "@domicile-desktop/sdk-react/use-watch";
import type { ComponentType } from "react";
import { memo, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { askingWindow } from "./asking-window";
import { CapturingIndicator } from "./CapturingIndicator";
import { pageIcon } from "./page-icon";
import { useCastClaims } from "./useCastClaims";
import "./stylesheet";

/** What {@link PortalDialogs} needs of the desktop. */
export type PortalDialogsDesktop = DialogDesktop &
  GlobalShortcutsDesktop &
  NamingDesktop & {
    readonly browser: Pick<Browser, "windows">;
    readonly portals: Pick<
      Portals,
      | "answer"
      | "capturing"
      | "changeAgent"
      | "discardRecording"
      | "on"
      | "pauseRecording"
      | "requests"
      | "resumeRecording"
      | "stopCapturing"
    >;
  };

/** No chords or windows; one array, so the default is stable across renders. */
const NONE: readonly string[] = [];

/** No microphones, as {@link NONE}. */
const NO_MICROPHONES: readonly Microphone[] = [];

/** No dialogs of the shell's own. */
const NO_DIALOGS: PortalDialogComponents = {};

/** Manganese's dialog for each kind. */
const MANGANESE: {
  readonly [K in AskedKind]: ComponentType<PortalDialogProps<K>>;
} = {
  [PortalKind.Access]: AccessPortalDialog,
  [PortalKind.Account]: AccountPortalDialog,
  [PortalKind.Agent]: AgentPortalDialog,
  [PortalKind.AppChooser]: AppChooserPortalDialog,
  [PortalKind.DynamicLauncher]: DynamicLauncherPortalDialog,
  [PortalKind.FileChooser]: FileChooserPortalDialog,
  [PortalKind.GlobalShortcuts]: GlobalShortcutsPortalDialog,
  [PortalKind.InputCapture]: InputCapturePortalDialog,
  [PortalKind.PickColor]: PickColorPortalDialog,
  [PortalKind.Print]: PrintPortalDialog,
  [PortalKind.RemoteDesktop]: RemoteDesktopPortalDialog,
  [PortalKind.ScreenCast]: ScreenCastPortalDialog,
  [PortalKind.Screenshot]: ScreenshotPortalDialog,
  [PortalKind.Usb]: UsbPortalDialog,
  [PortalKind.Wallpaper]: WallpaperPortalDialog,
};

type Props = {
  /** The desktop `Shell` is handed. */
  domicile: PortalDialogsDesktop;
  /** The shell's own dialog for each kind it draws itself. */
  dialogs?: PortalDialogComponents | undefined;
  /**
   * The display to open a dialog on when it has no parent window, such as
   * the one with keyboard focus. A dialog stays where it opened. Needs a
   * `DisplayProvider`; without it, a dialog is centered on the whole page.
   */
  screen?: string | undefined;
  /**
   * Leave screen casts out of the capturing indicator, for a shell that shows
   * them itself.
   */
  omitScreenCasts?: boolean | undefined;
  /**
   * Leave agents out of the capturing indicator, for a shell that shows them
   * itself.
   */
  omitAgents?: boolean | undefined;
  /**
   * The browser windows the shell shows as closed, by the engine's id, such
   * as an inbox's kept running for its notifications. Pickers leave them out.
   */
  closedBrowsers?: readonly string[] | undefined;
  /**
   * The windows the shell draws on screen, with their whole frames. Without
   * it, the screenshot dialog reads the page's `<app>` and `<webview window>`
   * boxes. See {@link drawnWindows}.
   */
  shownWindows?: (() => readonly ShownWindow[]) | undefined;
  /**
   * The display showing the `<app>` with this id, for a dialog modal over
   * it. `undefined` uses `screen`.
   */
  screenOf?: ((appId: string) => string | undefined) | undefined;
  /** The shell's own chords, which a global shortcuts review flags. */
  shellChords?: readonly string[] | undefined;
  /**
   * The microphones the shell's own screen recording offers. Without them,
   * it records none.
   */
  microphones?: readonly Microphone[] | undefined;
  /**
   * Takes the keyboard off the windows for a dialog on `screen`, until the
   * returned function is called: once it is answered, or while the user is on
   * another display (see `visit`). Without it, the window that had the
   * keyboard keeps it, and the engine sends it every key a dialog does not
   * take.
   */
  holdKeyboard?: ((screen: string | undefined) => () => void) | undefined;
  /**
   * The last display the user went to on purpose, by a press or a key; a new
   * object each time. A dialog on another one lets go of the keyboard until
   * the user comes back.
   */
  visit?: Visit | undefined;
};

/**
 * Every dialog applications ask for through `xdg-desktop-portal`, one at a
 * time, oldest first, with a screenshot, color pick or screen cast stacked
 * over it so the user can capture it, and an indicator for each session that
 * controls or captures input. The shell's own screen recording gets a toolbar
 * instead, left out of the recording. Requests of a kind it has no dialog for
 * are refused. One asked while the desktop is locked waits for the unlock.
 * Inhibitors are not questions, so it leaves them be. It also fires the
 * chords applications hold through the GlobalShortcuts portal. See
 * docs/PORTALS.md.
 */
export const PortalDialogs = memo(
  ({
    closedBrowsers = NONE,
    dialogs = NO_DIALOGS,
    domicile,
    holdKeyboard,
    microphones = NO_MICROPHONES,
    omitScreenCasts = false,
    omitAgents = false,
    screen,
    screenOf,
    shellChords = NONE,
    shownWindows = drawnOnPage,
    visit,
  }: Props) => {
    const requests = usePortalRequests(domicile);
    const folders = useMemo(() => desktopFolders(domicile.files), [domicile]);
    const [sessions, setSessions] = useState<readonly Capturing[]>([]);
    const apps = useAppNames(domicile, [
      ...requests.flatMap(appIds),
      ...sessions.map((session) => session.appId),
      // App windows the pickers offer are named and drawn as their apps.
      ...(domicile.browser.windows ?? []).map((window) => window.appId),
    ]);

    const { portals } = domicile;
    const claims = useCastClaims(domicile, requests);

    useEffect(() => {
      const heard = () => {
        setSessions(portals.capturing ?? []);
      };
      heard();
      return portals.on("change", heard);
    }, [portals]);
    useEffect(() => fireGlobalShortcuts(domicile), [domicile]);

    useEffect(() => {
      for (const request of requests) {
        if (request.kind === PortalKind.Unknown) {
          request.answer(PortalAnswer.Refused());
        }
      }
    }, [requests]);

    const asked = useMemo(
      () =>
        stacked(
          requests.filter(
            (request) =>
              claims.get(request.id)?.kind !== CastClaimKind.Answered,
          ),
        ),
      [claims, requests],
    );
    const drawn = useHeldByLock(domicile, asked);
    // A dialog stays, closed, until it has animated out. One a cast to a TV
    // answered never showed, so it goes at once, before paint.
    const { onLeft, rows } = useLeavingRows(drawn, idOf, true);
    useLayoutEffect(() => {
      for (const { item, leaving } of rows) {
        if (
          leaving !== undefined &&
          claims.get(item.id)?.kind === CastClaimKind.Answered
        ) {
          onLeft(item.id);
        }
      }
    }, [claims, onLeft, rows]);
    const recordings = sessions.filter(isRecording);
    return (
      <>
        <CapturingIndicator
          apps={apps}
          change={(id) => {
            portals.changeAgent(id);
          }}
          screen={screen}
          sessions={sessions.filter(
            (session) =>
              !isRecording(session) &&
              !(omitScreenCasts && session.kind === CapturingKind.ScreenCast) &&
              !(omitAgents && session.kind === CapturingKind.Agent),
          )}
          stop={(id) => {
            portals.stopCapturing(id);
          }}
        />
        {recordings.map((recording) => (
          <RecordingToolbar
            discard={() => {
              portals.discardRecording(recording.id);
            }}
            key={recording.id}
            pause={() => {
              portals.pauseRecording(recording.id);
            }}
            recording={recording}
            resume={() => {
              portals.resumeRecording(recording.id);
            }}
            screen={screen}
            stop={() => {
              portals.stopCapturing(recording.id);
            }}
          />
        ))}
        {rows.map(({ item: shown, leaving }) => (
          <DialogOrigin
            key={shown.id}
            value={askingWindow(document, shown.parentAppId)}
          >
            <PinnedDialog
              focused={screen}
              hold={holdKeyboard}
              open={leaving === undefined}
              opensOn={screenFor(shown, screen, screenOf)}
              visit={visit}
              wide={shown.kind === PortalKind.Screenshot}
            >
              {(pinned) => (
                <Dialog
                  chosen={dialogs}
                  kind={shown.kind}
                  props={{
                    answer: shown.answer,
                    apps,
                    asker: apps(shown.appId).name,
                    browserWindows: (domicile.browser.windows ?? []).filter(
                      ({ id }) => !closedBrowsers.includes(id),
                    ),
                    claim: claims.get(shown.id),
                    domicile,
                    folders,
                    microphones,
                    pageIcon: pageIconOnPage,
                    presence: {
                      onOpenChangeComplete: (open) => {
                        if (!open) {
                          onLeft(shown.id);
                        }
                      },
                      open: leaving === undefined,
                    },
                    request: shown,
                    screen: pinned,
                    shellChords,
                    shownWindows,
                  }}
                />
              )}
            </PinnedDialog>
          </DialogOrigin>
        ))}
      </>
    );
  },
);

const idOf = (request: PortalRequest): number => request.id;

/** The windows this page draws. */
const drawnOnPage = () => drawnWindows(document);

/** A browser window's page icon, from its view on this page. */
const pageIconOnPage = (id: string) => pageIcon(document, id);

const isRecording = (session: Capturing): session is Recording =>
  session.kind === CapturingKind.Recording;

/** The shell's dialog for a request of kind `kind`, else manganese's. */
const Dialog = <K extends AskedKind>({
  chosen,
  kind,
  props,
}: {
  chosen: PortalDialogComponents;
  kind: K;
  props: PortalDialogProps<K>;
}) => {
  const Chosen: ComponentType<PortalDialogProps<K>> =
    chosen[kind] ?? MANGANESE[kind];
  return <Chosen {...props} />;
};

/** The display for `request`: its parent window's, else `screen`. */
const screenFor = (
  request: PortalRequest,
  screen: string | undefined,
  screenOf: Props["screenOf"],
): string | undefined => {
  const parents =
    request.parentAppId === undefined
      ? undefined
      : screenOf?.(request.parentAppId);
  return parents ?? screen;
};

/**
 * The applications `request` names: who asks, the windows it offers, and who
 * holds the chords it asks for.
 */
const appIds = (request: PortalRequest): string[] => [
  request.appId,
  ...otherAppIds(request),
];

/**
 * The applications of the windows `request` offers to record or shoot, or
 * that hold chords it asks for.
 */
const otherAppIds = (request: PortalRequest): string[] => {
  switch (request.kind) {
    case PortalKind.ScreenCast:
      return request.body.sources.flatMap((source) =>
        source.kind === CastSourceKind.Window ? [source.appId] : [],
      );
    case PortalKind.Screenshot:
      return request.body.windows.map((window) => window.appId);
    case PortalKind.GlobalShortcuts:
      return request.body.taken.map((held) => held.appId);
    case PortalKind.Access:
    case PortalKind.AppChooser:
    case PortalKind.FileChooser:
    case PortalKind.RemoteDesktop:
    case PortalKind.InputCapture:
    case PortalKind.DynamicLauncher:
    case PortalKind.Usb:
    case PortalKind.Account:
    case PortalKind.Wallpaper:
    case PortalKind.Print:
    case PortalKind.PickColor:
    case PortalKind.Inhibit:
    case PortalKind.Unknown:
      return [];
    case PortalKind.Agent:
      return request.body.windows.flatMap((window) =>
        !window.browser && window.app !== undefined ? [window.app] : [],
      );
  }
};

/**
 * `asked`, less what a lock holds back: while the desktop is locked, only what
 * was up before stays. A dialog reads the desktop as it opens, which refuses
 * while locked.
 */
const useHeldByLock = <R extends PortalRequest>(
  { session }: NamingDesktop,
  asked: readonly R[],
): readonly R[] => {
  const locked = useWatch(session, "lockchange", () => session.locked) === true;
  const [up, setUp] = useState(asked);
  if (!locked && up !== asked) {
    setUp(asked);
  }
  return useMemo(
    () =>
      locked
        ? asked.filter(({ id }) => up.some((was) => was.id === id))
        : asked,
    [asked, locked, up],
  );
};

/** Those of requests `R` a dialog answers. */
type Asked<R extends PortalRequest> = Extract<R, AskedRequest>;

/**
 * The dialogs to draw, bottom first: the oldest question and, over it, the
 * oldest capture after it, so the user can capture the dialog under it.
 * Anything asked after a capture waits for it.
 */
const stacked = <R extends PortalRequest>(
  requests: readonly R[],
): Asked<R>[] => {
  const asked = requests.filter(isAsked);
  const capture = asked.find(isCapture);
  return capture === undefined || capture === asked[0]
    ? asked.slice(0, 1)
    : [...asked.slice(0, 1), capture];
};

/** Whether `request` captures the desk, so it can capture other dialogs. */
const isCapture = (request: PortalRequest): boolean => {
  switch (request.kind) {
    case PortalKind.Screenshot:
    case PortalKind.PickColor:
    case PortalKind.ScreenCast:
      return true;
    case PortalKind.Access:
    case PortalKind.AppChooser:
    case PortalKind.FileChooser:
    case PortalKind.RemoteDesktop:
    case PortalKind.InputCapture:
    case PortalKind.DynamicLauncher:
    case PortalKind.Usb:
    case PortalKind.Account:
    case PortalKind.GlobalShortcuts:
    case PortalKind.Wallpaper:
    case PortalKind.Print:
    case PortalKind.Agent:
    case PortalKind.Inhibit:
    case PortalKind.Unknown:
      return false;
  }
};

/** Whether `request` is a question this draws a dialog for. */
const isAsked = <R extends PortalRequest>(request: R): request is Asked<R> => {
  switch (request.kind) {
    case PortalKind.Access:
    case PortalKind.AppChooser:
    case PortalKind.FileChooser:
    case PortalKind.RemoteDesktop:
    case PortalKind.InputCapture:
    case PortalKind.DynamicLauncher:
    case PortalKind.Usb:
    case PortalKind.Account:
    case PortalKind.GlobalShortcuts:
    case PortalKind.Wallpaper:
    case PortalKind.ScreenCast:
    case PortalKind.Print:
    case PortalKind.Screenshot:
    case PortalKind.PickColor:
    case PortalKind.Agent:
      return true;
    case PortalKind.Inhibit:
    case PortalKind.Unknown:
      return false;
  }
};
