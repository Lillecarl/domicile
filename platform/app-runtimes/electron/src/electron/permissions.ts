// The stand-in for Electron's `session.setPermissionRequestHandler` and
// `setPermissionCheckHandler`: while a session has a request handler, the
// engine asks it about its pages' permission requests instead of the shell;
// while it has a check handler, its pages' checks read the handler's answers.
// See "Permission handlers" and "Permission checks" in
// docs/architecture/ELECTRON-APPS.md.

import type { z } from "zod";
import type { electronEventSchema } from "../engine-wire-schemas.ts";
import type { ElectronRequest } from "../engine-wire-types.ts";

/** What the host tells the engine of a session's permission requests. */
export type PermissionMessage = Extract<
  ElectronRequest,
  {
    readonly type:
      | "permission_handler"
      | "permission_answer"
      | "permission_check_handler"
      | "permission_check_answers";
  }
>;

/** A page's permission request, as the engine sends it. */
export type IncomingPermissionRequest = Omit<
  Extract<z.infer<typeof electronEventSchema>, { type: "permission_request" }>,
  "type"
>;

/** A page's permission check the app has not answered yet. */
export type IncomingPermissionCheck = Omit<
  Extract<z.infer<typeof electronEventSchema>, { type: "permission_check" }>,
  "type"
>;

/** What Electron hands a permission request handler as its details. */
export type PermissionRequestDetails = {
  requestingUrl: string;
  mediaTypes?: string[];
};

/** Electron's handler: it calls `callback` once with whether to grant. */
export type PermissionRequestHandler = (
  webContents: unknown,
  permission: string,
  callback: (granted: boolean) => void,
  details: PermissionRequestDetails,
) => void;

/** What Electron hands a permission check handler as its details. */
export type PermissionCheckDetails = {
  embeddingOrigin: string;
  isMainFrame: boolean;
  requestingUrl: string;
  securityOrigin?: string;
  mediaType?: "audio" | "video";
};

/** Electron's check handler: whether `permission` is granted. */
export type PermissionCheckHandler = (
  webContents: unknown,
  permission: string,
  requestingOrigin: string,
  details: PermissionCheckDetails,
) => boolean;

/**
 * The checks the engine asks about, by its names: Electron's, but media's
 * kinds apart.
 */
const checkNames = [
  "clipboard-read",
  "clipboard-sanitized-write",
  "geolocation",
  "idle-detection",
  "media:audio",
  "media:video",
  "midi",
  "midiSysex",
  "notifications",
  "storage-access",
  "top-level-storage-access",
  "window-management",
] as const;

/** The permission methods of Electron's `Session`. */
export type Permissions = {
  // `null` clears a handler, as in Electron.
  readonly setPermissionRequestHandler: (
    handler: PermissionRequestHandler | null,
  ) => void;
  readonly setPermissionCheckHandler: (
    handler: PermissionCheckHandler | null,
  ) => void;
};

/** Electron's permission for `name`, and media's kind for media's. */
const electronCheck = (
  name: (typeof checkNames)[number],
): [string, "audio" | "video" | undefined] => {
  if (name === "media:audio") {
    return ["media", "audio"];
  } else if (name === "media:video") {
    return ["media", "video"];
  } else {
    return [name, undefined];
  }
};

/**
 * The permission handlers of an app's sessions, named by Electron partition.
 * `send` tells the engine; `webContentsOf` finds the page of a window by its
 * number, and `partitionOf` its session.
 */
