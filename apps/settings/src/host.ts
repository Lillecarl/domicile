// `domicile-app-host`, the process the app runs, as Settings uses it: the
// desktop's config and shell files, its site permissions and site data, the
// extensions it loads, configures and uninstalls, and its cameras and microphones. Every reply is
// parsed. The protocol is `domicile_app_host`'s.

import type { AppReply } from "@domicile-desktop/app-host-client";
import { spawnedAppHost } from "@domicile-desktop/app-host-client";
import type {
  MediaKind,
  Permission,
  Setting,
  SitePermission,
  SitePrivacyChange,
  Target,
} from "@domicile-desktop/app-host-client/wire-types";
import type { Processes } from "@domicile-desktop/sdk/desktop/processes";

import type { ConfigPath } from "./config-document";

/** Logs Save logs wrote. */
export type ExportedLogs = {
  /** The file. */
  path: string;
  /** What could not be hidden, and why, if anything. */
  unhidden: string | undefined;
};

/** A reply of type `Type`. */
type Reply<Type extends AppReply["type"]> = Extract<AppReply, { type: Type }>;

export const PERMISSIONS = [
  "camera",
  "microphone",
  "location",
  "notifications",
  "clipboard",
  "midi",
  "window-management",
  "local-fonts",
  "idle-detection",
  "automatic-downloads",
] as const satisfies readonly Permission[];

export type { Permission, SitePermission, SitePrivacyChange, Target };

export const SETTINGS = [
  "ask",
  "allow",
  "block",
] as const satisfies readonly Setting[];

export type { Setting };

/** A file the app edits. */
export type HostFile = NonNullable<Reply<"files">["config"]>;

/**
 * A temporary change to the config: `value` in place of what the config has
 * at `path`, `written`, until the desktop stops. `null` is the setting's
 * default, or where the config has nothing.
 */
export type ConfigOverride = {
  path: (string | number)[];
  value: unknown;
  written: unknown;
};

/** Every permission's default and every site's own setting. */
export type SiteSettings = {
  defaults: Record<Permission, Setting>;
  sites: SitePermission[];
};

/**
 * The protections a site turns on or off of its own, beside its ad blocking,
 * each by the config key it overrides.
 */
export const SITE_PROTECTIONS = [
  "block_popups",
  "hide_device_details",
  "remove_tracking_from_links",
  "hide_cookie_banners",
] as const satisfies readonly (keyof SitePrivacy["protections"])[];

/** One of {@link SITE_PROTECTIONS}. */
export type SiteProtection = (typeof SITE_PROTECTIONS)[number];

/**
 * A site with its own ad blocking or protections in a browser profile, as the
 * shield in a browser window keeps them: `block_ads_and_trackers` is
 * `undefined` for a site with only protections of its own. See
 * `docs/architecture/AD-BLOCKING.md`.
 */
export type SitePrivacy = Reply<"site_privacy">["sites"][number];

/** What one host stores: its cookies, and its bytes on disk of every kind. */
export type SiteData = Reply<"site_data">["sites"][number];

/** What an agent reaches: the whole desk, or these windows. */
export type AgentReach =
  Reply<"agents">["agents"]["connected"][number]["reach"];

/**
 * The agents in now, each by its session, and those let reach the whole
 * desk without asking, most recently used first.
 */
export type KnownAgents = {
  connected: Reply<"agents">["agents"]["connected"];
  remembered: { agent: string; lastUsedMs: number }[];
};

/**
 * Agents on the web: how the desk's relay address is doing, `undefined`
 * until `domicile mcp --relay` first runs, and the agents signed in, most
 * recently used first.
 */
export type WebAgents = {
  signedIn: { client: string; lastUsedMs: number; name: string }[];
  status: Reply<"web_agents">["status"];
};

/** A camera or microphone. */
export type MediaDevice = Reply<"media_devices">["cameras"][number];

/**
 * Each kind's devices, most preferred first. A site that names no device gets
 * the first.
 */
export type MediaDevices = Omit<Reply<"media_devices">, "type">;

/**
 * A lit monitor: every name a profile's `display` can match it by, and whether
 * it is in HDR. `unsupported` when its panel or connector can't show HDR.
 */
export type Monitor = Reply<"monitors">["monitors"][number];

/**
 * An extension's chrome://extensions settings, spelled as the config's
 * `extensions.settings`: whether it runs on local files, may run user
 * scripts, and which sites it runs on. A listed extension
 * has each it can use; a change names only those that change.
 */
