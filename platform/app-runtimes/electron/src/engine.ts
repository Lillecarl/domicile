// The engine's end of the Electron socket: one connection for this app, JSON
// lines both ways. wire/electron.schema.json is the one source of the lines it
// names (engine-wire-types.ts and engine-wire-schemas.ts are generated from
// it); electron_protocol.h in the engine shows the conversation.

import { EventEmitter } from "node:events";
import { createConnection } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import type { z } from "zod";
import { apart, throwApart } from "./apart.ts";
import type {
  IncomingDownloadUpdate,
  IncomingWillDownload,
} from "./electron/downloads.ts";
import type {
  IncomingPermissionCheck,
  IncomingPermissionRequest,
} from "./electron/permissions.ts";
import type { IncomingRequest } from "./electron/protocol.ts";
import type { RegisteredScheme } from "./electron/schemes.ts";
import type { ServiceWorkerEvent } from "./electron/service-workers.ts";
import type { CookieChanged, SessionResult } from "./electron/session-calls.ts";
import type { IncomingSignIn } from "./electron/sign-ins.ts";
import type { IncomingWebRequest } from "./electron/web-request.ts";
import type { frameSchema } from "./engine-wire-schemas.ts";
import { electronEventSchema } from "./engine-wire-schemas.ts";
import type {
  EditCommand,
  ElectronRequest,
  History,
  Node,
  Rect,
  ViewPlacement,
} from "./engine-wire-types.ts";
import { createLineFramer } from "./line-framer.ts";

export const PROTOCOL_VERSION = 1;

/** What a page with Node.js needs: Electron's renderer's own settings. */
export type PageNode = Node;

/** Where the app asks for one of a window's views, in its page's CSS pixels. */
export type { ViewPlacement };

/** A rectangle of a window's page, in its CSS pixels from its top left. */
export type WindowRect = Rect;

/** What `open_window` and an allowing `window_open_answer` say of a page. */
export type OpenKeys = Omit<
  Extract<ElectronRequest, { type: "open_window" }>,
  "type" | "url" | "history"
>;

/** A history a page opens with, oldest first, and the entry it shows. */
export type RestoredHistory = History;

/** What an app says of itself as it connects, which its pages are told. */
export type EngineHello = Omit<
  Extract<ElectronRequest, { type: "hello" }>,
  "type" | "version"
>;

export type { EditCommand };

/** What this host asks of the engine. */
export type EngineRequest = ElectronRequest;

/** What the engine says. */
export type EngineEvent = z.infer<typeof electronEventSchema>;

/** A page's preconnect, as the engine reports it. */
export type IncomingPreconnect = Extract<EngineEvent, { type: "preconnect" }>;

/** What the engine says about one window. */
export type WindowEvent = Extract<EngineEvent, { window: number }>;

/** A frame of a page, by the engine's ids for it. */
export type WireFrame = z.infer<typeof frameSchema>;

/** What the engine says of a page's navigations, frames and loads. */
export type NavigationEvent = Extract<
  EngineEvent,
  {
    type:
      | "navigation_started"
      | "navigation_redirected"
      | "navigation_committed"
      | "will_navigate"
      | "load_failed"
      | "frame_loaded"
      | "frame_created"
      | "will_prevent_unload";
  }
>;

/** What the engine last said of a page: its history, loading and focus. */
export type PageState = Omit<
  Extract<EngineEvent, { type: "page_state" }>,
  "type" | "window"
>;

/** The engine's own user agent and Chrome's full version, from its `ready`. */
export type EngineBrowser = {
  readonly userAgent: string;
  readonly chromeVersion: string;
};

