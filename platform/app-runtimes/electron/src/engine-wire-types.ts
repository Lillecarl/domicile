// Generated from `platform/app-runtimes/electron/wire/electron.schema.json`
// by `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change the
// schema and run `bun run generate` in `platform/sdk/core`.
//
// The lines electron-host writes on the Electron socket. Types only: the
// engine checks each line.

/** A cookie's SameSite, as Electron names it. */
export type CookieSameSite =
  "unspecified" | "no_restriction" | "lax" | "strict";

/** resolveHost's queryType. */
export type DnsQueryType = "A" | "AAAA";

/** What download_control does: DownloadItem's pause, resume or cancel. */
export type DownloadAction = "pause" | "resume" | "cancel";

/** What webContents.undo and the rest of the Edit menu do at the page's focus. */
export type EditCommand =
  | "undo"
  | "redo"
  | "cut"
  | "copy"
  | "paste"
  | "paste_and_match_style"
  | "delete"
  | "select_all"
  | "unselect"
  | "center_selection";

/** A line electron-host writes and the engine reads. */
export type ElectronRequest =
  | {
      /** The app's desktop id, never empty. */
      app_id: string;
      /** process.versions.electron in its pages. Never empty. */
      electron_version: string;
      /** Where the app's pages keep their data. Never the profile's own. */
      partition: string;
      /** process.resourcesPath in its pages, absolute. */
      resources_path: string;
      type: "hello";
      /** The protocol's version, 1. */
      version: number;
    }
  | {
      /** webPreferences.additionalArguments, in the page's process.argv. Left out for none. */
      arguments?: readonly string[] | undefined;
      /** webPreferences.contextIsolation of a sandboxed page: whether its preload runs in a world of its own, not the page's. A page with `node` has it there. */
      context_isolation?: boolean | undefined;
      /** Whether the window opens hidden, as `show: false`. Never a view. */
      hidden?: boolean | undefined;
      /** navigationHistory.restore: the page opens with this history at entry `index`, whose address `url` is, instead of loading `url`. */
      history?: History | undefined;
      /** Node.js in the page of a window that isn't sandboxed; left out when it is. Its `preloads` are files Node loads, so the top-level `preload` is left out. */
      node?: Node | undefined;
      /** The preload's source, run before each page's own scripts, for a sandboxed page. Left out for none, and for a page with `node`. */
      preload?: string | undefined;
      /** Its session's Electron partition. Left out or empty for the app's own session. */
      session?: string | undefined;
      /** A window's own title, which the desktop shows over its page's. Left out for none; never a view's. */
      title?: string | undefined;
      type: "open_window";
      url: string;
      /** webContents.setUserAgent's, over its session's, from its first load. Left out for its session's. */
      user_agent?: string | undefined;
      /** A WebContentsView's page rather than a BrowserWindow's: listed to the shell only while a window holds it (`set_views`). */
      view?: boolean | undefined;
      /** webPreferences.webSecurity: whether the page is held to the same-origin policy. */
      web_security?: boolean | undefined;
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      action: WindowOpenAction;
      /** webPreferences.additionalArguments, in the page's process.argv. Left out for none. */
      arguments?: readonly string[] | undefined;
      /** The engine's number for the question, which the answer names. */
      ask: number;
      /** webPreferences.contextIsolation of a sandboxed page: whether its preload runs in a world of its own, not the page's. A page with `node` has it there. */
      context_isolation?: boolean | undefined;
      /** Whether the window opens hidden, as `show: false`. Never a view. */
      hidden?: boolean | undefined;
      /** Node.js in the page of a window that isn't sandboxed; left out when it is. Its `preloads` are files Node loads, so the top-level `preload` is left out. */
      node?: Node | undefined;
      /** The preload's source, run before each page's own scripts, for a sandboxed page. Left out for none, and for a page with `node`. */
      preload?: string | undefined;
      /** Its session's Electron partition. Left out or empty for the app's own session. */
      session?: string | undefined;
      /** A window's own title, which the desktop shows over its page's. Left out for none; never a view's. */
      title?: string | undefined;
      type: "window_open_answer";
      /** webContents.setUserAgent's, over its session's, from its first load. Left out for its session's. */
      user_agent?: string | undefined;
      /** A WebContentsView's page rather than a BrowserWindow's: listed to the shell only while a window holds it (`set_views`). */
      view?: boolean | undefined;
      /** webPreferences.webSecurity: whether the page is held to the same-origin policy. */
      web_security?: boolean | undefined;
      /** The window, numbered by the host from 1. */
      window?: number | undefined;
    }
  | {
      type: "set_views";
      /** Bottom first, replacing those it held. */
      views: readonly ViewPlacement[];
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      type: "load_url";
      url: string;
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      /** Whether, as the app last heard, one of its pages had the keyboard. The engine refuses the request if none has it now: the app asked for a keyboard it had already lost, before it heard so. */
      focused: boolean;
      type: "focus_window";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      /** An index the last page_state listed. */
      index: number;
      type: "go_to_index";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      type: "clear_history";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      /** An index the last page_state listed, not the one shown. */
      index: number;
      type: "remove_history_entry";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      listening: boolean;
      type: "navigation_listen";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      /** The engine's number for the question, which the answer names. */
      ask: number;
      proceed: boolean;
      type: "navigation_answer";
    }
  | {
      /** The engine's number for the question, which the answer names. */
      ask: number;
      type: "unload_answer";
      unload: boolean;
    }
  | {
      command: EditCommand;
      type: "edit";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      /** replaceMisspelling rather than replace. */
      misspelling: boolean;
      text: string;
      type: "replace";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      find_next: boolean;
      forward: boolean;
      match_case: boolean;
      /** The app's number for the search, from 1. */
      request: number;
      /** Never empty. */
      text: string;
      type: "find_in_page";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      action: StopFindAction;
      type: "stop_find_in_page";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      title: string;
      type: "set_title";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      hidden: boolean;
      type: "set_hidden";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      type: "set_user_agent_fallback";
      user_agent: string;
    }
  | {
      fullscreen: boolean;
      maximized: boolean;
      minimized: boolean;
      type: "set_window_state";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      flash: boolean;
      type: "flash_frame";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      ignore: boolean;
      type: "set_ignore_mouse_events";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      rects: readonly Rect[];
      type: "set_shape";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      /** The popup_menu's number, from 1. */
      popup: number;
      type: "close_popup_menu";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      type: "close_window";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      type: "destroy_window";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      /** Hidden until the user presses Alt. */
      auto_hide: boolean;
      /** The menu as the menu bar draws it, or null for no menu bar. */
      menu: readonly MenuEntry[] | null;
      type: "set_menu_bar";
      /** Whether the menu bar shows. */
      visible: boolean;
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      /** Its entries, at least one. */
      menu: readonly MenuEntry[];
      /** Names this popup in its popup_menu_closed, from 1. */
      popup: number;
      type: "popup_menu";
      /** The window, numbered by the host from 1. */
      window: number;
      /** Where, in CSS pixels from the page's left; with y, or else the last press. */
      x?: number | undefined;
      /** Where, in CSS pixels from the page's top; with x, or else the last press. */
      y?: number | undefined;
    }
  | {
      /** Names the box in its message_box_answered, from 1. */
      box: number;
      box_type: MessageBoxType;
      /** The buttons' labels, 1 to 16. */
      buttons: readonly string[];
      /** The button Escape presses. */
      cancel_id: number;
      /** Whether the checkbox starts checked. */
      checkbox_checked: boolean;
      /** The checkbox's label, or empty for no checkbox. */
      checkbox_label: string;
      /** The button Enter presses, or -1 for none. */
      default_id: number;
      /** The text under the message. */
      detail: string;
      /** The box's main text. */
      message: string;
      /** The box's title. */
      title: string;
      type: "show_message_box";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      /** Its arguments, as the page's structured clone made them JSON. */
      args: readonly unknown[];
      /** The IPC channel. */
      channel: string;
      type: "ipc_send";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      /** The IPC channel. */
      channel: string;
      message: unknown;
      /** The main process's own ports that go with it, each "m" then a number. Left out for none. */
      ports?: readonly string[] | undefined;
      type: "ipc_post";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      data: unknown;
      /** The port: "m" for one the main process made or "r" for the page's, then a number. */
      port: string;
      type: "port_post";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      /** The port: "m" for one the main process made or "r" for the page's, then a number. */
      port: string;
      type: "port_close";
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      /** Names the call in its javascript_result, from 1. */
      call: number;
      /** The script. */
      code: string;
      type: "execute_javascript";
      /** Run it as if the user had acted. */
      user_gesture?: boolean | undefined;
      /** The window, numbered by the host from 1. */
      window: number;
    }
  | {
      /** What the handler threw. Left out when it returned. */
      error?: string | undefined;
      /** The ipc_invoke's or ipc_send_sync's number, from 1. */
      invoke: number;
      result?: unknown | undefined;
      type: "ipc_reply";
    }
  | {
      /** The scheme, without its colon. */
      scheme: string;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "handle_protocol";
    }
  | {
      /** The scheme, without its colon. */
      scheme: string;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "unhandle_protocol";
    }
  | {
      /** The whole body, in base64. */
      body?: string | undefined;
      /** Why the handler failed, instead of a response. */
      error?: string | undefined;
      /** An absolute path whose file is the body. */
      file?: string | undefined;
      /** The response's headers, as [name, value] pairs in order. */
      headers?: readonly (readonly [string, string])[] | undefined;
      /** The protocol_request it answers, from 1. */
      request: number;
      /** The response's status, from 100 to 599. */
      status?: number | undefined;
      /** The body comes in protocol_data lines, then protocol_end. */
      stream?: boolean | undefined;
      type: "protocol_response";
    }
  | {
      /** The piece, in base64. */
      data: string;
      /** The protocol_request it answers, from 1. */
      request: number;
      type: "protocol_data";
    }
  | {
      /** Why it broke off. Left out when complete. */
      error?: string | undefined;
      /** The protocol_request it answers, from 1. */
      request: number;
      type: "protocol_end";
    }
  | {
      /** The events. */
      events: readonly WebRequestEvent[];
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "web_request_listen";
    }
  | {
      /** The web_request's ask, from 1. */
      ask: number;
      /** Cancel the request. */
      cancel?: boolean | undefined;
      /** onBeforeRequest's redirectURL. */
      redirect_url?: string | undefined;
      /** onBeforeSendHeaders's requestHeaders: all of them, replacing the request's. */
      request_headers?: readonly (readonly [string, string])[] | undefined;
      /** onHeadersReceived's responseHeaders, replacing the response's. */
      response_headers?: readonly (readonly [string, string])[] | undefined;
      /** onHeadersReceived's statusLine, an HTTP status line. */
      status_line?: string | undefined;
      type: "web_request_answer";
    }
  | {
      /** Whether the app answers the session's permission requests. */
      handle: boolean;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "permission_handler";
    }
  | {
      /** The permission_request's ask, from 1. */
      ask: number;
      /** Whether to grant it. */
      granted: boolean;
      type: "permission_answer";
    }
  | {
      /** Whether the app answers the session's permission checks. */
      handle: boolean;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "permission_check_handler";
    }
  | {
      embedding_origin: string;
      granted: readonly string[];
      requesting_origin: string;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "permission_check_answers";
    }
  | {
      /** Cancel the download. */
      cancel?: boolean | undefined;
      /** The will_download's download, from 1. */
      download: number;
      /** An absolute path to save it at. */
      path?: string | undefined;
      type: "download_answer";
    }
  | {
      action: DownloadAction;
      /** The download, from 1. */
      download: number;
      type: "download_control";
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      /** Electron's CookiesGetFilter. Left out, it matches every cookie. */
      filter?:
        | {
            /** Only cookies of this domain or one inside it. */
            domain?: string | undefined;
            /** Only HttpOnly cookies, or only others. */
            http_only?: boolean | undefined;
            /** Only cookies of this name. */
            name?: string | undefined;
            /** Only cookies of this path. */
            path?: string | undefined;
            /** Only Secure cookies, or only others. */
            secure?: boolean | undefined;
            /** Only session cookies, or only others. */
            session?: boolean | undefined;
            /** Only cookies a request to this URL would carry. */
            url?: string | undefined;
          }
        | undefined;
      method: "cookies_get";
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      /** Electron's CookiesSetDetails. */
      details: {
        /** Its domain; host-only when left out. */
        domain?: string | undefined;
        /** When it expires, in seconds since the epoch; a session cookie when left out. */
        expiration_date?: number | undefined;
        /** Whether it is HttpOnly. */
        http_only?: boolean | undefined;
        /** Its name: "" when left out. */
        name?: string | undefined;
        /** Its path. */
        path?: string | undefined;
        same_site?: CookieSameSite | undefined;
        /** Whether it is Secure. */
        secure?: boolean | undefined;
        /** The URL the cookie is for. */
        url: string;
        /** Its value: "" when left out. */
        value?: string | undefined;
      };
      method: "cookies_set";
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      method: "cookies_remove";
      /** The cookie's name. */
      name: string;
      /** The URL. */
      url: string;
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      method: "cookies_flush";
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      method: "cookies_watch";
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      method: "clear_storage_data";
      /** Only this origin's, a URL. */
      origin?: string | undefined;
      /** Only these, by Electron's names: cookies, filesystem, indexdb, localstorage, shadercache, websql, serviceworkers, cachestorage. Every one when left out. */
      storages?: readonly string[] | undefined;
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      method: "clear_cache";
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      method: "set_user_agent";
      /** The user agent. */
      user_agent: string;
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      /** Leave the network connections open. */
      avoid_closing_connections?: boolean | undefined;
      /** Only these, by Electron's names. Every type when left out. */
      data_types?: readonly string[] | undefined;
      /** Every origin's but these, as URLs. Never with `origins`. */
      exclude_origins?: readonly string[] | undefined;
      method: "clear_data";
      origin_matching_mode?: OriginMatchingMode | undefined;
      /** Only these origins' data, as URLs. */
      origins?: readonly string[] | undefined;
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      method: "clear_auth_cache";
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      method: "clear_code_caches";
      /** Only these scripts' caches. Every one when left out. */
      urls?: readonly string[] | undefined;
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      cache_usage?: HostCacheUsage | undefined;
      /** The host name. */
      host: string;
      method: "resolve_host";
      query_type?: DnsQueryType | undefined;
      secure_dns_policy?: SecureDnsPolicy | undefined;
      source?: HostResolverSource | undefined;
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      method: "preconnect_sockets";
      /** How many sockets, from 1 to 6. */
      sockets: number;
      /** The URL to connect to. */
      url: string;
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      method: "storage_path";
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      method: "set_code_cache_path";
      /** An absolute path. */
      path: string;
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      method: "clear_shared_dictionary_cache";
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      /** The frame's origin, a URL. */
      frame_origin: string;
      method: "clear_shared_dictionary_cache_for_isolation_key";
      /** Its top-level site, a URL. */
      top_frame_site: string;
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      /** The frame's origin, a URL. */
      frame_origin: string;
      method: "get_shared_dictionary_info";
      /** Its top-level site, a URL. */
      top_frame_site: string;
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      method: "get_shared_dictionary_usage_info";
    }
  | {
      /** Names the call in its session_result, from 1. */
      call: number;
      /** The session, by its Electron partition: "" for the app's own. */
      session: string;
      type: "session_call";
      method: "service_workers_watch";
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      method: "reload_ignoring_cache";
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      /** The style sheet. */
      css: string;
      method: "insert_css";
      /** Whether it is a user style sheet, rather than the author's. */
      user: boolean;
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      /** insertCSS's key. */
      key: string;
      method: "remove_inserted_css";
      /** Whether insertCSS inserted it as a user style sheet. */
      user: boolean;
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      method: "execute_in_isolated_world";
      /** The scripts, in order; never empty. */
      scripts: readonly {
        /** The script. */
        code: string;
        /** Its URL, for stack traces. */
        url?: string | undefined;
      }[];
      /** Whether the scripts run as from a user gesture. */
      user_gesture: boolean;
      /** The world: 0 is the page's, 999 the preload's. */
      world: number;
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      method: "copy_image_at";
      /** Across, in the page's CSS pixels. */
      x: number;
      /** Down, in the page's CSS pixels. */
      y: number;
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      method: "copy_video_frame_at";
      /** Across, in the page's CSS pixels. */
      x: number;
      /** Down, in the page's CSS pixels. */
      y: number;
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      /** How far to move its end. */
      end: number;
      method: "adjust_selection";
      /** How far to move the selection's start. */
      start: number;
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      /** Whether it is on. */
      enabled: boolean;
      method: "set_caret_browsing";
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      method: "set_webrtc_ip_policy";
      policy: WebRtcIpPolicy;
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      /** Whether it ignores it. */
      ignore: boolean;
      method: "set_ignore_input";
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      method: "save_video_frame_at";
      /** Across, in the page's CSS pixels. */
      x: number;
      /** Down, in the page's CSS pixels. */
      y: number;
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      method: "set_image_animation_policy";
      policy: ImageAnimationPolicy;
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      /** The greatest port. */
      max: number;
      method: "set_webrtc_udp_port_range";
      /** The least port. */
      min: number;
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      method: "crash_renderer";
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      method: "printers";
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      /** On webContents.debugger's client, rather than the host members'. */
      debugger?: boolean | undefined;
      /** The DevTools method, such as Page.captureScreenshot. */
      devtools_method: string;
      method: "devtools";
      /** Its parameters. */
      params: Record<string, unknown>;
      /** A target the client attached to; the page when left out. */
      session_id?: string | undefined;
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      method: "debugger_attach";
    }
  | {
      /** Names the call in its page_result, from 1. */
      call: number;
      type: "page_call";
      /** The window. */
      window: number;
      method: "debugger_detach";
    }
  | {
      /** input-event. */
      events: boolean;
      /** before-input-event. */
      keys: boolean;
      /** before-mouse-event. */
      mouse: boolean;
      type: "listen_input";
      /** The window. */
      window: number;
    }
  | {
      /** The before_input's or before_mouse's ask, from 1. */
      ask: number;
      /** Whether a listener prevented it. */
      prevent: boolean;
      type: "input_answer";
      /** The window. */
      window: number;
    }
  | {
      /** The event. */
      event: SyntheticInput;
      type: "send_input_event";
      /** The window. */
      window: number;
    }
  | {
      /** Whether muted. */
      muted: boolean;
      type: "set_audio_muted";
      /** The window. */
      window: number;
    }
  | {
      /** Whether ignored. */
      ignore: boolean;
      type: "set_ignore_menu_shortcuts";
      /** The window. */
      window: number;
    }
  | {
      /** A CSS color, such as #RRGGBBAA or rgba(0, 0, 0, 0). One the engine can't read leaves the color as it was, as Electron does. */
      color: string;
      type: "set_background_color";
      /** The window. */
      window: number;
    }
  | {
      /** The zoom level: 0 is 100%, and each step of 1 zooms by 20% more or less. */
      level: number;
      type: "set_zoom_level";
      /** The window. */
      window: number;
    }
  | {
      type: "enable_preferred_size_mode";
      /** The window. */
      window: number;
    }
  | {
      type: "set_page_user_agent";
      /** The user agent; "" for its session's again. */
      user_agent: string;
      /** The window. */
      window: number;
    }
  | {
      /** Its answer. */
      action: LoginAction;
      /** Its ask, from 1, which its answer names. */
      ask: number;
      /** With sign_in, the password. */
      password?: string | undefined;
      type: "login_answer";
      /** With sign_in, the username. */
      username?: string | undefined;
    }
  | {
      /** Whether the page goes on with the certificate. */
      allow: boolean;
      /** Its ask, from 1, which its answer names. */
      ask: number;
      type: "certificate_answer";
    }
  | {
      /** Its ask, from 1, which its answer names. */
      ask: number;
      /** The index of the one chosen in what the engine offered. Left out for none. */
      certificate?: number | undefined;
      type: "client_certificate_answer";
    };

