// Generated from `platform/app-runtimes/host/wire/app-host.schema.json` by
// `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change
// `platform/app-runtimes/host/src/lib.rs`, write its schema afresh (see
// `tests/app_host_schema.rs` there) and run `bun run generate` in
// `platform/sdk/core`.
//
// What an app asks `domicile-app-host`, as the host reads it. Types only:
// the host checks each request.

/**
 * How a profile's pages block ads and trackers. See
 * [`Protections::block_ads_and_trackers`].
 */
export type AdBlocking = "standard" | "strict" | "off";

/**
 * A request from the app. Its `id`, which the reply carries, is the
 * message's, beside it.
 */
export type AppRequest =
  | {
      type: "read";
    }
  | {
      file: Target;
      text: string;
      type: "write";
    }
  | {
      type: "site_permissions";
    }
  | {
      site: SitePermission;
      type: "set_site_permission";
    }
  | {
      type: "site_privacy";
    }
  | {
      change: SitePrivacyChange;
      type: "set_site_privacy";
    }
  | {
      type: "config_overrides";
    }
  | {
      path: readonly ConfigKey[];
      type: "set_config_override";
      value: string;
    }
  | {
      paths: readonly (readonly ConfigKey[])[];
      type: "reset_config_overrides";
    }
  | {
      directory: string;
      type: "load_unpacked";
    }
  | {
      extension: string;
      type: "uninstall_extension";
    }
  | {
      type: "config_extensions";
    }
  | {
      type: "choose_folder";
    }
  | {
      type: "media_devices";
    }
  | {
      device: string;
      kind: MediaKind;
      type: "set_media_device";
    }
  | {
      type: "extensions";
    }
  | {
      enabled: boolean;
      extension: string;
      profile?: string | null | undefined;
      type: "set_extension_enabled";
    }
  | {
      type: "browser_profiles";
    }
  | {
      profile: string;
      site: string;
      type: "pin_browser_site";
    }
  | {
      extension: string;
      settings: ExtensionSettings;
      type: "configure_extension";
    }
  | {
      type: "open_url";
      url: string;
    }
  | (HistoryQuery & {
      type: "history";
    })
  | {
      type: "visits";
      url: string;
    }
  | {
      type: "delete_history";
      visits: readonly number[];
    }
  | (BrowsingData & {
      type: "clear_browsing_data";
    })
  | {
      type: "site_data";
    }
  | {
      host: string;
      type: "clear_site_data";
    }
  | {
      type: "monitors";
    }
  | {
      type: "agents";
    }
  | {
      session: number;
      type: "stop_agent";
    }
  | {
      agent: string;
      type: "forget_agent";
    }
  | {
      type: "web_agents";
    }
  | {
      type: "detailed_logging";
    }
  | {
      on: boolean;
      type: "set_detailed_logging";
    }
  | {
      redact: boolean;
      type: "export_logs";
    }
  | {
      type: "open_downloads";
    }
  | {
      client: string;
      type: "sign_out_web_agent";
    }
  | {
      type: "retry_web_agents";
    };

/** Which browsing data to clear. */
export type BrowsingData = {
  /** The origins to clear, or none for every origin. */
  origins?: readonly string[] | null | undefined;
  /** The earliest time to clear from. */
  since: number;
  /** The kinds of data, such as `cookies`, which the engine checks. */
  types: readonly string[];
};

/**
 * One step from the top of the config down to a value: a key, or an index
 * into a list.
 */
export type ConfigKey = number | string;

/**
 * One extension's chrome://extensions settings, in
 * [`HostMessage::Extensions`]. Each is left as the user set it when absent.
 */
export type ExtensionSettings = {
  /** Runs on `file://` pages. */
  file_access?: boolean | null | undefined;
  /** Which sites it runs on. */
  site_access?: SiteAccess | null | undefined;
  /** May use `chrome.userScripts`. */
  user_scripts?: boolean | null | undefined;
};

/**
 * A history search: rows whose URL or title has `text`, last visited before
 * `end_time`, newest first.
 */
export type HistoryQuery = {
  end_time: number;
  max_results: number;
  text: string;
};

/** Which list a device is in. */
export type MediaKind = "camera" | "microphone";

/** A permission a site can be granted. */
export type Permission =
  | "camera"
  | "microphone"
  | "location"
  | "notifications"
  | "clipboard"
  | "midi"
  | "window-management"
  | "local-fonts"
  | "idle-detection"
  | "automatic-downloads";

/**
 * What a site gets when it asks. Setting a permission's default removes the
 * site's own setting.
 */
export type Setting = "ask" | "allow" | "block";

/**
 * Which sites an extension runs on: a mode, or only the hosts listed (each
 * also as `*.host` for its subdomains).
 */
export type SiteAccess = SiteAccessMode | readonly string[];

/** [`SiteAccess`] other than a list of sites. */
export type SiteAccessMode = "on_click" | "all_sites";

/** One permission one site has a stored setting for. */
export type SitePermission = {
  /** The site's origin, such as `https://meet.example`. */
  origin: string;
  permission: Permission;
  setting: Setting;
};

/**
 * A change to one site in one browser profile. Whatever it leaves out is
 * left as it is; a `None` value goes back to the profile's.
 */
export type SitePrivacyChange = {
  /**
   * Unset leaves the site's ad blocking; `Some(None)` goes back to the
   * profile's.
   */
  block_ads_and_trackers?: AdBlocking | null | undefined;
  profile: string;
  protections?:
    | {
        block_popups?: boolean | null | undefined;
        hide_cookie_banners?: boolean | null | undefined;
        hide_device_details?: boolean | null | undefined;
        remove_tracking_from_links?: boolean | null | undefined;
      }
    | undefined;
  site: string;
};

/** Which file a write replaces. */
export type Target = "config" | "shell";
