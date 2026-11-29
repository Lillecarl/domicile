// The engine's end of the Electron socket: one connection for this app, JSON
// lines both ways. wire/electron.schema.json is the one source of the lines it
// names (engine-wire-types.ts and engine-wire-schemas.ts are generated from
// it); electron_protocol.h in the engine shows the conversation.

import { EventEmitter } from "node:events";
import { createConnection } from "node:net";
import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import { z } from "zod";
import type {
  DownloadMessage,
  IncomingDownloadUpdate,
  IncomingWillDownload,
} from "./electron/downloads";
import type { MenuEntry } from "./electron/menu";
import type { ShowMessageBoxMessage } from "./electron/message-boxes";
import type { PortRequest } from "./electron/message-port-main";
import type { PageMethod } from "./electron/page-control";
import type { PageEventRequest } from "./electron/page-events";
import { pageEventSchemas } from "./electron/page-events";
import type {
  IncomingPermissionRequest,
  PermissionMessage,
} from "./electron/permissions";
import type { IncomingRequest, ProtocolRequest } from "./electron/protocol";
import type { RegisteredScheme } from "./electron/schemes";
import type { ServiceWorkerEvent } from "./electron/service-workers";
import type {
  CookieChanged,
  SessionCallMessage,
  SessionResult,
} from "./electron/session-calls";
import type {
  Certificate,
  IncomingSignIn,
  SignInMessage,
} from "./electron/sign-ins";
import type {
  IncomingWebRequest,
  WebRequestMessage,
} from "./electron/web-request";
import type { frameSchema } from "./engine-wire-schemas";
import { electronEventSchema } from "./engine-wire-schemas";
import type {
  EditCommand,
  ElectronRequest,
  History,
  Node,
  Rect,
  ViewPlacement,
} from "./engine-wire-types";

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

/**
 * What this host asks of the engine: the lines `wire/electron.schema.json`
 * names, and those it does not name yet.
 */
export type EngineRequest =
  | ElectronRequest
  | {
      readonly type: "set_menu_bar";
      readonly window: number;
      /** The menu as the menu bar draws it, or none for no menu bar. */
      readonly menu: readonly MenuEntry[] | null;
      readonly visible: boolean;
      /** Hidden until the user presses Alt. */
      readonly auto_hide: boolean;
    }
  | {
      /**
       * `maximize`, `minimize`, `setFullScreen` and their undoing: what the
       * app asks the shell to make the window. The shell decides, and says
       * what it did with `window_state`.
       */
      readonly type: "set_window_state";
      readonly window: number;
      readonly maximized: boolean;
      readonly minimized: boolean;
      readonly fullscreen: boolean;
    }
  | {
      /** `Menu.popup`: the shell draws `menu` over the window. */
      readonly type: "popup_menu";
      readonly window: number;
      /** Names this popup in its `popup_menu_closed`. */
      readonly popup: number;
      readonly menu: readonly MenuEntry[];
      /** Where, in CSS pixels from the page's top left; else the last press. */
      readonly x?: number;
      readonly y?: number;
    }
  | {
      /** `Menu.closePopup`: puts popup `popup` away, if it is still up. */
      readonly type: "close_popup_menu";
      readonly window: number;
      readonly popup: number;
    }
  | {
      readonly type: "ipc_send";
      readonly window: number;
      readonly channel: string;
      readonly args: unknown[];
    }
  | {
      readonly type: "ipc_reply";
      readonly invoke: number;
      readonly result: unknown;
    }
  | {
      readonly type: "ipc_reply";
      readonly invoke: number;
      readonly error: string;
    }
  | {
      readonly type: "ipc_post";
      readonly window: number;
      readonly channel: string;
      readonly message: unknown;
      /** The names of the app's ports that go with it, each "m" and a number. */
      readonly ports: string[];
    }
  | {
      readonly type: "execute_javascript";
      readonly window: number;
      readonly call: number;
      readonly code: string;
      readonly user_gesture?: true;
    }
  /** A webContents member the engine carries out, answered by `page_result`. */
  | ({
      readonly type: "page_call";
      readonly window: number;
      readonly call: number;
    } & PageMethod)
  | ShowMessageBoxMessage
  | PortRequest
  | ProtocolRequest
  | WebRequestMessage
  | SessionCallMessage
  | PermissionMessage
  | DownloadMessage
  | PageEventRequest
  | SignInMessage;

const principal = z.object({
  commonName: z.string(),
  country: z.string(),
  locality: z.string(),
  organizations: z.array(z.string()),
  organizationUnits: z.array(z.string()),
  state: z.string(),
});