export const createPermissions = (
  send: (message: PermissionMessage) => void,
  webContentsOf: (window: number) => { readonly id: number } | undefined,
  partitionOf: (window: number) => string | undefined,
) => {
  const handlers = new Map<string, PermissionRequestHandler>();
  const checkHandlers = new Map<string, PermissionCheckHandler>();

  const forSession = (session: string): Permissions => ({
    setPermissionCheckHandler: (handler) => {
      if (handler === null) {
        checkHandlers.delete(session);
      } else {
        checkHandlers.set(session, handler);
      }
      send({
        handle: handler !== null,
        session,
        type: "permission_check_handler",
      });
    },
    setPermissionRequestHandler: (handler) => {
      if (handler === null) {
        handlers.delete(session);
      } else {
        handlers.set(session, handler);
      }
      send({ handle: handler !== null, session, type: "permission_handler" });
    },
  });

  /** Asks `incoming`'s session's handler, and answers once it says. */
  const hear = (incoming: IncomingPermissionRequest) => {
    const { ask } = incoming;
    const handler = handlers.get(incoming.session);
    let answered = false;
    const callback = (granted: boolean) => {
      if (!answered) {
        answered = true;
        // An app's JavaScript may give any value, which Electron reads as a
        // boolean.
        send({ ask, granted: Boolean(granted), type: "permission_answer" });
      }
    };
    if (handler === undefined) {
      // The app cleared its handler after the engine asked.
      callback(false);
      return;
    }
    const webContents =
      incoming.window === undefined
        ? undefined
        : webContentsOf(incoming.window);
    try {
      // Electron gives a request no page made a null webContents.
      handler(webContents ?? null, incoming.permission, callback, {
        requestingUrl: incoming.requesting_url,
        ...(incoming.media_types === undefined
          ? {}
          : { mediaTypes: incoming.media_types }),
      });
    } catch (error) {
      // As in Electron, the throw is the app's to see; nothing is granted.
      callback(false);
      throw error;
    }
  };

  /**
   * Asks `incoming`'s session's check handler about every check, and gives
   * the engine what it granted. The engine keeps the answers for the origins
   * and asks again on its next check, so a handler that changes its mind is
   * heard one check late. Electron's details name the checking frame's URL;
   * the engine keeps answers by origin, so the URL is the origin's root, and
   * `isMainFrame` means the two origins match.
   */
  const heardCheck = (incoming: IncomingPermissionCheck) => {
    const handler = checkHandlers.get(incoming.session);
    // The app cleared its handler after the engine asked; the engine forgot
    // its answers then.
    // The engine asks only about origins a page can name; "null" it would
    // refuse.
    if (
      handler === undefined ||
      incoming.requesting_origin === "null" ||
      incoming.embedding_origin === "null"
    ) {
      return;
    }
    const webContents =
      incoming.window === undefined
        ? undefined
        : webContentsOf(incoming.window);
    // Origins as Electron gives them: as URLs, "https://a.test/".
    const requesting = `${incoming.requesting_origin}/`;
    const details = {
      embeddingOrigin: `${incoming.embedding_origin}/`,
      isMainFrame: incoming.requesting_origin === incoming.embedding_origin,
      requestingUrl: requesting,
    };
    const granted: string[] = [];
    let thrown: { error: unknown } | undefined;
    for (const name of checkNames) {
      const [permission, mediaType] = electronCheck(name);
      try {
        // An app's JavaScript may give any value, which Electron reads as a
        // boolean.
        if (
          handler(
            webContents ?? null,
            permission,
            requesting,
            mediaType === undefined
              ? details
              : { ...details, mediaType, securityOrigin: requesting },
          )
        ) {
          granted.push(name);
        }
      } catch (error) {
        // As in Electron, the throw is the app's to see, and denies.
        thrown ??= { error };
      }
    }
    send({
      embedding_origin: incoming.embedding_origin,
      granted,
      requesting_origin: incoming.requesting_origin,
      session: incoming.session,
      type: "permission_check_answers",
    });
    if (thrown !== undefined) {
      throw thrown.error;
    }
  };

  /**
   * Window `window`'s page starts loading `url`: when its session has a check
   * handler, the engine gets its answers for the page's origin first, so the
   * page's first checks usually read them. An origin a URL can't name, as a scheme
   * of the app's own that isn't standard, waits for the page's first check.
   */
  const navigating = (window: number, url: string) => {
    const session = partitionOf(window);
    if (session === undefined || !checkHandlers.has(session)) {
      return;
    }
    let origin: string;
    try {
      origin = new URL(url).origin;
    } catch {
      return;
    }
    if (origin === "null") {
      return;
    }
    heardCheck({
      embedding_origin: origin,
      requesting_origin: origin,
      session,
      window,
    });
  };

  return { forSession, hear, heardCheck, navigating };
};