export type ExtensionSettings = Partial<
  Reply<"extensions">["extensions"][number]["settings"]
>;

/** An extension in the browser windows' profile. */
export type InstalledExtension = {
  description: string;
  enabled: boolean;
  icon: string | undefined;
  id: string;
  name: string;
  optionsUrl: string | undefined;
  settings: ExtensionSettings;
  version: string;
};

/**
 * One extension's switch in a browser profile. `locked` when the config
 * switches it, so only the config changes it.
 */
export type ProfileExtension = BrowserProfile["extensions"][number];

/** A browser profile, as the desktop runs it. */
export type BrowserProfile = Reply<"browser_profiles">["profiles"][number];

/**
 * A site that opens in a profile other than the default. `pinned` when the
 * user chose it, from a browser window or Settings; otherwise the config
 * lists it.
 */
export type BrowserSite = Reply<"browser_profiles">["sites"][number];

/** Every browser profile, and where each listed site opens. */
export type BrowserProfiles = {
  /** Where a link opens when no site names a profile. */
  defaultProfile: string;
  /** Where a private window opens when nothing names a profile. */
  defaultPrivateProfile: string;
  profiles: BrowserProfile[];
  sites: BrowserSite[];
};

export type { MediaKind };

/**
 * The files the desktop runs: its config (none when it runs the defaults),
 * the JSON a module config evaluated to, the shell's source (none for a
 * package) and the options it declares (none when it declares none).
 */
export type SettingsFiles = Omit<Reply<"files">, "type">;

/** What the app asks of the desktop. */
export type SettingsHost = {
  read: () => Promise<SettingsFiles>;
  /** Replaces a file. The host refuses a read-only file and a bad config. */
  write: (file: Target, text: string) => Promise<void>;
  sitePermissions: () => Promise<SiteSettings>;
  /** Stores a site's setting; a permission's default removes it. */
  setSitePermission: (site: SitePermission) => Promise<void>;
  /** Every browser profile's sites with their own ad blocking. */
  sitePrivacy: () => Promise<SitePrivacy[]>;
  /** Sets a site's ad blocking in a profile, or clears it with `null`. */
  setSitePrivacy: (change: SitePrivacyChange) => Promise<void>;
  /** Every host that stores data in browser windows' profile. */
  siteData: () => Promise<SiteData[]>;
  /** Removes everything `host` stores. */
  clearSiteData: (host: string) => Promise<void>;
  /**
   * Loads the unpacked extension in `directory`, absolute or under `~`, and
   * resolves with its id. It stays until uninstalled.
   */
  loadUnpacked: (directory: string) => Promise<string>;
  /**
   * Shows the desktop's folder picker. Resolves with the folder's absolute
   * path, or `undefined` if the user canceled.
   */
  chooseFolder: () => Promise<string | undefined>;
  /** Uninstalls an extension the config did not install. */
  uninstallExtension: (id: string) => Promise<void>;
  /** The ids of the extensions the config installed, which only it removes. */
  configExtensions: () => Promise<string[]>;
  /** Every extension in the browser windows' profile. */
  extensions: () => Promise<InstalledExtension[]>;
  /**
   * Switches an extension on or off: in every profile, or in `profile` alone.
   * The engine refuses a switch the config sets.
   */
  setExtensionEnabled: (
    id: string,
    enabled: boolean,
    profile?: string,
  ) => Promise<void>;
  /** The browser profiles the desktop runs, and where each listed site opens. */
  browserProfiles: () => Promise<BrowserProfiles>;
  /**
   * Opens `site` in `profile` from now on; the default profile unpins it. The
   * engine refuses a site the config lists.
   */
  pinBrowserSite: (site: string, profile: string) => Promise<void>;
  /** Changes each of `settings` that is set; the engine refuses one `id` cannot use. */
  configureExtension: (
    id: string,
    settings: ExtensionSettings,
  ) => Promise<void>;
  /** Opens `url` in a browser window. */
  openUrl: (url: string) => Promise<void>;
  mediaDevices: () => Promise<MediaDevices>;
  /** The lit monitors. */
  monitors: () => Promise<Monitor[]>;
  /** The temporary changes to the config, in the order they were made. */
  configOverrides: () => Promise<ConfigOverride[]>;
  /**
   * Lays `value` over the config at `path` until the desktop stops;
   * `undefined` takes the setting back to its default. Resolves with the
   * temporary changes after it. The desktop refuses a value the config would.
   */
  setConfigOverride: (
    path: ConfigPath,
    value: unknown,
  ) => Promise<ConfigOverride[]>;
  /** Ends the temporary changes at or under each of `paths`. */
  resetConfigOverrides: (
    paths: readonly ConfigPath[],
  ) => Promise<ConfigOverride[]>;
  /** Gives device `id` to sites that ask for a `kind` without naming one. */
  setMediaDevice: (kind: MediaKind, id: string) => Promise<void>;
  /** The agents in now, and those remembered. */
  agents: () => Promise<KnownAgents>;
  /** Ends agent session `session`, as the bar's Stop does. */
  stopAgent: (session: number) => Promise<void>;
  /** Makes remembered agent `agent` ask again next time. */
  forgetAgent: (agent: string) => Promise<void>;
  /** Agents on the web: the relay address, and who is signed in. */
  webAgents: () => Promise<WebAgents>;
  /** Signs agent `client` on the web out, so the user must allow it again. */
  signOutWebAgent: (client: string) => Promise<void>;
  /** Has the desk try for its certificate again now, not when it would. */
  retryWebAgents: () => Promise<void>;
  /** Whether the desktop logs everything at debug, until it restarts. */
  detailedLogging: () => Promise<boolean>;
  /** Turns detailed logging on, or back to the starting levels. */
  setDetailedLogging: (on: boolean) => Promise<boolean>;
  /**
   * Saves the desktop's logs to Downloads, hiding web addresses and window
   * titles if `redact`.
   */
  exportLogs: (redact: boolean) => Promise<ExportedLogs>;
  /** Opens the Downloads folder Save logs writes to. */
  openDownloads: () => Promise<void>;
  /** Calls `listener` when a file changes on disk. Returns an unsubscribe. */
  onChange: (listener: () => void) => () => void;
};

