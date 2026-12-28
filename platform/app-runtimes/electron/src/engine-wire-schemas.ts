// Generated from `platform/app-runtimes/electron/wire/electron.schema.json`
// by `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change the
// schema and run `bun run generate` in `platform/sdk/core`.
//
// The engine's lines on the Electron socket, which electron-host parses. A
// parse drops keys it does not know, so a newer engine can add fields.

import { z } from "zod";

/** The mouse's back or forward button, as Electron's app-command names it. */
export const appCommandSchema = z.enum(["browser-backward", "browser-forward"]);

/** Electron's CertificatePrincipal: who a certificate names. */
export const certificatePrincipalSchema = z.object({
  commonName: z.string(),
  country: z.string(),
  locality: z.string(),
  organizations: z.array(z.string()),
  organizationUnits: z.array(z.string()),
  state: z.string(),
});

/** Electron's Certificate, without its issuer's: a chain lists those. */
export const certificateSchema = z.object({
  data: z.string(),
  fingerprint: z.string(),
  issuer: certificatePrincipalSchema,
  issuerName: z.string(),
  serialNumber: z.string(),
  subject: certificatePrincipalSchema,
  subjectName: z.string(),
  validExpiry: z.number(),
  validStart: z.number(),
});

/** console-message's level, by Electron's name. */
export const consoleLevelSchema = z.enum(["debug", "info", "warning", "error"]);

/** A cookie's SameSite, as Electron names it. */
export const cookieSameSiteSchema = z.enum([
  "unspecified",
  "no_restriction",
  "lax",
  "strict",
]);

/** Electron's Cookie, as session.cookies shows it. */
export const cookieSchema = z.object({
  domain: z.string(),
  expirationDate: z.number().optional(),
  hostOnly: z.boolean(),
  httpOnly: z.boolean(),
  name: z.string(),
  path: z.string(),
  sameSite: cookieSameSiteSchema,
  secure: z.boolean(),
  session: z.boolean(),
  value: z.string(),
});

/** Why a cookie changed, as session.cookies' `changed` names it. */
export const cookieChangeCauseSchema = z.enum([
  "inserted",
  "inserted-no-change-overwrite",
  "inserted-no-value-change-overwrite",
  "explicit",
  "overwrite",
  "expired",
  "evicted",
  "expired-overwrite",
]);

/** A download's DownloadItem state, by Electron's names. */
export const downloadStateSchema = z.enum([
  "progressing",
  "completed",
  "canceled",
  "interrupted",
]);

/** What the page can do at a context menu's focus. */
export const editFlagsSchema = z.object({
  can_copy: z.boolean(),
  can_cut: z.boolean(),
  can_delete: z.boolean(),
  can_edit_richly: z.boolean(),
  can_paste: z.boolean(),
  can_redo: z.boolean(),
  can_select_all: z.boolean(),
  can_undo: z.boolean(),
});

/** One of the app's own schemes the engine registered as it started. */
export const schemeSchema = z.object({
  privileges: z.array(z.string()),
  scheme: z.string(),
});

/** One entry of a page's history: an address and its title. */
export const historyEntrySchema = z.object({
  title: z.string(),
  url: z.string(),
});

/** How a page's renderer ended, as render-process-gone tells it. */
export const processGoneSchema = z.object({
  exit_code: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  reason: z.string(),
});

/** A rectangle of a window's page, in its CSS pixels from its top left. */
export const rectSchema = z.object({
  height: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  width: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  x: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  y: z.number().int().min(-2_147_483_648).max(2_147_483_647),
});

/** What a context menu's media is and can do. */
export const mediaFlagsSchema = z.object({
  can_loop: z.boolean(),
  can_print: z.boolean(),
  can_rotate: z.boolean(),
  can_save: z.boolean(),
  can_show_picture_in_picture: z.boolean(),
  can_toggle_controls: z.boolean(),
  has_audio: z.boolean(),
  in_error: z.boolean(),
  is_controls_visible: z.boolean(),
  is_looping: z.boolean(),
  is_muted: z.boolean(),
  is_paused: z.boolean(),
  is_showing_picture_in_picture: z.boolean(),
});

/** What a context menu is over. */
export const mediaTypeSchema = z.enum([
  "none",
  "image",
  "audio",
  "video",
  "canvas",
  "file",
  "plugin",
]);

/** A frame of a page, by Chromium's ids for it. */
export const frameSchema = z.object({
  process: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  routing: z.number().int().min(-2_147_483_648).max(2_147_483_647),
});

