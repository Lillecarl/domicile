// Generated from `config.schema.json` by `codegen/generate-config.ts`. Do not
// edit. Change `platform/core/config` and run `bun run generate` in
// `platform/sdk/core`.
//
// The config's Zod schema: it reads a config as the compositor does, filling
// in every default and refusing every key the compositor refuses.

import { z } from "zod";

/** How movement speed affects pointer acceleration. */
export const accelProfileSchema = z.enum(["adaptive", "flat"]);

/** An sRGB color, written `"#rrggbb"`. */
export const accentColorSchema = z
  .string()
  .regex(new RegExp("^#[0-9a-fA-F]{6}$"));

/**
 * What a screen reader, such as Orca, may do. See
 * `docs/SHELL-CONFIG.md#accessibility`.
 */
export const accessibilityConfigSchema = z.strictObject({
  screen_reader_keys: z.boolean().prefault(false),
});

/**
 * How a profile's pages block ads and trackers. See
 * [`Protections::block_ads_and_trackers`].
 */
export const adBlockingSchema = z.enum(["standard", "strict", "off"]);

/**
 * Agents that drive the desktop, such as Claude Code. See
 * `docs/AGENTS.md`.
 */
export const agentsConfigSchema = z.strictObject({
  debugging: z.boolean().prefault(false),
  web: z.boolean().prefault(false),
});

/**
 * What a browser profile keeps sites from learning about you. See
 * [`BrowserProfile::protections`].
 */
export const protectionsSchema = z.strictObject({
  block_ads_and_trackers: adBlockingSchema
    .nullish()
    .transform((value) => value ?? undefined),
  block_popups: z.boolean().prefault(true),
  block_third_party_cookies: z.boolean().prefault(true),
  global_privacy_control: z.boolean().prefault(true),
  hide_cookie_banners: z.boolean().prefault(true),
  hide_device_details: z.boolean().prefault(true),
  hide_local_ip_address: z.boolean().prefault(true),
  remove_tracking_from_links: z.boolean().prefault(true),
});

/** One browser profile. See [`BrowserConfig::profiles`]. */
export const browserProfileSchema = z.strictObject({
  color: accentColorSchema,
  extensions: z
    .array(z.string())
    .nullish()
    .transform((value) => value ?? undefined),
  name: z.string(),
  private: z.boolean().prefault(false),
  protections: protectionsSchema.prefault({
    block_ads_and_trackers: null,
    block_popups: true,
    block_third_party_cookies: true,
    global_privacy_control: true,
    hide_cookie_banners: true,
    hide_device_details: true,
    hide_local_ip_address: true,
    remove_tracking_from_links: true,
  }),
});

/**
 * Browser profiles: sets of sign-ins, site data and extensions, and the
 * sites each opens. See `docs/architecture/BROWSER-PROFILES.md`.
 */
export const browserConfigSchema = z.strictObject({
  block_in_electron_apps: z.boolean().prefault(false),
  block_lists: z
    .array(z.string())
    .prefault([
      "https://easylist.to/easylist/easylist.txt",
      "https://easylist.to/easylist/easyprivacy.txt",
      "https://ublockorigin.github.io/uAssets/filters/filters.txt",
      "https://ublockorigin.github.io/uAssets/filters/badware.txt",
      "https://ublockorigin.github.io/uAssets/filters/privacy.txt",
      "https://ublockorigin.github.io/uAssets/filters/quick-fixes.txt",
      "https://ublockorigin.github.io/uAssets/filters/unbreak.txt",
      "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext#hosts-only",
    ]),
  block_rules: z.array(z.string()).prefault([]),
  cookie_banner_lists: z
    .array(z.string())
    .prefault([
      "https://secure.fanboy.co.nz/fanboy-cookiemonster.txt",
      "https://ublockorigin.github.io/uAssets/filters/annoyances-cookies.txt",
    ]),
  default_private_profile: z.string().prefault("private"),
  default_profile: z.string().prefault("default"),
  order: z.array(z.string()).prefault([]),
  profiles: z.record(z.string(), browserProfileSchema).prefault({
    default: {
      color: "#0f766e",
      extensions: null,
      name: "Default",
      private: false,
      protections: {
        block_ads_and_trackers: null,
        block_popups: true,
        block_third_party_cookies: true,
        global_privacy_control: true,
        hide_cookie_banners: true,
        hide_device_details: true,
        hide_local_ip_address: true,
        remove_tracking_from_links: true,
      },
    },
    private: {
      color: "#a78bfa",
      extensions: null,
      name: "Private",
      private: true,
      protections: {
        block_ads_and_trackers: null,
        block_popups: true,
        block_third_party_cookies: true,
        global_privacy_control: true,
        hide_cookie_banners: true,
        hide_device_details: true,
        hide_local_ip_address: true,
        remove_tracking_from_links: true,
      },
    },
  }),
  scriptlet_resources: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  sites: z.record(z.string(), z.string()).prefault({}),
});