/**
 * The host as a process the app spawns, speaking framed JSON on its stdin and
 * stdout. It starts on the first request, and again after it ends.
 */
export const spawnedHost = (
  processes: Pick<Processes, "spawn">,
): SettingsHost => {
  const changes = new Set<() => void>();
  const { ask, start } = spawnedAppHost({
    onEvent: () => {
      for (const listener of changes) {
        listener();
      }
    },
    processes,
  });

  return {
    agents: async () => {
      const { agents } = await ask({ type: "agents" }, "agents");
      return {
        connected: agents.connected,
        remembered: agents.remembered.map(({ agent, last_used_ms }) => ({
          agent,
          lastUsedMs: last_used_ms,
        })),
      };
    },
    browserProfiles: async () => {
      const reply = await ask({ type: "browser_profiles" }, "browser_profiles");
      return {
        defaultPrivateProfile: reply.default_private_profile,
        defaultProfile: reply.default_profile,
        profiles: reply.profiles,
        sites: reply.sites,
      };
    },
    chooseFolder: async () => {
      const reply = await ask({ type: "choose_folder" }, "folder");
      return reply.path;
    },
    clearSiteData: async (host) => {
      await ask({ host, type: "clear_site_data" }, "cleared");
    },
    configExtensions: async () => {
      const reply = await ask(
        { type: "config_extensions" },
        "config_extensions",
      );
      return reply.ids;
    },
    configOverrides: async () =>
      overridesOf(await ask({ type: "config_overrides" }, "config_overrides")),
    configureExtension: async (extension, settings) => {
      await ask(
        {
          extension,
          settings,
          type: "configure_extension",
        },
        "stored",
      );
    },
    detailedLogging: async () => {
      const reply = await ask({ type: "detailed_logging" }, "detailed_logging");
      return reply.on;
    },
    exportLogs: async (redact) => {
      const reply = await ask({ redact, type: "export_logs" }, "exported_logs");
      return { path: reply.path, unhidden: reply.unhidden };
    },
    extensions: async () => {
      const reply = await ask({ type: "extensions" }, "extensions");
      return reply.extensions.map(
        ({
          description,
          enabled,
          icon,
          id,
          name,
          options_url,
          settings,
          version,
        }) => ({
          description,
          enabled,
          icon,
          id,
          name,
          optionsUrl: options_url,
          settings,
          version,
        }),
      );
    },
    forgetAgent: async (agent) => {
      await ask({ agent, type: "forget_agent" }, "done");
    },
    loadUnpacked: async (directory) => {
      const reply = await ask(
        { directory, type: "load_unpacked" },
        "loaded_unpacked",
      );
      return reply.extension;
    },
    mediaDevices: async () => {
      const reply = await ask({ type: "media_devices" }, "media_devices");
      return { cameras: reply.cameras, microphones: reply.microphones };
    },
    monitors: async () => {
      const reply = await ask({ type: "monitors" }, "monitors");
      return reply.monitors;
    },
    onChange: (listener) => {
      changes.add(listener);
      start();
      return () => {
        changes.delete(listener);
      };
    },
    openDownloads: async () => {
      await ask({ type: "open_downloads" }, "opened");
    },
    openUrl: async (url) => {
      await ask({ type: "open_url", url }, "opened");
    },
    pinBrowserSite: async (site, profile) => {
      await ask({ profile, site, type: "pin_browser_site" }, "stored");
    },
    read: async () => {
      const { config, evaluated, options, shell } = await ask(
        { type: "read" },
        "files",
      );
      return { config, evaluated, options, shell };
    },
    resetConfigOverrides: async (paths) =>
      overridesOf(
        await ask(
          { paths, type: "reset_config_overrides" },
          "config_overrides",
        ),
      ),
    retryWebAgents: async () => {
      await ask({ type: "retry_web_agents" }, "done");
    },
    setConfigOverride: async (path, value) =>
      overridesOf(
        await ask(
          {
            path,
            type: "set_config_override",
            value: JSON.stringify(value ?? null),
          },
          "config_overrides",
        ),
      ),
    setDetailedLogging: async (on) => {
      const reply = await ask(
        { on, type: "set_detailed_logging" },
        "detailed_logging",
      );
      return reply.on;
    },
    setExtensionEnabled: async (extension, enabled, profile) => {
      await ask(
        {
          enabled,
          extension,
          ...(profile === undefined ? {} : { profile }),
          type: "set_extension_enabled",
        },
        "stored",
      );
    },
    setMediaDevice: async (kind, device) => {
      await ask({ device, kind, type: "set_media_device" }, "stored");
    },
    setSitePermission: async (site) => {
      await ask({ site, type: "set_site_permission" }, "stored");
    },
    setSitePrivacy: async (change) => {
      await ask({ change, type: "set_site_privacy" }, "stored");
    },
    signOutWebAgent: async (client) => {
      await ask({ client, type: "sign_out_web_agent" }, "done");
    },
    siteData: async () => {
      const reply = await ask({ type: "site_data" }, "site_data");
      return reply.sites;
    },
    sitePermissions: async () => {
      const reply = await ask({ type: "site_permissions" }, "site_permissions");
      return { defaults: everyDefault(reply.defaults), sites: reply.sites };
    },
    sitePrivacy: async () => {
      const reply = await ask({ type: "site_privacy" }, "site_privacy");
      return reply.sites;
    },
    stopAgent: async (session) => {
      await ask({ session, type: "stop_agent" }, "done");
    },
    uninstallExtension: async (extension) => {
      await ask({ extension, type: "uninstall_extension" }, "uninstalled");
    },
    webAgents: async () => {
      const { signed_in, status } = await ask(
        { type: "web_agents" },
        "web_agents",
      );
      return {
        signedIn: signed_in.map(({ client, last_used_ms, name }) => ({
          client,
          lastUsedMs: last_used_ms,
          name,
        })),
        status,
      };
    },
    write: async (file, text) => {
      await ask({ file, text, type: "write" }, "written");
    },
  };
};

/** The overrides in `reply`, each value read from its JSON. */
const overridesOf = (reply: Reply<"config_overrides">): ConfigOverride[] =>
  reply.overrides.map(({ path, value, written }) => ({
    path,
    value: JSON.parse(value),
    written: JSON.parse(written),
  }));

/**
 * `defaults` with every permission's. The engine sends each, so one missing
 * is its bug, and fails here rather than showing a setting it did not send.
 */
const everyDefault = (
  defaults: Reply<"site_permissions">["defaults"],
): Record<Permission, Setting> =>
  Object.fromEntries(
    PERMISSIONS.map((permission) => {
      const setting = defaults[permission];
      if (setting === undefined) {
        throw new Error(`the desktop sent no default for ${permission}`);
      } else {
        return [permission, setting];
      }
    }),
  ) as Record<Permission, Setting>;