/** A page's document as it leaves, once another has replaced it: its unload can still send. */
export const leavingPageSchema = z.object({
  frame: frameSchema,
  origin: z.string(),
  url: z.string(),
});

/** A session.webRequest event, in the order a request meets them. */
export const webRequestEventSchema = z.enum([
  "before_request",
  "before_send_headers",
  "send_headers",
  "headers_received",
  "response_started",
  "before_redirect",
  "completed",
  "error_occurred",
]);

/** before-input-event's kinds of key event. */
export const keyInputTypeSchema = z.enum(["keyDown", "keyUp"]);

/** before-input-event's input: a key the page has not seen yet. */
export const keyInputSchema = z.object({
  alt: z.boolean(),
  code: z.string(),
  control: z.boolean(),
  is_auto_repeat: z.boolean(),
  is_composing: z.boolean(),
  key: z.string(),
  location: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  meta: z.boolean(),
  modifiers: z.array(z.string()),
  shift: z.boolean(),
  type: keyInputTypeSchema,
});

/** A mouse button, by Electron's name. */
export const mouseButtonSchema = z.enum(["left", "middle", "right"]);

/** An input event the page gets, by Electron's names: a key's has key_code, a mouse event's its position, button and clicks, a wheel's also its deltas. */
export const inputEventSchema = z.object({
  button: mouseButtonSchema.optional(),
  click_count: z
    .number()
    .int()
    .min(-2_147_483_648)
    .max(2_147_483_647)
    .optional(),
  delta_x: z.number().optional(),
  delta_y: z.number().optional(),
  global_x: z.number().optional(),
  global_y: z.number().optional(),
  has_precise_scrolling_deltas: z.boolean().optional(),
  key_code: z.string().optional(),
  modifiers: z.array(z.string()),
  movement_x: z
    .number()
    .int()
    .min(-2_147_483_648)
    .max(2_147_483_647)
    .optional(),
  movement_y: z
    .number()
    .int()
    .min(-2_147_483_648)
    .max(2_147_483_647)
    .optional(),
  type: z.string(),
  wheel_ticks_x: z.number().optional(),
  wheel_ticks_y: z.number().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
});

/** How far a service worker is in running, as Electron's `running-status-changed` names it. */
export const serviceWorkerRunningStatusSchema = z.enum([
  "starting",
  "running",
  "stopping",
  "stopped",
]);

/** A service worker that runs: Electron's ServiceWorkerInfo, by its version. */
export const runningServiceWorkerSchema = z.object({
  render_process_id: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  scope: z.string(),
  script_url: z.string(),
  version_id: z.number().int(),
});