/** Buttons assigned to one-, two- and three-finger taps. */
export const buttonMapSchema = z.enum(["lrm", "lmr"]);

/** How a touchpad's physical button chooses a mouse button. */
export const clickMethodSchema = z.enum([
  "default",
  "clickfinger",
  "button_areas",
]);

/** How strongly clients set text and edges apart from their background. */
export const contrastSchema = z.enum(["normal", "high"]);

/** A cursor theme's directory name for each mode. */
export const perModeCursorThemesSchema = z.strictObject({
  dark: z.string(),
  light: z.string(),
});

/**
 * An XCursor theme's directory name, such as `Adwaita`, for both modes or
 * for each.
 */
export const cursorThemeNameSchema = z.union([
  z.string(),
  perModeCursorThemesSchema,
]);

/** How typing suppression selects touchpads and handles contacts. */
export const disableWhileTypingSchema = z.enum([
  "enabled",
  "disabled",
  "internal",
  "libinput",
]);

/**
 * One display, described in the config rather than discovered.
 *
 * A nested compositor has no monitors to enumerate. Each display becomes a
 * `wl_output` and a region of the chrome page, which the shell addresses by
 * `name`. `position` and `size` are logical units.
 */
export const displayConfigSchema = z.strictObject({
  name: z.string(),
  position: z
    .tuple([
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
    ])
    .prefault([0, 0]),
  scale: z.number().int().min(1).max(4_294_967_295).prefault(1),
  size: z.tuple([
    z.number().int().min(1).max(4_294_967_295),
    z.number().int().min(1).max(4_294_967_295),
  ]),
});

/**
 * How a monitor is rotated, in the config file and on the wire.
 *
 * Matches the `wl_output.transform` rotations, which count counterclockwise:
 * `rotate-90` turns content a quarter counterclockwise, for a panel turned a
 * quarter clockwise. kanshi and sway use the same numbers. Rotations only;
 * nothing needs flips.
 *
 * Renamed per variant because serde's kebab-case would write `rotate270`.
 */
export const displayTransformSchema = z.enum([
  "normal",
  "rotate-90",
  "rotate-180",
  "rotate-270",
]);

/**
 * One display of a profile: which monitor, and what to do with it.
 *
 * Every field but `display` defaults to leaving the monitor as it is.
 */
export const displayPlacementSchema = z.strictObject({
  adaptive_sync: z.boolean().prefault(false),
  display: z.string(),
  enabled: z.boolean().prefault(true),
  hdr: z.boolean().prefault(false),
  mode: z
    .tuple([
      z.number().int().min(1).max(4_294_967_295),
      z.number().int().min(1).max(4_294_967_295),
    ])
    .nullish()
    .transform((value) => value ?? undefined),
  position: z
    .tuple([
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
    ])
    .nullish()
    .transform((value) => value ?? undefined),
  refresh: z
    .number()
    .gt(0)
    .max(2_147_483.647)
    .nullish()
    .transform((value) => value ?? undefined),
  scale: z.number().gt(0).prefault(1),
  sdr_white: z
    .number()
    .int()
    .min(1)
    .max(10_000)
    .nullish()
    .transform((value) => value ?? undefined),
  transform: displayTransformSchema.prefault("normal"),
});

