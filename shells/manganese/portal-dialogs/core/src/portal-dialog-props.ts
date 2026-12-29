// The props every portal dialog takes, one shape per kind, so a shell can draw
// some kinds itself and leave the rest to manganese. See docs/PORTALS.md.

import type { CastClaim } from "@domicile-desktop/sdk/cast";
import type { Apps } from "@domicile-desktop/sdk/desktop/apps";
import type { BrowserWindow } from "@domicile-desktop/sdk/desktop/browser";
import type { Capture } from "@domicile-desktop/sdk/desktop/capture";
import type { Dbus } from "@domicile-desktop/sdk/desktop/dbus";
import type { Files } from "@domicile-desktop/sdk/desktop/files";
import type { Processes } from "@domicile-desktop/sdk/desktop/processes";
import type {
  PortalAnswer,
  PortalKind,
  PortalRequest,
} from "@domicile-desktop/sdk/portal";
import type { Folders } from "@domicile-desktop/sdk-component-library/folders";
import type { App } from "@domicile-desktop/sdk-component-library/useAppNames";
import type { ComponentType } from "react";
import type { Presence } from "./presence";
import type { ShownWindow } from "./shown-windows";

/** What the dialogs read and draw through. */
export type DialogDesktop = {
  readonly apps: Pick<
    Apps,
    "defaults" | "icons" | "installed" | "names" | "openers" | "terminal"
  >;
  readonly capture: Pick<Capture, "preview">;
  readonly dbus: Pick<Dbus, "call">;
  readonly files: Omit<Files, "search">;
  readonly processes: Pick<Processes, "run" | "spawn">;
};

/** A microphone the shell's own screen recording can record. */
export type Microphone = {
  /** Its PipeWire node name. */
  node: string;
  description: string;
  /** Whether it is the default microphone. */
  default: boolean;
};

/** The kinds a dialog answers. Inhibitors are not questions. */
export type AskedKind = Exclude<
  PortalKind,
  PortalKind.Inhibit | PortalKind.Unknown
>;

/** The request of each kind a dialog answers. */
export type AskedRequests = {
  [K in AskedKind]: Extract<PortalRequest, { kind: K }>;
};

/** A request a dialog answers. */
export type AskedRequest = AskedRequests[AskedKind];

/** What a dialog for a request of kind `K` is handed. */
export type PortalDialogProps<K extends AskedKind> = {
  request: AskedRequests[K];
  /** Answer `request`. */
  answer: (answer: PortalAnswer) => void;
  /** Names and icons of applications, by desktop file id. */
  apps: (appId: string) => App;
  /** The asking application's name. */
  asker: string;
  /** The browser windows the shell shows as open. */
  browserWindows: readonly BrowserWindow[];
  /** What a cast to a TV that asked for `request` makes of it. */
  claim: CastClaim | undefined;
  domicile: DialogDesktop;
  folders: Folders;
  /**
   * The microphones the shell's own screen recording offers. Empty, it
   * offers none.
   */
  microphones: readonly Microphone[];
  /** A browser window's page icon, by the engine's id. */
  pageIcon: (id: string) => string | undefined;
  presence: Presence;
  /** The display to show the dialog on; `undefined` is the whole page. */
  screen: string | undefined;
  /** The shell's own chords, which a global shortcuts review flags. */
  shellChords: readonly string[];
  /** The windows the shell draws on screen, with their whole frames. */
  shownWindows: () => readonly ShownWindow[];
};

/** A dialog for each kind; a kind left out is someone else's to draw. */
export type PortalDialogComponents = {
  readonly [K in AskedKind]?: ComponentType<PortalDialogProps<K>>;
};