/** navigationHistory.restore: the history a page opens with and the entry it shows. */
export type History = {
  /** Oldest first; never empty. */
  entries: readonly HistoryEntry[];
  /** The entry the page shows. */
  index: number;
};

/** One entry of a page's history: an address and its title. */
export type HistoryEntry = {
  title: string;
  url: string;
};

/** resolveHost's cacheUsage. */
export type HostCacheUsage = "allowed" | "staleAllowed" | "disallowed";

/** resolveHost's source. */
export type HostResolverSource =
  "any" | "system" | "dns" | "mdns" | "localOnly";

/** setImageAnimationPolicy's policy. */
export type ImageAnimationPolicy = "animate" | "animate_once" | "no_animation";

/** webContents.sendInputEvent's kinds of event. */
export type InputType =
  | "keyDown"
  | "keyUp"
  | "char"
  | "mouseDown"
  | "mouseUp"
  | "mouseMove"
  | "mouseEnter"
  | "mouseLeave"
  | "contextMenu"
  | "mouseWheel";

/** How the app answers a sign-in: with a username and password, by canceling it, or by leaving it to the shell, which asks the user, when no listener took it. */
export type LoginAction = "sign_in" | "cancel" | "default";

/** One entry of a menu the shell draws, with only what it shows. */
export type MenuEntry = {
  /** The keys that press it, as Electron spells an accelerator. Left out for none. */
  accelerator?: string | undefined;
  /** Whether a checkbox or radio entry shows its check. */
  checked: boolean;
  /** Whether it can be pressed. */
  enabled: boolean;
  /** Its icon as a PNG data: URL. Left out for none. */
  icon?: string | undefined;
  /** Names the entry in its menu_clicked, from 1. */
  id: number;
  /** Its text, with Electron's & before an access key. */
  label: string;
  /** A submenu entry's entries, at most 16 submenus deep. Left out for none. */
  submenu?: readonly MenuEntry[] | undefined;
  type: MenuItemType;
  /** Whether it shows. */
  visible: boolean;
};