/**
 * Installed Electron apps that run on the desktop's engine instead of the
 * Electron they ship. See `docs/architecture/ELECTRON-APPS.md`.
 */
export const electronConfigSchema = z.strictObject({
  apps: z.array(z.string()).prefault([]),
});

/** [`SiteAccess`] other than a list of hosts. */
export const siteAccessModeSchema = z.enum(["on_click", "all_sites"]);

/**
 * Which sites an extension runs on: `"on_click"`, `"all_sites"`, or a list
 * of hosts, each also as `*.host` for its subdomains.
 */
export const siteAccessSchema = z.union([
  siteAccessModeSchema,
  z.array(z.string()),
]);

/** One extension's settings. See [`ExtensionsConfig::settings`]. */
export const extensionSettingsSchema = z.strictObject({
  commands: z.record(z.string(), z.string()).prefault({}),
  file_access: z
    .boolean()
    .nullish()
    .transform((value) => value ?? undefined),
  site_access: siteAccessSchema
    .nullish()
    .transform((value) => value ?? undefined),
  user_scripts: z
    .boolean()
    .nullish()
    .transform((value) => value ?? undefined),
});

/**
 * Chrome extensions the engine installs into the browser windows' profile.
 * See `docs/architecture/EXTENSIONS.md`.
 *
 * Listing an extension is consent: there is no install prompt. Removing one
 * from the list uninstalls it.
 */
export const extensionsConfigSchema = z.strictObject({
  settings: z.record(z.string(), extensionSettingsSchema).prefault({}),
  unpacked: z.array(z.string()).prefault([]),
  web_store: z.array(z.string()).prefault([]),
});

/**
 * The paths the file index leaves out, and everything under them.
 *
 * Patterns follow gitignore's rules:
 * - Each is a glob over a path relative to the home. `*` stops at `/`; `**`
 *   does not.
 * - A pattern starting with `!` takes a path back.
 * - The last matching pattern wins.
 * - An omitted directory is not walked, so nothing under it can be taken
 *   back.
 *
 * The default is `**\/.*`, which omits hidden paths. A configured list
 * replaces the default.
 */
export const filesOmitSchema = z.array(z.string());

/** What the file index is built from. */
export const filesConfigSchema = z.strictObject({
  omit: filesOmitSchema.prefault(["**/.*"]),
});

/**
 * When an idle desktop turns its screens off, and when it locks.
 *
 * Absent means neither, and that is the default: a blank screen looks like a
 * crash, so a shell must opt in. The two timeouts run on separate clocks
 * from the same input and inhibitors, so either may be the shorter. See
 * `docs/IDLE.md`.
 *
 * The unit is in the key name because a generator writes this file.
 */
export const idleConfigSchema = z.strictObject({
  blank_after_seconds: z
    .number()
    .int()
    .min(1)
    .nullish()
    .transform((value) => value ?? undefined),
  ignore_pointer_motion: z.boolean().prefault(false),
  lock_after_seconds: z
    .number()
    .int()
    .min(1)
    .nullish()
    .transform((value) => value ?? undefined),
});

/**
 * One keymap the desktop can switch to, in `input.keyboard.keymaps`.
 *
 * The `xkb_*` fields are as in `input.keyboard`, with the same defaults.
 */
export const keymapSchema = z.strictObject({
  name: z.string().prefault(""),
  xkb_layout: z.string().prefault("us"),
  xkb_model: z.string().prefault(""),
  xkb_options: z.array(z.string()).prefault([]),
  xkb_rules: z.string().prefault(""),
  xkb_variant: z.string().prefault(""),
});

/** How a held key repeats. */
export const keyRepeatSchema = z.strictObject({
  delay_ms: z.number().int().min(0).max(65_535).prefault(500),
  rate: z.number().int().min(0).max(65_535).prefault(25),
});

/**
 * Keyboard settings, named after SwayWM's `xkb_*` options.
 *
 * The string fields go to xkb verbatim, so sway's multi-layout form
 * (`xkb_layout = "us,de"`) works. Empty `xkb_rules` and `xkb_model` use the
 * libxkbcommon defaults. The default layout is `us`.
 *
 * To switch between layouts, list them in `keymaps` instead.
 */