export type Engine = {
  readonly send: (request: EngineRequest) => void;
  readonly browser: EngineBrowser;
  /**
   * The apps' own schemes the engine registered as it started, with the
   * privileges it granted each, by Electron's names.
   */
  readonly schemes: readonly RegisteredScheme[];
  /**
   * `window` for each window event, `refused` for a request the engine could
   * not take, and `lost` once the connection ends.
   */
  readonly events: EventEmitter<{
    lost: [why: string];
    refused: [why: string];
    window: [event: WindowEvent];
    /** A page's request that its session's protocol handler answers. */
    protocol: [request: IncomingRequest];
    /** A page took part of a streamed answer to its request. */
    protocolTaken: [request: number, bytes: number];
    /** A page wants no more of the answer to its request. */
    protocolCanceled: [request: number];
    /** An event of a page's request, for its session's webRequest. */
    webRequest: [request: IncomingWebRequest];
    /** The engine's answer to a session call. */
    sessionResult: [result: SessionResult];
    /** A change to the cookies of a session the app watches. */
    cookieChanged: [change: CookieChanged];
    /** A page's permission request, for its session's handler. */
    permissionRequest: [request: IncomingPermissionRequest];
    permissionCheck: [check: IncomingPermissionCheck];
    /** A page's download, for its session's will-download. */
    willDownload: [download: IncomingWillDownload];
    /** How one of the app's downloads goes. */
    downloadUpdated: [update: IncomingDownloadUpdate];
    /** A sign-in or certificate question of a page's connection. */
    signIn: [question: IncomingSignIn];
    /** A change to the service workers of a session the app watches. */
    serviceWorker: [event: ServiceWorkerEvent];
    /** A page's resource hint opened a connection, for its session. */
    preconnect: [preconnect: IncomingPreconnect];
    /** The engine loaded a dictionary every session checks spelling with. */
    dictionaryInitialized: [dictionary: { readonly language: string }];
    /** The engine learned more of its GPU. */
    gpuInfoUpdate: [];
  }>;
};

/**
 * Connects to the engine at `path` and says `hello`: the app's id, the
 * partition its pages keep their data in, and what its pages are told of their
 * Electron. Ready once the engine answers. What the engine says next waits for
 * a task of its own, so listeners added as this resolves hear all of it. A
 * listener that throws on one line loses none of the lines read with it:
 * `rethrow` throws it apart.
 */