/** Electron's `Certificate`, with its issuer's when the engine has it. */
const certificate: z.ZodType<Certificate> = z.lazy(() =>
  z.object({
    data: z.string(),
    fingerprint: z.string(),
    issuer: principal,
    issuerCert: certificate.exactOptional(),
    issuerName: z.string(),
    serialNumber: z.string(),
    subject: principal,
    subjectName: z.string(),
    validExpiry: z.number(),
    validStart: z.number(),
  }),
);

/** The questions of a page's connection: see electron/sign-ins.ts. */
const signInEvents = [
  z.object({
    ask: z.number(),
    auth_info: z.object({
      host: z.string(),
      is_proxy: z.boolean(),
      port: z.number(),
      realm: z.string(),
      scheme: z.string(),
    }),
    type: z.literal("login"),
    url: z.string(),
    window: z.number().optional(),
  }),
  z.object({
    ask: z.number(),
    certificate,
    error: z.string(),
    is_main_frame: z.boolean(),
    type: z.literal("certificate_error"),
    url: z.string(),
    window: z.number().optional(),
  }),
  z.object({
    ask: z.number(),
    certificates: z.array(certificate),
    type: z.literal("select_client_certificate"),
    url: z.string(),
    window: z.number().optional(),
  }),
] as const;

/** A change to a session's service workers: see electron/service-workers.ts. */
const serviceWorkerEvent = z.discriminatedUnion("event", [
  z.object({
    event: z.literal("running_status"),
    running_status: z.enum(["starting", "running", "stopping", "stopped"]),
    session: z.string(),
    type: z.literal("service_worker"),
    version_id: z.number(),
    worker: z
      .object({
        render_process_id: z.number(),
        scope: z.string(),
        script_url: z.string(),
        version_id: z.number(),
      })
      .optional(),
  }),
  z.object({
    event: z.literal("registration_completed"),
    scope: z.string(),
    session: z.string(),
    type: z.literal("service_worker"),
  }),
  z.object({
    event: z.literal("console_message"),
    level: z.number(),
    line_number: z.number(),
    message: z.string(),
    session: z.string(),
    source: z.string(),
    source_url: z.string(),
    type: z.literal("service_worker"),
    version_id: z.number(),
  }),
]);