export const keyboardConfigSchema = z.strictObject({
  keymaps: z.array(keymapSchema).prefault([]),
  repeat: keyRepeatSchema.prefault({ delay_ms: 500, rate: 25 }),
  xkb_layout: z.string().prefault("us"),
  xkb_model: z.string().prefault(""),
  xkb_options: z.array(z.string()).prefault([]),
  xkb_rules: z.string().prefault(""),
  xkb_variant: z.string().prefault(""),
});

/** Settings applied to every relative mouse on a tty. */
export const mouseConfigSchema = z.strictObject({
  accel_profile: accelProfileSchema.prefault("adaptive"),
  middle_emulation: z.boolean().prefault(false),
  natural_scroll: z.boolean().prefault(false),
  scroll_factor: z.number().gt(0).prefault(1),
  speed: z.number().min(-1).max(1).prefault(0),
});

/** A tablet or touchscreen, and the display it covers. */
export const pointerConfigSchema = z.strictObject({
  device: z.string(),
  display: z.string(),
});

/** How a touchpad generates scrolling. */
export const scrollMethodSchema = z.enum([
  "default",
  "two_finger",
  "edge",
  "on_button_down",
]);

/** Settings applied to every touchpad on a tty, including newly attached ones. */
export const touchpadConfigSchema = z.strictObject({
  accel_profile: accelProfileSchema.prefault("adaptive"),
  click_method: clickMethodSchema.prefault("default"),
  disable_while_typing: disableWhileTypingSchema.prefault("enabled"),
  drag_lock: z.boolean().prefault(false),
  middle_emulation: z.boolean().prefault(false),
  natural_scroll: z.boolean().prefault(false),
  scroll_acceleration: z.boolean().prefault(true),
  scroll_factor: z.number().gt(0).prefault(1),
  scroll_method: scrollMethodSchema.prefault("default"),
  speed: z.number().min(-1).max(1).prefault(0),
  tap: z.boolean().prefault(true),
  tap_button_map: buttonMapSchema.prefault("lrm"),
  tap_drag: z.boolean().prefault(true),
  typing_pause_ms: z.number().int().min(0).max(2_147_483_647).prefault(200),
  typing_repeat_pause_ms: z
    .number()
    .int()
    .min(0)
    .max(2_147_483_647)
    .prefault(500),
});

/** Input-device settings. */
export const inputConfigSchema = z.strictObject({
  keyboard: keyboardConfigSchema.prefault({
    keymaps: [],
    repeat: { delay_ms: 500, rate: 25 },
    xkb_layout: "us",
    xkb_model: "",
    xkb_options: [],
    xkb_rules: "",
    xkb_variant: "",
  }),
  mouse: mouseConfigSchema.prefault({
    accel_profile: "adaptive",
    middle_emulation: false,
    natural_scroll: false,
    scroll_factor: 1,
    speed: 0,
  }),
  pointers: z.array(pointerConfigSchema).prefault([]),
  touchpad: touchpadConfigSchema.prefault({
    accel_profile: "adaptive",
    click_method: "default",
    disable_while_typing: "enabled",
    drag_lock: false,
    middle_emulation: false,
    natural_scroll: false,
    scroll_acceleration: true,
    scroll_factor: 1,
    scroll_method: "default",
    speed: 0,
    tap: true,
    tap_button_map: "lrm",
    tap_drag: true,
    typing_pause_ms: 200,
    typing_repeat_pause_ms: 500,
  }),
});

/**
 * What unlocks this desk: the user's password, checked by PAM.
 *
 * If `/etc/pam.d` lacks the service, `domicile` is used. If it lacks that too,
 * the desk does not lock, since nothing could unlock it, until a file is
 * added. See `docs/LOCK.md#verifiers`.
 */
export const lockConfigSchema = z.strictObject({
  pam_service: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
});