/** A line the engine writes and electron-host reads. */
export const electronEventSchema = z.union([
  z.object({
    chrome_version: z.string(),
    schemes: z.array(schemeSchema),
    type: z.literal("ready"),
    user_agent: z.string(),
  }),
  z.object({
    type: z.literal("refused"),
    why: z.string(),
  }),
  z.object({
    type: z.literal("window_opened"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    type: z.literal("window_refused"),
    why: z.string(),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    ask: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    disposition: z.string(),
    features: z.string(),
    frame_name: z.string(),
    keeps_opener: z.boolean(),
    referrer: z.string(),
    type: z.literal("window_open"),
    url: z.string(),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    type: z.literal("window_dom_ready"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    type: z.literal("window_loaded"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    title: z.string(),
    type: z.literal("title_changed"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    type: z.literal("window_closed"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    type: z.literal("close_asked"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    entries: z.array(historyEntrySchema),
    focused: z.boolean(),
    frame_token: z.string(),
    gone: processGoneSchema.optional(),
    index: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    loading: z.boolean(),
    pid: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    process_id: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    routing_id: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    type: z.literal("page_state"),
    waiting: z.boolean(),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    active_match_ordinal: z
      .number()
      .int()
      .min(-2_147_483_648)
      .max(2_147_483_647),
    matches: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    request: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    selection: rectSchema,
    type: z.literal("found_in_page"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    alt_text: z.string(),
    dictionary_suggestions: z.array(z.string()),
    edit_flags: editFlagsSchema,
    frame_charset: z.string(),
    frame_url: z.string(),
    has_image_contents: z.boolean(),
    is_editable: z.boolean(),
    link_text: z.string(),
    link_url: z.string(),
    media_flags: mediaFlagsSchema,
    media_type: mediaTypeSchema,
    misspelled_word: z.string(),
    page_url: z.string(),
    selection_text: z.string(),
    spellcheck_enabled: z.boolean(),
    src_url: z.string(),
    suggested_filename: z.string(),
    title_text: z.string(),
    type: z.literal("context_menu"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    x: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    y: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    height: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    type: z.literal("resized"),
    width: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    command: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    type: z.literal("menu_clicked"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    command: appCommandSchema,
    type: z.literal("app_command"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    fullscreen: z.boolean(),
    maximized: z.boolean(),
    minimized: z.boolean(),
    type: z.literal("window_state"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    command: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    popup: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    type: z.literal("popup_menu_closed"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    box: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    checkbox_checked: z.boolean(),
    response: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    type: z.literal("message_box_answered"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    frame: frameSchema.optional(),
    initiator: frameSchema.optional(),
    main_frame: z.boolean(),
    same_document: z.boolean(),
    type: z.literal("navigation_started"),
    url: z.string(),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    frame: frameSchema.optional(),
    initiator: frameSchema.optional(),
    main_frame: z.boolean(),
    same_document: z.boolean(),
    type: z.literal("navigation_redirected"),
    url: z.string(),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    frame: frameSchema.optional(),
    http_response_code: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    http_status_text: z.string(),
    initiator: frameSchema.optional(),
    main_frame: z.boolean(),
    origin: z.string(),
    same_document: z.boolean(),
    type: z.literal("navigation_committed"),
    url: z.string(),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    ask: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    frame: frameSchema.optional(),
    initiator: frameSchema.optional(),
    main_frame: z.boolean(),
    redirect: z.boolean(),
    same_document: z.boolean(),
    type: z.literal("will_navigate"),
    url: z.string(),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    error_code: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    error_description: z.string(),
    frame: frameSchema.optional(),
    main_frame: z.boolean(),
    provisional: z.boolean(),
    type: z.literal("load_failed"),
    url: z.string(),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    frame: frameSchema,
    type: z.literal("frame_loaded"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    frame: frameSchema,
    main_frame: z.boolean(),
    type: z.literal("frame_created"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    ask: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    type: z.literal("will_prevent_unload"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    type: z.literal("page_gone"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    args: z.array(z.unknown()),
    channel: z.string(),
    leaving: leavingPageSchema.optional(),
    type: z.literal("ipc_message"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    args: z.array(z.unknown()),
    channel: z.string(),
    invoke: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    leaving: leavingPageSchema.optional(),
    type: z.literal("ipc_invoke"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    args: z.array(z.unknown()),
    channel: z.string(),
    invoke: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    leaving: leavingPageSchema.optional(),
    type: z.literal("ipc_send_sync"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    channel: z.string(),
    leaving: leavingPageSchema.optional(),
    message: z.unknown(),
    ports: z.array(z.string()),
    type: z.literal("ipc_post"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    data: z.unknown(),
    port: z.string(),
    type: z.literal("port_message"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    port: z.string(),
    type: z.literal("port_closed"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    call: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    error: z.string().optional(),
    result: z.unknown().optional(),
    type: z.literal("javascript_result"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    body: z.string().optional(),
    headers: z.array(z.tuple([z.string(), z.string()])),
    method: z.string(),
    request: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    session: z.string(),
    type: z.literal("protocol_request"),
    url: z.string(),
  }),
  z.object({
    request: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    type: z.literal("protocol_canceled"),
  }),
  z.object({
    bytes: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    request: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    type: z.literal("protocol_taken"),
  }),
  z.object({
    ask: z.number().int().min(-2_147_483_648).max(2_147_483_647).optional(),
    error: z.string().optional(),
    event: webRequestEventSchema,
    frame: frameSchema,
    from_cache: z.boolean().optional(),
    id: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    ip: z.string().optional(),
    main_frame: z.boolean(),
    method: z.string(),
    redirect_url: z.string().optional(),
    referrer: z.string(),
    request_headers: z.array(z.tuple([z.string(), z.string()])).optional(),
    resource_type: z.string(),
    response_headers: z.array(z.tuple([z.string(), z.string()])).optional(),
    session: z.string(),
    status_code: z
      .number()
      .int()
      .min(-2_147_483_648)
      .max(2_147_483_647)
      .optional(),
    status_line: z.string().optional(),
    type: z.literal("web_request"),
    url: z.string(),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647).optional(),
  }),
  z.object({
    ask: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    media_types: z.array(z.string()).optional(),
    permission: z.string(),
    requesting_url: z.string(),
    session: z.string(),
    type: z.literal("permission_request"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647).optional(),
  }),
  z.object({
    embedding_origin: z.string(),
    requesting_origin: z.string(),
    session: z.string(),
    type: z.literal("permission_check"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647).optional(),
  }),
  z.object({
    content_disposition: z.string(),
    download: z.number().int().min(-2_147_483_648).max(2_147_483_647),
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
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647).optional(),
  }),
  z.object({
    bytes_per_second: z.number(),
    can_resume: z.boolean(),
    done: z.boolean(),
    download: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    end_time: z.number().optional(),
    filename: z.string(),
    mime_type: z.string(),
    paused: z.boolean(),
    received_bytes: z.number(),
    save_path: z.string(),
    state: downloadStateSchema,
    total_bytes: z.number(),
    type: z.literal("download_updated"),
  }),
  z.object({
    call: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    error: z.string().optional(),
    result: z.unknown().optional(),
    type: z.literal("page_result"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    debugger: z.boolean().optional(),
    method: z.string(),
    params: z.record(z.string(), z.unknown()),
    session_id: z.string().optional(),
    type: z.literal("devtools_event"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    reason: z.string(),
    type: z.literal("debugger_detached"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    level: consoleLevelSchema,
    line: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    message: z.string(),
    source: z.string(),
    type: z.literal("console_message"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    message: z.string(),
    name: z.string(),
    stack: z.string(),
    type: z.literal("preload_error"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    responsive: z.boolean(),
    type: z.literal("responsive"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    fullscreen: z.boolean(),
    type: z.literal("html_fullscreen"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    playing: z.boolean(),
    type: z.literal("media_playing"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    audible: z.boolean(),
    type: z.literal("audible"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    type: z.literal("favicons"),
    urls: z.array(z.string()),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    type: z.literal("target_url"),
    url: z.string(),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    type: z.literal("zoom_asked"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    zoom_in: z.boolean(),
  }),
  z.object({
    color: z.string().optional(),
    type: z.literal("theme_color"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    cursor: z.string(),
    height: z.number().int().min(-2_147_483_648).max(2_147_483_647).optional(),
    hotspot_x: z
      .number()
      .int()
      .min(-2_147_483_648)
      .max(2_147_483_647)
      .optional(),
    hotspot_y: z
      .number()
      .int()
      .min(-2_147_483_648)
      .max(2_147_483_647)
      .optional(),
    image: z.string().optional(),
    scale: z.number().optional(),
    type: z.literal("cursor_changed"),
    width: z.number().int().min(-2_147_483_648).max(2_147_483_647).optional(),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    height: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    type: z.literal("preferred_size"),
    width: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    height: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    type: z.literal("content_bounds"),
    width: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    x: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    y: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    ask: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    input: keyInputSchema,
    type: z.literal("before_input"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    ask: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    mouse: inputEventSchema,
    type: z.literal("before_mouse"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    event: inputEventSchema,
    type: z.literal("input_event"),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    ask: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    auth_info: z.object({
      host: z.string(),
      is_proxy: z.boolean(),
      port: z.number().int().min(-2_147_483_648).max(2_147_483_647),
      realm: z.string(),
      scheme: z.string(),
    }),
    session: z.string(),
    type: z.literal("login"),
    url: z.string(),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647).optional(),
  }),
  z.object({
    ask: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    chain: z.array(certificateSchema).min(1),
    error: z.string(),
    is_main_frame: z.boolean(),
    session: z.string(),
    type: z.literal("certificate_error"),
    url: z.string(),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647).optional(),
  }),
  z.object({
    ask: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    chains: z.array(z.array(certificateSchema).min(1)).min(1),
    session: z.string(),
    type: z.literal("select_client_certificate"),
    url: z.string(),
    window: z.number().int().min(-2_147_483_648).max(2_147_483_647).optional(),
  }),
  z.object({
    call: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    error: z.string().optional(),
    result: z.unknown().optional(),
    type: z.literal("session_result"),
  }),
  z.object({
    cause: cookieChangeCauseSchema,
    cookie: cookieSchema,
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
  z.object({
    type: z.literal("gpu_info_update"),
  }),
  z.object({
    running_status: serviceWorkerRunningStatusSchema,
    session: z.string(),
    type: z.literal("service_worker_running_status"),
    version_id: z.number().int(),
    worker: runningServiceWorkerSchema.optional(),
  }),
  z.object({
    scope: z.string(),
    session: z.string(),
    type: z.literal("service_worker_registration_completed"),
  }),
  z.object({
    level: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    line_number: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    message: z.string(),
    session: z.string(),
    source: z.string(),
    source_url: z.string(),
    type: z.literal("service_worker_console_message"),
    version_id: z.number().int(),
  }),
]);