/** What a menu entry is, as Electron's MenuItem type names it. */
export type MenuItemType =
  "normal" | "separator" | "submenu" | "checkbox" | "radio";

/** The kind of box dialog.showMessageBox asks for, which picks its icon. */
export type MessageBoxType = "none" | "info" | "error" | "question" | "warning";

/** A mouse button, by Electron's name. */
export type MouseButton = "left" | "middle" | "right";

/** Node.js in a window's page, as Electron gives a window that isn't sandboxed: its preload loads through Node's require, in its own world, or in the page's without context isolation. */
export type Node = {
  /** The app's directory, which a page that isn't a file searches for modules from. */
  app_path?: string | undefined;
  /** contextIsolation: the preload runs in a world of its own, not the page's. */
  context_isolation?: boolean | undefined;
  /** The main process's environment, which the page's process.env is. Left out for none. */
  env?: Record<string, string> | undefined;
  /** nodeIntegration: Node's require and globals in the page's own world too. Electron gives them only without context isolation. */
  integration?: boolean | undefined;
  /** The preloads' files, absolute, for Node's require, in the order they run: the session's, then the window's. Left out for none. */
  preloads?: readonly string[] | undefined;
};

/** clearData's originMatchingMode. */
export type OriginMatchingMode =
  "third-parties-included" | "origin-in-all-contexts";