/**
 * What applications are told not to do, through the
 * `org.freedesktop.impl.portal.Lockdown` portal. Every switch defaults to
 * off.
 *
 * Applications enforce these themselves; the compositor only reports them.
 * See `docs/SHELL-CONFIG.md#lockdown`.
 */
export const lockdownConfigSchema = z.strictObject({
  disable_application_handlers: z.boolean().prefault(false),
  disable_camera: z.boolean().prefault(false),
  disable_location: z.boolean().prefault(false),
  disable_microphone: z.boolean().prefault(false),
  disable_printing: z.boolean().prefault(false),
  disable_save_to_disk: z.boolean().prefault(false),
  disable_sound_output: z.boolean().prefault(false),
});

/**
 * One arrangement of monitors, and where each goes.
 *
 * Applies when the displays it names are exactly the connected ones.
 */
export const profileSchema = z.strictObject({
  displays: z.array(displayPlacementSchema),
  name: z.string(),
});

/** Output settings. */
export const outputConfigSchema = z.strictObject({
  displays: z.array(displayConfigSchema).prefault([]),
  max_scale: z.number().int().min(1).max(4_294_967_295).prefault(2),
  profiles: z.array(profileSchema).prefault([]),
});

/** Spell checking in pages: in browser windows, web apps and Electron apps. */
export const spellcheckConfigSchema = z.strictObject({
  enabled: z.boolean().prefault(true),
  languages: z.array(z.string()).prefault(["en-US"]),
});

/**
 * The commands a desk starts with.
 *
 * Run once, when the desk starts. A reload does not rerun them, which would
 * start duplicates, or stop them, which would kill programs in use. After a
 * compositor crash, only those the crash took run again.
 */
export const startupConfigSchema = z.strictObject({
  commands: z.array(z.array(z.string())).prefault([]),
});

/**
 * Whether the desktop is drawn dark or light, in the config file and on the
 * wire.
 *
 * There is no "follow the system" option: the chrome is the system, so there
 * is nothing to follow. Clients follow this value through the settings
 * portal; see `domicile-portal-settings`.
 */
export const themeSchema = z.enum(["dark", "light"]);

/**
 * How the desktop is themed.
 *
 * Clients read every field but `mode` through the settings portal; see
 * `domicile-portal-settings`.
 */
export const themeConfigSchema = z.strictObject({
  accent_color: accentColorSchema
    .nullish()
    .transform((value) => value ?? undefined),
  contrast: contrastSchema.prefault("normal"),
  cursor_hide_after_ms: z
    .number()
    .int()
    .min(1)
    .max(4_294_967_295)
    .nullish()
    .transform((value) => value ?? undefined),
  cursor_hide_when_typing: z.boolean().prefault(false),
  cursor_size: z
    .number()
    .int()
    .min(1)
    .max(65_535)
    .nullish()
    .transform((value) => value ?? undefined),
  cursor_theme: cursorThemeNameSchema
    .nullish()
    .transform((value) => value ?? undefined),
  font_name: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  force_dark: z.array(z.string()).prefault([]),
  icon_theme: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  mode: themeSchema.prefault("dark"),
  monospace_font_name: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  reduced_motion: z.boolean().prefault(false),
  text_scale_percent: z
    .number()
    .int()
    .min(50)
    .max(300)
    .nullish()
    .transform((value) => value ?? undefined),
});