export const connectEngine = (
  path: string,
  hello: EngineHello,
  rethrow: typeof throwApart = throwApart,
): Promise<Result<Engine, string>> =>
  new Promise((resolve) => {
    const socket = createConnection(path);
    const events: Engine["events"] = new EventEmitter();
    const frame = createLineFramer();
    let ready = false;

    const engine: Omit<Engine, "schemes" | "browser"> = {
      events,
      send: (request) => {
        socket.write(`${wellFormed(JSON.stringify(request))}\n`);
      },
    };

    const take = (line: string) => {
      const parsed = electronEventSchema.safeParse(parseJson(line));
      if (!parsed.success) {
        throw new Error(`the engine sent a line this host can't read: ${line}`);
      } else if (!ready) {
        ready = true;
        resolve(
          parsed.data.type === "ready"
            ? Ok({
                ...engine,
                browser: {
                  chromeVersion: parsed.data.chrome_version,
                  userAgent: parsed.data.user_agent,
                },
                schemes: parsed.data.schemes,
              })
            : Err(
                `the engine refused this app: ${"why" in parsed.data ? parsed.data.why : parsed.data.type}`,
              ),
        );
      } else if (
        parsed.data.type === "service_worker_running_status" ||
        parsed.data.type === "service_worker_registration_completed" ||
        parsed.data.type === "service_worker_console_message"
      ) {
        events.emit("serviceWorker", parsed.data);
      } else if (parsed.data.type === "refused") {
        events.emit("refused", parsed.data.why);
      } else if (parsed.data.type === "protocol_request") {
        events.emit("protocol", parsed.data);
      } else if (parsed.data.type === "protocol_taken") {
        events.emit("protocolTaken", parsed.data.request, parsed.data.bytes);
      } else if (parsed.data.type === "protocol_canceled") {
        events.emit("protocolCanceled", parsed.data.request);
      } else if (parsed.data.type === "web_request") {
        events.emit("webRequest", parsed.data);
      } else if (parsed.data.type === "session_result") {
        const { call, error, result } = parsed.data;
        events.emit(
          "sessionResult",
          error === undefined
            ? { call, result, type: "session_result" }
            : { call, error, type: "session_result" },
        );
      } else if (parsed.data.type === "cookie_changed") {
        events.emit("cookieChanged", parsed.data);
      } else if (parsed.data.type === "permission_request") {
        events.emit("permissionRequest", parsed.data);
      } else if (parsed.data.type === "permission_check") {
        events.emit("permissionCheck", parsed.data);
      } else if (parsed.data.type === "preconnect") {
        events.emit("preconnect", parsed.data);
      } else if (parsed.data.type === "spellcheck_dictionary_initialized") {
        events.emit("dictionaryInitialized", parsed.data);
      } else if (parsed.data.type === "gpu_info_update") {
        events.emit("gpuInfoUpdate");
      } else if (parsed.data.type === "will_download") {
        events.emit("willDownload", parsed.data);
      } else if (parsed.data.type === "download_updated") {
        events.emit("downloadUpdated", parsed.data);
      } else if (
        parsed.data.type === "login" ||
        parsed.data.type === "certificate_error" ||
        parsed.data.type === "select_client_certificate"
      ) {
        events.emit("signIn", parsed.data);
      } else if ("window" in parsed.data) {
        events.emit("window", parsed.data);
      } else {
        throw new Error(`the engine said ${line} after this app's hello`);
      }
    };

    socket.setEncoding("utf8");
    const takeAll = (lines: readonly string[]) => {
      for (const line of lines) {
        apart(() => take(line), rethrow);
      }
    };
    socket.on("data", (chunk: string) => {
      const lines = frame(chunk);
      if (ready) {
        takeAll(lines);
      } else {
        // The engine may say more at once, such as its dictionaries: held
        // until the caller has the engine and has added its listeners.
        takeAll(lines.slice(0, 1));
        socket.pause();
        setImmediate(() => {
          takeAll(lines.slice(1));
          socket.resume();
        });
      }
    });
    socket.on("error", (error) => {
      if (ready) {
        events.emit("lost", error.message);
      } else {
        ready = true;
        resolve(Err(`can't reach the engine at ${path}: ${error.message}`));
      }
    });
    socket.on("close", () => {
      if (ready) {
        events.emit("lost", "the engine closed this app's connection");
      } else {
        ready = true;
        resolve(Err(`the engine at ${path} closed before answering`));
      }
    });
    engine.send({ ...hello, type: "hello", version: PROTOCOL_VERSION });
  });

/**
 * `json`, as JSON.stringify writes it, with U+FFFD for each half of a
 * surrogate pair on its own. JSON.stringify escapes those, and Chromium's JSON
 * reader refuses the escape.
 */
const wellFormed = (json: string) =>
  // Past an even run of backslashes, so an escaped backslash's text stays.
  json.replace(/(?<!\\)((?:\\\\)*)\\ud[89a-f][0-9a-f]{2}/g, "$1\ufffd");

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return undefined;
    } else {
      throw error;
    }
  }
};

/**
 * The engine at `path`, once it's up: the desktop starts its apps as it
 * comes up, before the engine may be listening, so a socket that isn't there
 * or isn't answering yet is tried again until `wait` milliseconds have passed.
 * Any other failure, or one that outlasts the wait, is the answer.
 */
export const connectEngineWhenUp = async (
  connect: () => Promise<Result<Engine, string>>,
  wait: number,
  sleep: (ms: number) => Promise<void> = (ms) => delay(ms),
): Promise<Result<Engine, string>> => {
  const started = Date.now();
  for (;;) {
    const result = await connect();
    const notUpYet = result.match({
      Err: (why) =>
        why.startsWith("can't reach the engine") &&
        /ENOENT|ECONNREFUSED/.test(why),
      Ok: () => false,
    });
    if (!notUpYet) {
      return result;
    }
    if (Date.now() - started >= wait) {
      return result.match({
        Err: (why) =>
          Err(
            `${why}, and it still wasn't up after ${Math.round(wait / 1000)}s`,
          ),
        Ok: (engine) => Ok(engine),
      });
    }
    await sleep(250);
  }
};