/** What the engine says that `wire/electron.schema.json` does not name yet. */
const engineEvent = z.discriminatedUnion("type", [
  z.object({
    args: z.array(z.unknown()),
    channel: z.string(),
    type: z.literal("ipc_message"),
    window: z.number(),
  }),
  z.object({
    args: z.array(z.unknown()),
    channel: z.string(),
    invoke: z.number(),
    type: z.literal("ipc_invoke"),
    window: z.number(),
  }),
  z.object({
    args: z.array(z.unknown()),
    channel: z.string(),
    invoke: z.number(),
    type: z.literal("ipc_send_sync"),
    window: z.number(),
  }),
  z.object({
    channel: z.string(),
    message: z.unknown(),
    ports: z.array(z.string()),
    type: z.literal("ipc_post"),
    window: z.number(),
  }),
  z.object({
    data: z.unknown(),
    port: z.string(),
    type: z.literal("port_message"),
    window: z.number(),
  }),
  z.object({
    port: z.string(),
    type: z.literal("port_closed"),
    window: z.number(),
  }),
  /** What the app's executeJavaScript `call` gave, or why it gave nothing. */
  z.object({
    call: z.number(),
    error: z.string().optional(),
    result: z.unknown().optional(),
    type: z.literal("javascript_result"),
    window: z.number(),
  }),
  /** What a `page_call` gave, or why it gave nothing. */
  z.object({
    call: z.number(),
    error: z.string().optional(),
    result: z.unknown().optional(),
    type: z.literal("page_result"),
    window: z.number(),
  }),
  /**
   * An event of one of the page's DevTools clients, which page calls drive:
   * webContents.debugger's with `debugger`, the host members' without.
   */
  z.object({
    debugger: z.literal(true).optional(),
    method: z.string(),
    params: z.record(z.string(), z.unknown()),
    session_id: z.string().optional(),
    type: z.literal("devtools_event"),
    window: z.number(),
  }),
  /** webContents.debugger's client went, with its page or for `reason`. */
  z.object({
    reason: z.string(),
    type: z.literal("debugger_detached"),
    window: z.number(),
  }),
  z.object({
    body: z.string().optional(),
    headers: z.array(z.tuple([z.string(), z.string()])),
    method: z.string(),
    request: z.number(),
    session: z.string(),
    type: z.literal("protocol_request"),
    url: z.string(),
  }),
  z.object({
    ask: z.number().optional(),
    error: z.string().optional(),
    event: z.enum([
      "before_request",
      "before_send_headers",
      "send_headers",
      "headers_received",
      "response_started",
      "before_redirect",
      "completed",
      "error_occurred",
    ]),
    from_cache: z.boolean().optional(),
    id: z.number(),
    ip: z.string().optional(),
    method: z.string(),
    redirect_url: z.string().optional(),
    referrer: z.string(),
    request_headers: z.array(z.tuple([z.string(), z.string()])).optional(),
    resource_type: z.string(),
    response_headers: z.array(z.tuple([z.string(), z.string()])).optional(),
    session: z.string(),
    status_code: z.number().optional(),
    status_line: z.string().optional(),
    type: z.literal("web_request"),
    url: z.string(),
    window: z.number().optional(),
  }),
  z.object({
    call: z.number(),
    error: z.string().optional(),
    result: z.unknown().optional(),
    type: z.literal("session_result"),
  }),
  z.object({
    cause: z.string(),
    cookie: z.object({
      domain: z.string(),
      expirationDate: z.number().exactOptional(),
      hostOnly: z.boolean(),
      httpOnly: z.boolean(),
      name: z.string(),
      path: z.string(),
      sameSite: z.string(),
      secure: z.boolean(),
      session: z.boolean(),
      value: z.string(),
    }),
    removed: z.boolean(),
    session: z.string(),
    type: z.literal("cookie_changed"),
  }),
  z.object({
    allow_credentials: z.boolean(),
    session: z.string(),
    type: z.literal("preconnect"),
    url: z.string(),
  }),
  z.object({
    language: z.string(),
    type: z.literal("spellcheck_dictionary_initialized"),
  }),
  z.object({ type: z.literal("gpu_info_update") }),
  z.object({
    ask: z.number(),
    media_types: z.array(z.string()).optional(),
    permission: z.string(),
    requesting_url: z.string(),
    session: z.string(),
    type: z.literal("permission_request"),
    window: z.number().optional(),
  }),
  z.object({
    content_disposition: z.string(),
    download: z.number(),
    etag: z.string(),
    filename: z.string(),
    has_user_gesture: z.boolean(),
    initiator_origin: z.string(),
    last_modified: z.string(),
    mime_type: z.string(),
    session: z.string(),
    start_time: z.number(),
    total_bytes: z.number(),
    type: z.literal("will_download"),
    url: z.string(),
    url_chain: z.array(z.string()),
    window: z.number().optional(),
  }),
  z.object({
    bytes_per_second: z.number(),
    can_resume: z.boolean(),
    done: z.boolean(),
    download: z.number(),
    end_time: z.number().optional(),
    filename: z.string(),
    mime_type: z.string(),
    paused: z.boolean(),
    received_bytes: z.number(),
    save_path: z.string(),
    state: z.enum(["progressing", "completed", "canceled", "interrupted"]),
    total_bytes: z.number(),
    type: z.literal("download_updated"),
  }),
  ...pageEventSchemas,
  ...signInEvents,
]);

/** What the engine says, a service worker report included. */
const engineLine = z.union([
  electronEventSchema,
  engineEvent,
  serviceWorkerEvent,
]);

export type EngineEvent =
  | z.infer<typeof electronEventSchema>
  | z.infer<typeof engineEvent>;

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
    /** An event of a page's request, for its session's webRequest. */
    webRequest: [request: IncomingWebRequest];
    /** The engine's answer to a session call. */
    sessionResult: [result: SessionResult];
    /** A change to the cookies of a session the app watches. */
    cookieChanged: [change: CookieChanged];
    /** A page's permission request, for its session's handler. */
    permissionRequest: [request: IncomingPermissionRequest];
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
 * Electron. Ready once the engine answers.
 */
export const connectEngine = (
  path: string,
  hello: EngineHello,
): Promise<Result<Engine, string>> =>
  new Promise((resolve) => {
    const socket = createConnection(path);
    const events: Engine["events"] = new EventEmitter();
    let ready = false;
    let pending = "";

    const engine: Omit<Engine, "schemes" | "browser"> = {
      events,
      send: (request) => {
        socket.write(`${JSON.stringify(request)}\n`);
      },
    };

    const take = (line: string) => {
      const parsed = engineLine.safeParse(parseJson(line));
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
      } else if (parsed.data.type === "service_worker") {
        events.emit("serviceWorker", parsed.data);
      } else if (parsed.data.type === "refused") {
        events.emit("refused", parsed.data.why);
      } else if (parsed.data.type === "protocol_request") {
        events.emit("protocol", parsed.data);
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
    socket.on("data", (chunk: string) => {
      const lines = (pending + chunk).split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        take(line);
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
  sleep: (ms: number) => Promise<void> = (ms) => Bun.sleep(ms),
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