/** The full compositor configuration. */
export const configSchema = z.strictObject({
  $schema: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  accessibility: accessibilityConfigSchema.prefault({
    screen_reader_keys: false,
  }),
  agents: agentsConfigSchema.prefault({ debugging: false, web: false }),
  browser: browserConfigSchema.prefault({
    block_in_electron_apps: false,
    block_lists: [
      "https://easylist.to/easylist/easylist.txt",
      "https://easylist.to/easylist/easyprivacy.txt",
      "https://ublockorigin.github.io/uAssets/filters/filters.txt",
      "https://ublockorigin.github.io/uAssets/filters/badware.txt",
      "https://ublockorigin.github.io/uAssets/filters/privacy.txt",
      "https://ublockorigin.github.io/uAssets/filters/quick-fixes.txt",
      "https://ublockorigin.github.io/uAssets/filters/unbreak.txt",
      "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext#hosts-only",
    ],
    block_rules: [],
    cookie_banner_lists: [
      "https://secure.fanboy.co.nz/fanboy-cookiemonster.txt",
      "https://ublockorigin.github.io/uAssets/filters/annoyances-cookies.txt",
    ],
    default_private_profile: "private",
    default_profile: "default",
    order: [],
    profiles: {
      default: {
        color: "#0f766e",
        extensions: null,
        name: "Default",
        private: false,
        protections: {
          block_ads_and_trackers: null,
          block_popups: true,
          block_third_party_cookies: true,
          global_privacy_control: true,
          hide_cookie_banners: true,
          hide_device_details: true,
          hide_local_ip_address: true,
          remove_tracking_from_links: true,
        },
      },
      private: {
        color: "#a78bfa",
        extensions: null,
        name: "Private",
        private: true,
        protections: {
          block_ads_and_trackers: null,
          block_popups: true,
          block_third_party_cookies: true,
          global_privacy_control: true,
          hide_cookie_banners: true,
          hide_device_details: true,
          hide_local_ip_address: true,
          remove_tracking_from_links: true,
        },
      },
    },
    scriptlet_resources:
      "https://github.com/cprussin/domicile-builds/releases/download/ublock-origin-resources-1.77.4/resources.json#sha256=17e4aeda8b883a862d33b420025c7358f6e30f91f372a10f75514c67b07489e1",
    sites: {},
  }),
  electron: electronConfigSchema.prefault({ apps: [] }),
  extensions: extensionsConfigSchema.prefault({
    settings: {},
    unpacked: [],
    web_store: [],
  }),
  files: filesConfigSchema.prefault({ omit: ["**/.*"] }),
  idle: idleConfigSchema.prefault({
    blank_after_seconds: null,
    ignore_pointer_motion: false,
    lock_after_seconds: null,
  }),
  input: inputConfigSchema.prefault({
    keyboard: {
      keymaps: [],
      repeat: { delay_ms: 500, rate: 25 },
      xkb_layout: "us",
      xkb_model: "",
      xkb_options: [],
      xkb_rules: "",
      xkb_variant: "",
    },
    mouse: {
      accel_profile: "adaptive",
      middle_emulation: false,
      natural_scroll: false,
      scroll_factor: 1,
      speed: 0,
    },
    pointers: [],
    touchpad: {
      accel_profile: "adaptive",
      click_method: "default",
      disable_while_typing: "enabled",
      drag_lock: false,
      middle_emulation: false,
      natural_scroll: false,
      scroll_acceleration: true,
      scroll_factor: 1,
      scroll_method: "default",
      speed: 0,
      tap: true,
      tap_button_map: "lrm",
      tap_drag: true,
      typing_pause_ms: 200,
      typing_repeat_pause_ms: 500,
    },
  }),
  lock: lockConfigSchema.prefault({ pam_service: null }),
  lockdown: lockdownConfigSchema.prefault({
    disable_application_handlers: false,
    disable_camera: false,
    disable_location: false,
    disable_microphone: false,
    disable_printing: false,
    disable_save_to_disk: false,
    disable_sound_output: false,
  }),
  output: outputConfigSchema.prefault({
    displays: [],
    max_scale: 2,
    profiles: [],
  }),
  shell: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  shell_options: z.record(z.string(), z.unknown()).prefault({}),
  spellcheck: spellcheckConfigSchema.prefault({
    enabled: true,
    languages: ["en-US"],
  }),
  startup: startupConfigSchema.prefault({ commands: [] }),
  terminal: z
    .array(z.string())
    .nullish()
    .transform((value) => value ?? undefined),
  theme: themeConfigSchema.prefault({
    accent_color: null,
    contrast: "normal",
    cursor_hide_after_ms: null,
    cursor_hide_when_typing: false,
    cursor_size: null,
    cursor_theme: null,
    font_name: null,
    force_dark: [],
    icon_theme: null,
    mode: "dark",
    monospace_font_name: null,
    reduced_motion: false,
    text_scale_percent: null,
  }),
});