/** A rectangle of a window's page, in its CSS pixels from its top left. */
export type Rect = {
  height: number;
  width: number;
  x: number;
  y: number;
};

/** resolveHost's secureDnsPolicy. */
export type SecureDnsPolicy = "allow" | "disable";

/** What webContents.stopFindInPage does with the match it found. */
export type StopFindAction =
  "clear_selection" | "keep_selection" | "activate_selection";

/** webContents.sendInputEvent's event. What a kind of event does not have is left out. */
export type SyntheticInput = {
  /** A mouse event's button. Left out, a mouseDown's and mouseUp's is left, and the rest have none. */
  button?: MouseButton | undefined;
  /** Whether a mouseWheel may scroll. Left out, it may. */
  can_scroll?: boolean | undefined;
  /** A mouse event's clicks. Left out, 1. */
  click_count?: number | undefined;
  /** A mouseWheel's sideways scroll. */
  delta_x?: number | undefined;
  /** A mouseWheel's scroll. */
  delta_y?: number | undefined;
  /** Where on the screen. Left out, x. */
  global_x?: number | undefined;
  /** Where on the screen. Left out, y. */
  global_y?: number | undefined;
  /** Whether a mouseWheel's deltas are pixels. */
  has_precise_scrolling_deltas?: boolean | undefined;
  /** A key's, as an accelerator names it: "a", "Enter", "F5", "Space". A key needs it. */
  key_code?: string | undefined;
  /** shift, control, ctrl, alt, meta, command, cmd, iskeypad, isautorepeat, leftbuttondown, middlebuttondown, rightbuttondown, capslock, numlock, left or right, in any case. */
  modifiers?: readonly string[] | undefined;
  /** A mouse event's movement. */
  movement_x?: number | undefined;
  /** A mouse event's movement. */
  movement_y?: number | undefined;
  /** Its kind. */
  type: InputType;
  /** A mouseWheel's sideways notches. */
  wheel_ticks_x?: number | undefined;
  /** A mouseWheel's notches. */
  wheel_ticks_y?: number | undefined;
  /** Where in the page. */
  x?: number | undefined;
  /** Where in the page. */
  y?: number | undefined;
};

/** Where a window holds one of its views, in CSS pixels from the top left of the window's page, as the app asked: the shell lays the view out there or elsewhere. */
export type ViewPlacement = {
  height: number;
  hidden?: boolean | undefined;
  width: number;
  /** The view's number. */
  window: number;
  x: number;
  y: number;
};

/** A session.webRequest event, in the order a request meets them. */
export type WebRequestEvent =
  | "before_request"
  | "before_send_headers"
  | "send_headers"
  | "headers_received"
  | "response_started"
  | "before_redirect"
  | "completed"
  | "error_occurred";

/** setWebRTCIPHandlingPolicy's policy. */
export type WebRtcIpPolicy =
  | "default"
  | "default_public_interface_only"
  | "default_public_and_private_interfaces"
  | "disable_non_proxied_udp";

/** Whether the app's setWindowOpenHandler lets a page's new window open. */
export type WindowOpenAction = "allow" | "deny";
