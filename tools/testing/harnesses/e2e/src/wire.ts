// Generated from `platform/core/protocol/wire/protocol.schema.json` by
// `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change
// `platform/core/protocol`, write its schema afresh (see `tests/schema.rs`
// there) and run `bun run generate` in `platform/sdk/core`.
//
// The chrome socket's lines, both ways. A parse drops keys it does not know,
// so a newer compositor can add fields.

import { z } from "zod";

/** An `AccessDialog`'s texts. */
export const accessDialogSchema = z.object({
  body: z.string(),
  deny_label: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  destructive: z.boolean(),
  grant_label: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  subtitle: z.string(),
  title: z.string(),
});

/** A `GetUserInformation` call's texts. */
export const accountDialogSchema = z.object({
  image: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  name: z.string(),
  reason: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
});

/** What an input the browser saw came from. See [`ChromeMessage::Activity`]. */
export const activityKindSchema = z.enum([
  "key",
  "pointer",
  "pointer_motion",
  "touch",
  "other",
]);

/**
 * How a profile's pages block ads and trackers, in
 * [`BrowserProtections`].
 */
export const adBlockingSchema = z.enum(["standard", "strict", "off"]);

/**
 * Whether a monitor scans out with a variable refresh rate (adaptive sync,
 * FreeSync, G-Sync Compatible). See `docs/DISPLAYS.md#adaptive-sync`.
 */
export const adaptiveSyncSchema = z.enum(["unsupported", "off", "on"]);

/** One thing an agent did, as it says it. */
export const agentActionSchema = z.object({
  at_ms: z.number().int().min(0),
  said: z.string(),
});

/** Who draws a window. */
export const windowKindSchema = z.enum(["native", "browser"]);

/** A window an agent may be let reach. */
export const agentWindowSchema = z.object({
  app: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  id: z.string(),
  kind: windowKindSchema,
  title: z.string(),
});

/** What an agent may reach. */
export const agentReachSchema = z.union([
  z.object({
    type: z.literal("desk"),
  }),
  z.object({
    type: z.literal("windows"),
    windows: z.array(agentWindowSchema),
  }),
]);

/** An agent's ask to see and use the desk, as [`PortalKind::Agent`]. */
export const agentDialogSchema = z.object({
  agent: z.string(),
  current: agentReachSchema.nullish().transform((value) => value ?? undefined),
  remembered: z.boolean().optional(),
  windows: z.array(agentWindowSchema),
});

/** One event of an agent seat's input, in [`HostMessage::AgentInput`]. */
export const agentPageInputSchema = z.union([
  z.object({
    kind: z.literal("pointer"),
    x: z.number(),
    y: z.number(),
  }),
  z.object({
    button: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("button"),
    pressed: z.boolean(),
  }),
  z.object({
    dx: z.number(),
    dy: z.number(),
    kind: z.literal("scroll"),
  }),
  z.object({
    keycode: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("key"),
    pressed: z.boolean(),
  }),
  z.object({
    kind: z.literal("focus"),
    window: z.string(),
  }),
  z.object({
    kind: z.literal("leave"),
  }),
  z.object({
    kind: z.literal("blur"),
  }),
  z.object({
    kind: z.literal("let_go"),
  }),
  z.object({
    kind: z.literal("gone"),
  }),
]);

/** An agent asking the user for a window, in [`AgentSeat::asking`]. */
export const windowAskSchema = z.object({
  why: z.string(),
  window: z.string(),
});

/** An agent seat, in [`HostMessage::Seats`]. */
export const agentSeatSchema = z.object({
  asking: windowAskSchema.nullish().transform((value) => value ?? undefined),
  focused: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  holds: z.array(z.string()),
  id: z.string(),
  name: z.string(),
  pointer: z
    .array(z.number())
    .min(2)
    .max(2)
    .nullish()
    .transform((value) => value ?? undefined),
  taken: z.array(z.string()),
});

/** A running [`CapturingKind::Agent`]. */
export const agentSessionSchema = z.object({
  actions: z.array(agentActionSchema),
  agent: z.string(),
  reach: agentReachSchema,
});

/** An `AppChooser` request: what to open, and the applications offered. */
export const appChooserDialogSchema = z.object({
  choices: z.array(z.string()),
  content_type: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  filename: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  last_choice: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  uri: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
});

/**
 * A cursor a client drew on its own surface, in
 * [`HostMessage::AppCursor`].
 */
export const appCursorImageSchema = z.object({
  hotspot: z.tuple([
    z.number().int().min(-2_147_483_648).max(2_147_483_647),
    z.number().int().min(-2_147_483_648).max(2_147_483_647),
  ]),
  png: z.string(),
  scale: z.number().int().min(-2_147_483_648).max(2_147_483_647),
});

/**
 * A surface's synced frame: the page shows `app_id` at `frame` once its
 * `<app frame>` says so.
 */
export const appFrameSchema = z.object({
  app_id: z.string(),
  frame: z.number().int().min(0).max(4_294_967_295),
});

/** An application as its desktop entry names and draws it. */
export const appNameSchema = z.object({
  icon: z.string(),
  id: z.string(),
  name: z.string(),
});

/** An XCursor theme at a size. */
export const cursorThemeSchema = z.object({
  name: z.string(),
  size: z.number().int().min(0).max(65_535),
});

/** When the pointer is hidden. It shows again on the next pointer input. */
export const cursorHidingSchema = z.object({
  after_ms: z
    .number()
    .int()
    .min(0)
    .max(4_294_967_295)
    .nullish()
    .transform((value) => value ?? undefined),
  when_typing: z.boolean(),
});

/**
 * The config's `theme` keys besides `mode`, which the Settings portal also
 * serves applications in `org.freedesktop.appearance`.
 */
export const appearanceSchema = z.object({
  accent_color: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  cursor: cursorThemeSchema.nullish().transform((value) => value ?? undefined),
  cursor_hiding: cursorHidingSchema
    .nullish()
    .transform((value) => value ?? undefined),
  high_contrast: z.boolean(),
  reduced_motion: z.boolean(),
});

/** A chord an application holds, as [`HostMessage::PortalRequests`] lists it. */
export const boundShortcutSchema = z.object({
  app_id: z.string(),
  chord: z.string(),
  id: z.number().int().min(0).max(4_294_967_295),
});

/**
 * What a [`BrowserProfile`] keeps sites from learning: the config's
 * `browser.profiles.<id>.protections`.
 */
export const browserProtectionsSchema = z.object({
  block_ads_and_trackers: adBlockingSchema,
  block_popups: z.boolean(),
  block_third_party_cookies: z.boolean(),
  global_privacy_control: z.boolean(),
  hide_cookie_banners: z.boolean(),
  hide_device_details: z.boolean(),
  hide_local_ip_address: z.boolean(),
  remove_tracking_from_links: z.boolean(),
});

/** One browser profile, in [`HostMessage::BrowserProfiles`]. */
export const browserProfileSchema = z.object({
  color: z.string(),
  extensions: z
    .array(z.string())
    .nullish()
    .transform((value) => value ?? undefined),
  id: z.string(),
  name: z.string(),
  private: z.boolean(),
  protections: browserProtectionsSchema,
});

/** Which D-Bus bus a call or match is on. */
export const busSchema = z.enum(["session", "system"]);

/** A monitor a screen cast records, as the shell names it. */
export const capturedMonitorSchema = z.object({
  description: z.string(),
  name: z.string(),
});

/** One source a [`CapturingKind::ScreenCast`] records. */
export const capturedSchema = z.union([
  z.object({
    app_id: z.string(),
    id: z.string(),
    title: z.string(),
    type: z.literal("window"),
  }),
  z.object({
    id: z.string(),
    title: z.string(),
    type: z.literal("browser_window"),
  }),
  capturedMonitorSchema.extend(
    z.object({
      type: z.literal("monitor"),
    }).shape,
  ),
  z.object({
    type: z.literal("desk"),
  }),
  z.object({
    monitor: capturedMonitorSchema
      .nullish()
      .transform((value) => value ?? undefined),
    position: z.tuple([
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
    ]),
    size: z.tuple([
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
    ]),
    type: z.literal("region"),
  }),
]);

/** Input devices a session asks for or was granted. */
export const devicesSchema = z.object({
  keyboard: z.boolean(),
  pointer: z.boolean(),
  touchscreen: z.boolean(),
});

/**
 * A running session that controls or captures input, as `kind` and `body`
 * on the wire.
 */
export const capturingSchema = z.union([
  z.object({
    app_id: z.string(),
    body: z.object({
      clipboard: z.boolean(),
      devices: devicesSchema,
    }),
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("remote_desktop"),
  }),
  z.object({
    app_id: z.string(),
    body: z.object({
      devices: devicesSchema,
    }),
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("input_capture"),
  }),
  z.object({
    app_id: z.string(),
    body: z.object({
      sources: z.array(capturedSchema),
    }),
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("screen_cast"),
  }),
  z.object({
    app_id: z.string(),
    body: z.object({
      file: z.string(),
      recorded_ms: z.number().int().min(0),
      running_since_ms: z
        .number()
        .int()
        .min(0)
        .nullish()
        .transform((value) => value ?? undefined),
      sources: z.array(capturedSchema),
    }),
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("recording"),
  }),
  z.object({
    app_id: z.string(),
    body: agentSessionSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("agent"),
  }),
]);

/** A rectangle of a [`FrozenDesk`]'s frame, in its pixels. */
export const shotRectSchema = z.object({
  height: z.number().int().min(0).max(4_294_967_295),
  width: z.number().int().min(0).max(4_294_967_295),
  x: z.number().int().min(0).max(4_294_967_295),
  y: z.number().int().min(0).max(4_294_967_295),
});

/** A source the user picked in a [`ScreenCastDialog`]. */
export const castPickSchema = z.union([
  z.object({
    area: shotRectSchema.nullish().transform((value) => value ?? undefined),
    id: z.string(),
    type: z.literal("window"),
  }),
  z.object({
    area: shotRectSchema.nullish().transform((value) => value ?? undefined),
    id: z.string(),
    title: z.string(),
    type: z.literal("browser_window"),
  }),
  z.object({
    name: z.string(),
    type: z.literal("monitor"),
  }),
  z.object({
    position: z.tuple([
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
    ]),
    size: z.tuple([
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
    ]),
    type: z.literal("region"),
  }),
]);

/** One source a [`ScreenCastDialog`] offers. */
export const castSourceSchema = z.union([
  z.object({
    app_id: z.string(),
    id: z.string(),
    title: z.string(),
    type: z.literal("window"),
  }),
  z.object({
    description: z.string(),
    name: z.string(),
    size: z.tuple([
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
    ]),
    type: z.literal("monitor"),
  }),
]);

/** The chord the user chose for one shortcut of a [`ShortcutsDialog`]. */
export const chosenTriggerSchema = z.object({
  id: z.string(),
  trigger: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
});

/** One thing a drag can be dropped as. */
export const dragItemSchema = z.object({
  data: z.string(),
  mime_types: z.array(z.string()),
});

/** The physical source of a scroll, matching `wl_pointer.axis_source`. */
export const pointerAxisSourceSchema = z.enum([
  "wheel",
  "finger",
  "continuous",
  "wheel_tilt",
]);

/**
 * The modifiers held as a key went down or came up, and which lock keys are
 * on.
 */
export const keyModifiersSchema = z.object({
  alt: z.boolean(),
  alt_gr: z.boolean(),
  caps_lock: z.boolean(),
  ctrl: z.boolean(),
  logo: z.boolean(),
  num_lock: z
    .boolean()
    .nullish()
    .transform((value) => value ?? undefined),
  shift: z.boolean(),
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

/** What a [`ChromeMessage::Watch`] hears about. */
export const watchTopicSchema = z.enum([
  "windows",
  "displays",
  "inputs",
  "status",
  "config-overrides",
  "config-taken-up",
]);

/** What a [`ChromeMessage::ActOnWindow`] does to a window. */
export const windowActSchema = z.enum(["focus", "close", "kill"]);

/** A rectangle of the desktop, in logical pixels. */
export const deskRectSchema = z.object({
  position: z.tuple([
    z.number().int().min(-2_147_483_648).max(2_147_483_647),
    z.number().int().min(-2_147_483_648).max(2_147_483_647),
  ]),
  size: z.tuple([
    z.number().int().min(-2_147_483_648).max(2_147_483_647),
    z.number().int().min(-2_147_483_648).max(2_147_483_647),
  ]),
});

/** A pointer button. */
export const pointerButtonSchema = z.enum([
  "left",
  "right",
  "middle",
  "back",
  "forward",
]);

/** One event of a [`ChromeMessage::Emulate`]. */
export const emulatedInputSchema = z.union([
  z.object({
    kind: z.literal("point_to"),
    x: z.number(),
    y: z.number(),
  }),
  z.object({
    button: pointerButtonSchema,
    kind: z.literal("button"),
    pressed: z.boolean(),
  }),
  z.object({
    dx: z.number(),
    dy: z.number(),
    kind: z.literal("scroll"),
  }),
  z.object({
    key: z.string(),
    kind: z.literal("key"),
    pressed: z.boolean(),
  }),
  z.object({
    kind: z.literal("text"),
    text: z.string(),
  }),
  z.object({
    kind: z.literal("wait"),
    ms: z.number().int().min(0).max(4_294_967_295),
  }),
  z.object({
    kind: z.literal("focus"),
    window: z.string(),
  }),
  z.object({
    kind: z.literal("hold"),
    window: z.string(),
  }),
]);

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
 * What a [`ChromeMessage::ConfigureDisplay`] changes about a monitor. Each
 * field left out stays as before; `reset` first drops every earlier change,
 * back to what the config says.
 */
export const displayChangeSchema = z.object({
  adaptive_sync: z
    .boolean()
    .nullish()
    .transform((value) => value ?? undefined),
  enabled: z
    .boolean()
    .nullish()
    .transform((value) => value ?? undefined),
  hdr: z
    .boolean()
    .nullish()
    .transform((value) => value ?? undefined),
  mode: z
    .tuple([
      z.number().int().min(0).max(4_294_967_295),
      z.number().int().min(0).max(4_294_967_295),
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
    .nullish()
    .transform((value) => value ?? undefined),
  reset: z.boolean().optional(),
  scale: z
    .number()
    .nullish()
    .transform((value) => value ?? undefined),
  sdr_white: z
    .number()
    .int()
    .min(0)
    .max(4_294_967_295)
    .nullish()
    .transform((value) => value ?? undefined),
  transform: displayTransformSchema
    .nullish()
    .transform((value) => value ?? undefined),
});

/** How much a part of the desktop logs, from least to most. */
export const logLevelSchema = z.enum([
  "error",
  "warn",
  "info",
  "debug",
  "trace",
]);

/** The log levels set at runtime, over the starting ones. */
export const logLevelsSchema = z.object({
  all: logLevelSchema.nullish().transform((value) => value ?? undefined),
  subsystems: z
    .object({
      agents: logLevelSchema.optional(),
      cast: logLevelSchema.optional(),
      clipboard: logLevelSchema.optional(),
      displays: logLevelSchema.optional(),
      electron: logLevelSchema.optional(),
      idle: logLevelSchema.optional(),
      input: logLevelSchema.optional(),
      notifications: logLevelSchema.optional(),
      portals: logLevelSchema.optional(),
      rendering: logLevelSchema.optional(),
      session: logLevelSchema.optional(),
      shell: logLevelSchema.optional(),
      windows: logLevelSchema.optional(),
    })
    .optional(),
});

/**
 * One step from the top of the config down to a value: a key, or an index
 * into a list.
 */
export const configKeySchema = z.union([z.number().int().min(0), z.string()]);

/**
 * A passphrase typed at the lock screen, or a password filled in an app.
 *
 * A newtype so that its [`Debug`] never prints the secret: a `debug!` of a
 * [`ChromeMessage::Unlock`] must not put the passphrase in the journal. Read
 * it only through [`Passphrase::as_str`]. Serialized as a plain string.
 */
export const passphraseSchema = z.string();

/**
 * Where the pointer is on one browser window's page, in
 * [`ChromeMessage::DeskPointer`]. A cast of the window alone draws it there.
 */
export const pointerOverWindowSchema = z.object({
  at: z.tuple([z.number(), z.number()]),
  id: z.string(),
});

/** The pointer the engine draws, in [`ChromeMessage::DeskCursor`]. */
export const cursorImageSchema = z.object({
  bgra: z.string(),
  hotspot: z.tuple([
    z.number().int().min(-2_147_483_648).max(2_147_483_647),
    z.number().int().min(-2_147_483_648).max(2_147_483_647),
  ]),
  scale: z.number(),
  size: z.tuple([
    z.number().int().min(0).max(4_294_967_295),
    z.number().int().min(0).max(4_294_967_295),
  ]),
});

/** The text around a field's cursor, in [`TextField`]. */
export const surroundingSchema = z.object({
  anchor: z.number().int().min(0).max(4_294_967_295),
  cursor: z.number().int().min(0).max(4_294_967_295),
  text: z.string(),
});

/** The browser's focused text field, in [`ChromeMessage::TextInput`]. */
export const textFieldSchema = z.object({
  cursor: z
    .array(z.number().int().min(-2_147_483_648).max(2_147_483_647))
    .min(4)
    .max(4)
    .nullish()
    .transform((value) => value ?? undefined),
  enabled: z.boolean(),
  hint: z.number().int().min(0).max(4_294_967_295).prefault(0),
  purpose: z.number().int().min(0).max(4_294_967_295).prefault(0),
  surrounding: surroundingSchema
    .nullish()
    .transform((value) => value ?? undefined),
});

/**
 * A key as a screen reader hears it: the arguments of
 * `org.freedesktop.a11y.KeyboardMonitor`'s `KeyEvent`.
 */
export const screenReaderKeySchema = z.object({
  keycode: z.number().int().min(0).max(65_535),
  keysym: z.number().int().min(0).max(4_294_967_295),
  released: z.boolean(),
  state: z.number().int().min(0).max(4_294_967_295),
  unichar: z.number().int().min(0).max(4_294_967_295),
});

/** Which StatusNotifierItem action a tray click requests. */
export const trayActionSchema = z.enum(["primary", "secondary", "context"]);

/** A terminal's size in character cells, for [`SystemRequest::Spawn`]. */
export const terminalSizeSchema = z.object({
  cols: z.number().int().min(0).max(65_535),
  rows: z.number().int().min(0).max(65_535),
});

/** A signal for [`SystemRequest::Kill`]. */
export const signalSchema = z.enum([
  "hup",
  "int",
  "term",
  "kill",
  "usr1",
  "usr2",
]);

/** The microphone the shell's own screen recording records. */
export const recordMicrophoneSchema = z.object({
  node: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  own_track: z.boolean(),
});

/**
 * What a [`ScriptedRecording`] records, named as `domicile list-displays`
 * and `domicile list-windows` name it.
 */
export const recordedSourceSchema = z.union([
  z.object({
    name: z.string(),
    type: z.literal("monitor"),
  }),
  z.object({
    area: shotRectSchema.nullish().transform((value) => value ?? undefined),
    id: z.string(),
    type: z.literal("window"),
  }),
  z.object({
    position: z.tuple([
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
    ]),
    size: z.tuple([
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
      z.number().int().min(-2_147_483_648).max(2_147_483_647),
    ]),
    type: z.literal("region"),
  }),
]);

/**
 * A [`SystemRequest::ScreenRecord`] made with no picker: what the picker
 * would answer, and whether to leave the sound out.
 */
export const scriptedRecordingSchema = z.object({
  microphone: recordMicrophoneSchema
    .nullish()
    .transform((value) => value ?? undefined),
  seconds: z
    .number()
    .int()
    .min(0)
    .max(4_294_967_295)
    .nullish()
    .transform((value) => value ?? undefined),
  silent: z.boolean().optional(),
  source: recordedSourceSchema,
});

/** A window a [`SystemRequest::PreviewWindow`] draws. */
export const previewedWindowSchema = z.union([
  z.object({
    id: z.string(),
    type: z.literal("app"),
  }),
  z.object({
    id: z.string(),
    type: z.literal("browser"),
  }),
]);

/** The password a [`SystemRequest::FillLogin`] types, and the field's ref. */
export const filledPasswordSchema = z.object({
  field: z.string(),
  value: passphraseSchema,
});

/** The username a [`SystemRequest::FillLogin`] types, and the field's ref. */
export const filledUsernameSchema = z.object({
  field: z.string(),
  value: z.string(),
});

/** One key or gesture a shell binds, as `domicile list-bindings` prints it. */
export const shellBindingSchema = z.object({
  action: z.string(),
  chord: z.string(),
  mode: z.string(),
});

/** One command a shell runs, as `domicile list-shell-commands` prints it. */
export const shellCommandHelpSchema = z.object({
  agent: z.boolean().optional(),
  description: z.string(),
  usage: z.string(),
  window: z.boolean().optional(),
});

/**
 * An `xdg_toplevel` state the shell sets with
 * [`SystemRequest::SetWindowStates`]. A client bound below `xdg_wm_base`
 * version 2 is sent `maximized` in place of tiled states.
 */
export const windowStateSchema = z.enum([
  "tiled_left",
  "tiled_right",
  "tiled_top",
  "tiled_bottom",
  "maximized",
  "fullscreen",
  "resizing",
]);

/**
 * A monitor's device pixels per logical pixel, such as 1.5. Always
 * from 0.01 to 100: a message with any other does not parse.
 */
export const scaleSchema = z.number();

/**
 * A distance in logical pixels. Always finite: a message with any other
 * distance does not parse.
 */
export const deltaSchema = z.number();

/** One event of a [`SystemRequest::ScreenPointerInput`]. */
export const pointerInputSchema = z.union([
  z.object({
    dx: deltaSchema,
    dy: deltaSchema,
    kind: z.literal("move"),
  }),
  z.object({
    button: pointerButtonSchema,
    kind: z.literal("button"),
    pressed: z.boolean(),
  }),
  z.object({
    dx: deltaSchema,
    dy: deltaSchema,
    kind: z.literal("scroll"),
  }),
]);

/** Which keymap [`SystemRequest::SelectKeymap`] switches to. */
export const keymapChoiceSchema = z.union([
  z.object({
    kind: z.literal("next"),
  }),
  z.object({
    kind: z.literal("named"),
    name: z.string(),
  }),
]);

/**
 * Text being composed, in [`HostMessage::Composition`]: shown in place,
 * with the cursor from `cursor_begin` to `cursor_end`, byte offsets into
 * `text`. Both `-1` hides the cursor.
 */
export const preeditSchema = z.object({
  cursor_begin: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  cursor_end: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  text: z.string(),
});

/** What [`SystemRequest::ShortcutsInhibitor`] does to the inhibitor. */
export const inhibitorActionSchema = z.enum([
  "activate",
  "deactivate",
  "toggle",
]);

/**
 * What a [`ChromeMessage::SystemRequest`] asks for.
 *
 * A relative path is read from the home directory. Bytes travel as standard
 * padded base64.
 */
export const systemRequestSchema = z.union([
  z.object({
    call: z.literal("read_file"),
    length: z
      .number()
      .int()
      .min(0)
      .nullish()
      .transform((value) => value ?? undefined),
    offset: z.number().int().min(0).prefault(0),
    path: z.string(),
  }),
  z.object({
    atomic: z.boolean(),
    call: z.literal("write_file"),
    data: z.string(),
    path: z.string(),
  }),
  z.object({
    call: z.literal("create_dir"),
    path: z.string(),
  }),
  z.object({
    call: z.literal("read_dir"),
    path: z.string(),
  }),
  z.object({
    call: z.literal("stat"),
    path: z.string(),
  }),
  z.object({
    call: z.literal("apps"),
  }),
  z.object({
    call: z.literal("openers"),
    path: z.string(),
  }),
  z.object({
    call: z.literal("default_apps"),
    content_type: z.string(),
  }),
  z.object({
    call: z.literal("app_names"),
    ids: z.array(z.string()),
  }),
  z.object({
    call: z.literal("icons"),
    contexts: z.array(z.string()),
    names: z.array(z.string()),
    size: z.number().int().min(0).max(4_294_967_295),
    theme: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    call: z.literal("desk_terminal"),
  }),
  z.object({
    call: z.literal("watch"),
    path: z.string(),
  }),
  z.object({
    call: z.literal("watch_devices"),
    subsystems: z.array(z.string()),
  }),
  z.object({
    call: z.literal("unwatch"),
  }),
  z.object({
    argv: z.array(z.string()),
    call: z.literal("spawn"),
    cwd: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    env: z.record(z.string(), z.string()).prefault({}),
    stdin: z.boolean().prefault(false),
    terminal: terminalSizeSchema
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    call: z.literal("stdin"),
    data: z.string(),
  }),
  z.object({
    call: z.literal("close_stdin"),
  }),
  z.object({
    call: z.literal("resize_terminal"),
    size: terminalSizeSchema,
  }),
  z.object({
    call: z.literal("kill"),
    signal: signalSchema,
  }),
  z.object({
    body: z.string(),
    bus: busSchema,
    call: z.literal("dbus_call"),
    destination: z.string(),
    interface: z.string(),
    member: z.string(),
    path: z.string(),
    signature: z.string(),
  }),
  z.object({
    bus: busSchema,
    call: z.literal("dbus_match"),
    interface: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    member: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    path: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    sender: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    call: z.literal("screenshot"),
    file: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    call: z.literal("screen_record"),
    scripted: scriptedRecordingSchema
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    call: z.literal("preview_window"),
    window: previewedWindowSchema,
  }),
  z.object({
    app_id: z.string(),
    call: z.literal("login_form"),
  }),
  z.object({
    app_id: z.string(),
    call: z.literal("fill_login"),
    password: filledPasswordSchema
      .nullish()
      .transform((value) => value ?? undefined),
    username: filledUsernameSchema
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    bindings: z.array(shellBindingSchema).prefault([]),
    call: z.literal("shell_commands"),
    commands: z.array(shellCommandHelpSchema).prefault([]),
    completes: z.boolean().prefault(false),
  }),
  z.object({
    agent: z
      .number()
      .int()
      .min(0)
      .max(4_294_967_295)
      .nullish()
      .transform((value) => value ?? undefined),
    call: z.literal("send_shell"),
    command: z.array(z.string()),
  }),
  z.object({
    call: z.literal("complete_shell"),
    command: z.array(z.string()),
  }),
  z.object({
    call: z.literal("claim_links"),
    schemes: z.array(z.string()),
  }),
  z.object({
    app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    call: z.literal("open_link"),
    url: z.string(),
  }),
  z.object({
    call: z.literal("answer_shell_command"),
    output: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    refused: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    sent: z.number().int().min(0),
  }),
  z.object({
    call: z.literal("idle_after"),
    seconds: z.number().int().min(0),
  }),
  z.object({
    call: z.literal("idle_before_blanking"),
    seconds: z.number().int().min(0),
  }),
  z.object({
    call: z.literal("unlock_refusals"),
  }),
  z.object({
    app_id: z.string(),
    call: z.literal("set_window_states"),
    states: z.array(windowStateSchema),
  }),
  z.object({
    call: z.literal("window_requests"),
  }),
  z.object({
    call: z.literal("bells"),
  }),
  z.object({
    call: z.literal("virtual_monitor"),
    height: z.number().int().min(0).max(4_294_967_295),
    name: z.string(),
    refresh_mhz: z.number().int().min(0).max(4_294_967_295),
    scale: scaleSchema.prefault(1),
    width: z.number().int().min(0).max(4_294_967_295),
  }),
  z.object({
    call: z.literal("resize_virtual_monitor"),
    height: z.number().int().min(0).max(4_294_967_295),
    refresh_mhz: z.number().int().min(0).max(4_294_967_295),
    scale: scaleSchema.prefault(1),
    width: z.number().int().min(0).max(4_294_967_295),
  }),
  z.object({
    call: z.literal("screen_pointer"),
  }),
  z.object({
    call: z.literal("screen_pointer_input"),
    input: z.array(pointerInputSchema),
  }),
  z.object({
    agent: z.string(),
    call: z.literal("agent"),
    debugging: z.boolean().optional(),
    sign_in: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    call: z.literal("agent_did"),
    said: z.string(),
  }),
  z.object({
    call: z.literal("agents"),
  }),
  z.object({
    call: z.literal("stop_agent"),
    session: z.number().int().min(0).max(4_294_967_295),
  }),
  z.object({
    agent: z.string(),
    call: z.literal("forget_agent"),
  }),
  z.object({
    call: z.literal("keymaps"),
  }),
  z.object({
    call: z.literal("idle_holds"),
  }),
  z.object({
    call: z.literal("displays_asleep"),
  }),
  z.object({
    call: z.literal("select_keymap"),
    keymap: keymapChoiceSchema,
  }),
  z.object({
    call: z.literal("screen_keyboard"),
  }),
  z.object({
    call: z.literal("screen_keyboard_input"),
    commit: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    delete: z
      .array(z.number().int().min(0).max(4_294_967_295))
      .min(2)
      .max(2)
      .nullish()
      .transform((value) => value ?? undefined),
    preedit: preeditSchema.nullish().transform((value) => value ?? undefined),
  }),
  z.object({
    call: z.literal("screen_keyboard_key"),
    key: z.string(),
  }),
  z.object({
    action: inhibitorActionSchema,
    call: z.literal("shortcuts_inhibitor"),
  }),
  z.object({
    call: z.literal("set_color_temperature"),
    display: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    kelvin: z.number().int().min(0).max(4_294_967_295),
  }),
  z.object({
    call: z.literal("sleep_displays"),
    display: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    call: z.literal("wake_displays"),
    display: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
]);

/** What the user chose in a [`PortalKind::FileChooser`]. */
export const fileChooserAnswerSchema = z.object({
  choices: z.record(z.string(), z.string()),
  current_filter: z
    .number()
    .int()
    .min(0)
    .max(4_294_967_295)
    .nullish()
    .transform((value) => value ?? undefined),
  paths: z.array(z.string()),
});

/** IPP's `print-color-mode`, as far as a dialog offers it. */
export const colorModeSchema = z.enum(["color", "monochrome"]);

/** IPP's `orientation-requested`. */
export const orientationSchema = z.enum([
  "portrait",
  "landscape",
  "reverse_landscape",
  "reverse_portrait",
]);

/** Pages `first` to `last`, counted from 1, both included. */
export const pageRangeSchema = z.object({
  first: z.number().int().min(0).max(4_294_967_295),
  last: z.number().int().min(0).max(4_294_967_295),
});

/** IPP's `print-quality`. */
export const printQualitySchema = z.enum(["draft", "normal", "high"]);

/** IPP's `sides`. */
export const sidesSchema = z.enum([
  "one_sided",
  "two_sided_long_edge",
  "two_sided_short_edge",
]);

/** A print job's options. An absent option is the printer's default. */
export const printOptionsSchema = z.object({
  color_mode: colorModeSchema
    .nullish()
    .transform((value) => value ?? undefined),
  copies: z.number().int().min(0).max(4_294_967_295),
  media: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  orientation: orientationSchema
    .nullish()
    .transform((value) => value ?? undefined),
  pages: z.array(pageRangeSchema),
  quality: printQualitySchema
    .nullish()
    .transform((value) => value ?? undefined),
  sides: sidesSchema.nullish().transform((value) => value ?? undefined),
});

/**
 * The shell's answer to a [`PortalRequest`].
 *
 * Each backend reads only its own kind; any other answer refuses the
 * request.
 */
export const portalAnswerSchema = z.union([
  z.object({
    kind: z.literal("access"),
  }),
  z.object({
    choice: z.string(),
    kind: z.literal("app_chooser"),
  }),
  fileChooserAnswerSchema.extend(
    z.object({
      kind: z.literal("file_chooser"),
    }).shape,
  ),
  z.object({
    clipboard: z.boolean(),
    devices: devicesSchema,
    kind: z.literal("remote_desktop"),
  }),
  z.object({
    kind: z.literal("input_capture"),
  }),
  z.object({
    kind: z.literal("dynamic_launcher"),
    name: z.string(),
  }),
  z.object({
    kind: z.literal("screen_cast"),
    microphone: recordMicrophoneSchema
      .nullish()
      .transform((value) => value ?? undefined),
    seconds: z
      .number()
      .int()
      .min(0)
      .max(4_294_967_295)
      .nullish()
      .transform((value) => value ?? undefined),
    silent: z.boolean().optional(),
    sources: z.array(castPickSchema),
  }),
  z.object({
    kind: z.literal("print"),
    options: printOptionsSchema,
    printer: z.string(),
  }),
  z.object({
    kind: z.literal("save_to_pdf"),
    options: printOptionsSchema,
    path: z.string(),
  }),
  z.object({
    kind: z.literal("stop"),
  }),
  z.object({
    kind: z.literal("global_shortcuts"),
    triggers: z.array(chosenTriggerSchema),
  }),
  z.object({
    area: shotRectSchema,
    copy: z.boolean().prefault(false),
    kind: z.literal("screenshot"),
  }),
  z.object({
    area: shotRectSchema.nullish().transform((value) => value ?? undefined),
    copy: z.boolean().prefault(false),
    id: z.string(),
    kind: z.literal("screenshot_window"),
  }),
  z.object({
    area: shotRectSchema.nullish().transform((value) => value ?? undefined),
    copy: z.boolean().prefault(false),
    id: z.string(),
    kind: z.literal("screenshot_browser_window"),
  }),
  z.object({
    copy: z.boolean().prefault(false),
    kind: z.literal("screenshot_marked_up"),
    png: z.string(),
  }),
  z.object({
    kind: z.literal("pick_color"),
    x: z.number().int().min(0).max(4_294_967_295),
    y: z.number().int().min(0).max(4_294_967_295),
  }),
  z.object({
    kind: z.literal("agent"),
    reach: agentReachSchema,
    remember: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("change"),
  }),
  z.object({
    kind: z.literal("pause"),
  }),
  z.object({
    kind: z.literal("resume"),
  }),
  z.object({
    kind: z.literal("discard"),
  }),
  z.object({
    kind: z.literal("pressed"),
  }),
  z.object({
    kind: z.literal("released"),
  }),
  z.object({
    kind: z.literal("canceled"),
  }),
  z.object({
    kind: z.literal("refused"),
  }),
]);

/** Messages sent from the chrome (in-page client) to the host. */
export const chromeMessageSchema = z.union([
  z.object({
    checked: z.boolean(),
    protocol_version: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("hello"),
  }),
  z.object({
    protocol_version: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("app_hello"),
  }),
  z.object({
    ratio: z.number(),
    type: z.literal("set_device_pixel_ratio"),
  }),
  z.object({
    size: z.array(z.number()).min(2).max(2),
    type: z.literal("set_desktop_size"),
  }),
  z.object({
    app_id: z.string(),
    position: z.array(z.number()).min(2).max(2),
    size: z.array(z.number()).min(2).max(2),
    type: z.literal("set_app_bounds"),
  }),
  z.object({
    app_id: z.string(),
    type: z.literal("focus_app"),
  }),
  z.object({
    type: z.literal("focus_chrome"),
  }),
  z.object({
    app_id: z.string(),
    type: z.literal("take_over"),
  }),
  z.object({
    app_id: z.string(),
    type: z.literal("give_back"),
  }),
  z.object({
    hand_over: z.boolean(),
    seat: z.string(),
    type: z.literal("answer_agent"),
    window: z.string(),
  }),
  z.object({
    app_id: z.string(),
    type: z.literal("close_app"),
  }),
  z.object({
    command: z.array(z.string()),
    from: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    type: z.literal("spawn"),
  }),
  z.object({
    agent: z
      .number()
      .int()
      .min(0)
      .max(4_294_967_295)
      .nullish()
      .transform((value) => value ?? undefined),
    command: z.array(z.string()),
    type: z.literal("exec"),
  }),
  z.object({
    app_id: z.string(),
    moved: z.boolean(),
    type: z.literal("pointer_motion"),
    x: z.number(),
    y: z.number(),
  }),
  z.object({
    app_id: z.string(),
    dx: z.number(),
    dx_unaccel: z.number(),
    dy: z.number(),
    dy_unaccel: z.number(),
    type: z.literal("pointer_relative"),
  }),
  z.object({
    active: z.boolean(),
    app_id: z.string(),
    type: z.literal("pointer_constrained"),
  }),
  z.object({
    app_id: z.string(),
    type: z.literal("pointer_leave"),
  }),
  z.object({
    app_id: z.string(),
    device: z.number().int().min(0).max(4_294_967_295),
    fingers: z.number().int().min(1).max(4_294_967_295),
    phase: z.literal("begin"),
    time: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("pointer_pinch"),
  }),
  z.object({
    app_id: z.string(),
    device: z.number().int().min(0).max(4_294_967_295),
    dx: z.number(),
    dy: z.number(),
    phase: z.literal("update"),
    rotation: z.number(),
    scale: z.number(),
    time: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("pointer_pinch"),
  }),
  z.object({
    app_id: z.string(),
    canceled: z.boolean(),
    device: z.number().int().min(0).max(4_294_967_295),
    phase: z.literal("end"),
    time: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("pointer_pinch"),
  }),
  z.object({
    fingers: z.number().int().min(1).max(4_294_967_295),
    phase: z.literal("begin"),
    type: z.literal("pointer_swipe"),
  }),
  z.object({
    dx: z.number(),
    dy: z.number(),
    phase: z.literal("update"),
    type: z.literal("pointer_swipe"),
  }),
  z.object({
    canceled: z.boolean(),
    phase: z.literal("end"),
    type: z.literal("pointer_swipe"),
  }),
  z.object({
    fingers: z.number().int().min(1).max(4_294_967_295),
    phase: z.literal("begin"),
    type: z.literal("pointer_hold"),
  }),
  z.object({
    canceled: z.boolean(),
    phase: z.literal("end"),
    type: z.literal("pointer_hold"),
  }),
  z.object({
    app_id: z.string(),
    id: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    phase: z.literal("down"),
    time: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("touch"),
    x: z.number(),
    y: z.number(),
  }),
  z.object({
    app_id: z.string(),
    id: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    phase: z.literal("motion"),
    time: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("touch"),
    x: z.number(),
    y: z.number(),
  }),
  z.object({
    app_id: z.string(),
    id: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    phase: z.literal("up"),
    time: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("touch"),
  }),
  z.object({
    app_id: z.string(),
    phase: z.literal("cancel"),
    time: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("touch"),
  }),
  z.object({
    items: z.array(dragItemSchema),
    type: z.literal("drag_contents"),
  }),
  z.object({
    app_id: z.string(),
    phase: z.literal("motion"),
    type: z.literal("drag"),
    x: z.number(),
    y: z.number(),
  }),
  z.object({
    app_id: z.string(),
    phase: z.literal("leave"),
    type: z.literal("drag"),
  }),
  z.object({
    app_id: z.string(),
    phase: z.literal("drop"),
    type: z.literal("drag"),
  }),
  z.object({
    app_id: z.string(),
    button: z.number().int().min(0).max(4_294_967_295),
    pressed: z.boolean(),
    type: z.literal("pointer_button"),
  }),
  z.object({
    app_id: z.string(),
    dx: z.number(),
    dy: z.number(),
    source: pointerAxisSourceSchema,
    stop_x: z.boolean(),
    stop_y: z.boolean(),
    type: z.literal("pointer_axis"),
    v120_x: z.number().int().min(-2_147_483_648).max(2_147_483_647),
    v120_y: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  }),
  z.object({
    app_id: z.string(),
    keycode: z.number().int().min(0).max(4_294_967_295),
    modifiers: keyModifiersSchema
      .nullish()
      .transform((value) => value ?? undefined),
    pressed: z.boolean(),
    type: z.literal("key"),
  }),
  z.object({
    entry: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("copy_clipboard_entry"),
  }),
  z.object({
    entry: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("remove_clipboard_entry"),
  }),
  z.object({
    theme: themeSchema,
    type: z.literal("set_theme"),
  }),
  z.object({
    type: z.literal("which_theme"),
  }),
  z.object({
    type: z.literal("which_monitors"),
  }),
  z.object({
    type: z.literal("which_displays"),
  }),
  z.object({
    type: z.literal("which_windows"),
  }),
  z.object({
    type: z.literal("which_status"),
  }),
  z.object({
    type: z.literal("which_shell_commands"),
  }),
  z.object({
    type: z.literal("which_shell_bindings"),
  }),
  z.object({
    type: z.literal("which_global_shortcuts"),
  }),
  z.object({
    type: z.literal("which_inputs"),
  }),
  z.object({
    type: z.literal("which_idle_time"),
  }),
  z.object({
    topics: z.array(watchTopicSchema),
    type: z.literal("watch"),
  }),
  z.object({
    act: windowActSchema,
    id: z.string(),
    type: z.literal("act_on_window"),
  }),
  z.object({
    area: deskRectSchema.nullish().transform((value) => value ?? undefined),
    file: z.string(),
    fit: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("shoot_desk"),
  }),
  z.object({
    agent: z
      .number()
      .int()
      .min(0)
      .max(4_294_967_295)
      .nullish()
      .transform((value) => value ?? undefined),
    input: z.array(emulatedInputSchema),
    type: z.literal("emulate"),
  }),
  z.object({
    agent: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("ask_for_window"),
    why: z.string(),
    window: z.string(),
  }),
  z.object({
    change: displayChangeSchema,
    display: z.string(),
    type: z.literal("configure_display"),
  }),
  z.object({
    levels: logLevelsSchema,
    type: z.literal("set_log_levels"),
  }),
  z.object({
    path: z.array(configKeySchema),
    type: z.literal("set_config_override"),
    value: z.string(),
  }),
  z.object({
    paths: z.array(z.array(configKeySchema)),
    type: z.literal("reset_config_overrides"),
  }),
  z.object({
    type: z.literal("which_config_overrides"),
  }),
  z.object({
    theme: themeSchema,
    type: z.literal("theme_captured"),
  }),
  z.object({
    query: z.string(),
    type: z.literal("search_files"),
  }),
  z.object({
    passphrase: passphraseSchema,
    type: z.literal("unlock"),
  }),
  z.object({
    type: z.literal("lock"),
  }),
  z.object({
    input: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    kind: activityKindSchema.nullish().transform((value) => value ?? undefined),
    type: z.literal("activity"),
  }),
  z.object({
    type: z.literal("engine_fault"),
    what: z.string(),
  }),
  z.object({
    at: z
      .tuple([z.number(), z.number()])
      .nullish()
      .transform((value) => value ?? undefined),
    type: z.literal("desk_pointer"),
    windows: z.array(pointerOverWindowSchema).optional(),
  }),
  z.object({
    image: cursorImageSchema.nullish().transform((value) => value ?? undefined),
    type: z.literal("desk_cursor"),
  }),
  z.object({
    refused: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    serial: z.number().int().min(0),
    type: z.literal("agent_input_reached"),
    window: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    keyboard: z.boolean(),
    seat: z.string(),
    type: z.literal("person_in_agents_window"),
    window: z.string(),
  }),
  z.object({
    field: textFieldSchema,
    type: z.literal("text_input"),
  }),
  z.object({
    keycode: z.number().int().min(0).max(4_294_967_295),
    pressed: z.boolean(),
    type: z.literal("key_for_input_method"),
  }),
  z.object({
    key: screenReaderKeySchema,
    type: z.literal("screen_reader_key"),
  }),
  z.object({
    type: z.literal("sync_frames"),
  }),
  z.object({
    action: trayActionSchema,
    id: z.string(),
    type: z.literal("activate_tray_item"),
  }),
  z.object({
    ids: z.array(z.number().int().min(0).max(4_294_967_295)),
    type: z.literal("dismiss_notifications"),
  }),
  z.object({
    action: z.string(),
    id: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("invoke_notification_action"),
  }),
  z.object({
    id: z.number().int().min(0).max(4_294_967_295),
    text: z.string(),
    type: z.literal("reply_to_notification"),
  }),
  z.object({
    id: z.number().int().min(0).max(4_294_967_295),
    request: systemRequestSchema,
    type: z.literal("system_request"),
  }),
  z.object({
    answer: portalAnswerSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("answer_portal_request"),
  }),
]);

/** One clipboard history entry. */
export const clipboardEntrySchema = z.object({
  current: z.boolean(),
  id: z.number().int().min(0).max(4_294_967_295),
  image: z.boolean(),
  preview: z.string(),
  thumbnail: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
});

/**
 * A temporary change to the config: `value`, JSON text, in place of what the
 * config file has at `path`, which is `written` (`null` where it has
 * nothing). See [`ChromeMessage::SetConfigOverride`].
 */
export const configOverrideSchema = z.object({
  path: z.array(configKeySchema),
  value: z.string(),
  written: z.string(),
});

/** An agent let in now. */
export const connectedAgentSchema = z.object({
  agent: z.string(),
  reach: agentReachSchema,
  session: z.number().int().min(0).max(4_294_967_295),
});

/**
 * A cursor a client can ask for, named as the CSS `cursor` keyword the chrome
 * applies. These are the shapes `wp_cursor_shape_v1` defines, plus
 * [`CursorShape::None`] for a client that hides the cursor entirely.
 */
export const cursorShapeSchema = z.enum([
  "none",
  "default",
  "context-menu",
  "help",
  "pointer",
  "progress",
  "wait",
  "cell",
  "crosshair",
  "text",
  "vertical-text",
  "alias",
  "copy",
  "move",
  "no-drop",
  "not-allowed",
  "grab",
  "grabbing",
  "e-resize",
  "n-resize",
  "ne-resize",
  "nw-resize",
  "s-resize",
  "se-resize",
  "sw-resize",
  "w-resize",
  "ew-resize",
  "ns-resize",
  "nesw-resize",
  "nwse-resize",
  "col-resize",
  "row-resize",
  "all-scroll",
  "zoom-in",
  "zoom-out",
]);

/** What a [`HostMessage::DeskShot`]'s PNG shows. */
export const deskShotSchema = z.object({
  height: z.number().int().min(0).max(4_294_967_295),
  place: deskRectSchema,
  width: z.number().int().min(0).max(4_294_967_295),
});

/**
 * How the desktop is, as `domicile status` prints it. See
 * [`HostMessage::Status`].
 */
export const desktopStatusSchema = z.object({
  capturing: z.array(capturingSchema),
  held_awake_by: z.array(z.string()),
  keymap: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  locked: z.boolean(),
  screens_off: z.boolean(),
  theme: themeSchema,
});

/** What a path is. */
export const fileTypeSchema = z.enum(["file", "directory", "symlink", "other"]);

/** One entry of a directory. */
export const dirEntrySchema = z.object({
  file_type: fileTypeSchema,
  name: z.string(),
});

/**
 * Whether a monitor is driven in HDR10: BT.2020 primaries with the PQ
 * transfer function. See `docs/COLOR.md`.
 */
export const displayHdrSchema = z.enum(["unsupported", "off", "on"]);

/**
 * One display, in logical units (CSS pixels).
 *
 * Positions share one desktop-wide space whose origin is the top-left of the
 * displays' bounding box, so they are never negative.
 */
export const displayInfoSchema = z.object({
  adaptive_sync: adaptiveSyncSchema.prefault("unsupported"),
  hdr: displayHdrSchema.prefault("unsupported"),
  mode: z
    .array(z.number().int().min(0).max(4_294_967_295))
    .min(2)
    .max(2)
    .prefault([0, 0]),
  name: z.string(),
  peak_luminance: z.number().int().min(0).max(4_294_967_295).prefault(0),
  position: z
    .array(z.number().int().min(-2_147_483_648).max(2_147_483_647))
    .min(2)
    .max(2),
  refresh_mhz: z.number().int().min(0).max(4_294_967_295).prefault(0),
  scale: z.number().int().min(0).max(4_294_967_295),
  sdr_white: z.number().int().min(0).max(4_294_967_295).prefault(0),
  size: z.array(z.number().int().min(0).max(4_294_967_295)).min(2).max(2),
  transform: displayTransformSchema.prefault("normal"),
});

/** [`SiteAccess`] other than a list of sites. */
export const siteAccessModeSchema = z.enum(["on_click", "all_sites"]);

/**
 * Which sites an extension runs on: a mode, or only the hosts listed (each
 * also as `*.host` for its subdomains).
 */
export const siteAccessSchema = z.union([
  siteAccessModeSchema,
  z.array(z.string()),
]);

/**
 * One extension's chrome://extensions settings, in
 * [`HostMessage::Extensions`]. Each is left as the user set it when absent,
 * as is a command `commands` leaves out.
 */
export const extensionSettingsSchema = z.object({
  commands: z.record(z.string(), z.string()).optional(),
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

/** One answer a [`FileChoice`] offers. */
export const fileChoiceOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
});

/**
 * A question asked beside the files. No options means a checkbox, answered
 * `"true"` or `"false"`.
 */
export const fileChoiceSchema = z.object({
  id: z.string(),
  initial: z.string(),
  label: z.string(),
  options: z.array(fileChoiceOptionSchema),
});

/** A named group of accepted extensions, such as "Images". */
export const fileFilterSchema = z.object({
  extensions: z.array(z.string()),
  name: z.string(),
});

/** Which `FileChooser` method asked. */
export const fileChooserModeSchema = z.enum(["open", "save", "save_files"]);

/**
 * A file chooser, in the shell's terms: the compositor has turned the
 * portal's globs, MIME types and byte-string paths into these.
 */
export const fileChooserDialogSchema = z.object({
  accept_label: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  choices: z.array(fileChoiceSchema),
  current_filter: z
    .number()
    .int()
    .min(0)
    .max(4_294_967_295)
    .nullish()
    .transform((value) => value ?? undefined),
  current_folder: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  current_name: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  directory: z.boolean(),
  files: z.array(z.string()),
  filters: z.array(fileFilterSchema),
  home: z.string(),
  mode: fileChooserModeSchema,
  multiple: z.boolean(),
  title: z.string(),
});

/** An icon found by name. */
export const foundIconSchema = z.object({
  name: z.string(),
  symbolic: z.boolean(),
  url: z.string(),
});

/** A monitor of a [`FrozenDesk`]. */
export const shotAreaSchema = z.object({
  area: shotRectSchema,
  description: z.string(),
  name: z.string(),
});

/**
 * An open window of a [`FrozenDesk`], whether or not it is on screen.
 *
 * The shell knows where it draws each window, so it finds a shown one on
 * the frame itself. One it does not show is saved from its own last frame;
 * see [`PortalAnswer::ScreenshotWindow`].
 */
export const shotWindowSchema = z.object({
  app_id: z.string(),
  id: z.string(),
  title: z.string(),
});

/** A frame of the whole desk, frozen while the user picks from it. */
export const frozenDeskSchema = z.object({
  desk: deskRectSchema,
  frame: z.string(),
  height: z.number().int().min(0).max(4_294_967_295),
  monitors: z.array(shotAreaSchema),
  width: z.number().int().min(0).max(4_294_967_295),
  windows: z.array(shotWindowSchema),
});

/**
 * A shortcut an application holds, as [`HostMessage::GlobalShortcutList`]
 * lists it.
 */
export const globalShortcutSchema = z.object({
  app_id: z.string(),
  chord: z.string(),
  description: z.string(),
});

/**
 * What a sandbox engine said about a client when it created its
 * `wp_security_context_v1`. Each is `None` when the engine did not say.
 */
export const sandboxSchema = z.object({
  app_id: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  engine: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  instance_id: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
});

/**
 * The process on the far end of a client's connection.
 *
 * The kernel records it at `connect(2)` (`SO_PEERCRED`), so the client cannot
 * forge it, unlike its app id or title.
 */
export const ownerSchema = z.object({
  gid: z.number().int().min(0).max(4_294_967_295),
  pid: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  pidfd_inode: z
    .number()
    .int()
    .min(0)
    .nullish()
    .transform((value) => value ?? undefined),
  sandbox: sandboxSchema.nullish().transform((value) => value ?? undefined),
  uid: z.number().int().min(0).max(4_294_967_295),
});

/** What a client asked the pointer to do over its window. */
export const pointerConstraintSchema = z.enum(["lock", "confine"]);

/** A rectangle of a window's surface, in its surface-local units. */
export const surfaceRectSchema = z.object({
  height: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  width: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  x: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  y: z.number().int().min(-2_147_483_648).max(2_147_483_647),
});

/**
 * A lit monitor as a display profile names it. See
 * [`HostMessage::Monitors`].
 */
export const monitorInfoSchema = z.object({
  hdr: displayHdrSchema,
  mode: z.array(z.number().int().min(0).max(4_294_967_295)).min(2).max(2),
  names: z.array(z.string()),
});

/**
 * A display as `domicile list-displays` prints it. See
 * [`HostMessage::DisplayList`].
 */
export const listedDisplaySchema = z.object({
  adaptive_sync: adaptiveSyncSchema.prefault("unsupported"),
  hdr: displayHdrSchema.prefault("unsupported"),
  lit: z.boolean(),
  mode: z
    .array(z.number().int().min(0).max(4_294_967_295))
    .min(2)
    .max(2)
    .prefault([0, 0]),
  name: z.string(),
  names: z.array(z.string()),
  peak_luminance: z.number().int().min(0).max(4_294_967_295).prefault(0),
  position: z
    .array(z.number().int().min(-2_147_483_648).max(2_147_483_647))
    .min(2)
    .max(2),
  refresh_mhz: z.number().int().min(0).max(4_294_967_295).prefault(0),
  scale: z.number().int().min(0).max(4_294_967_295),
  sdr_white: z.number().int().min(0).max(4_294_967_295).prefault(0),
  size: z.array(z.number().int().min(0).max(4_294_967_295)).min(2).max(2),
  transform: displayTransformSchema.prefault("normal"),
});

/**
 * A view a [`ListedWindow`] holds: a page the app placed in the window's
 * page, which `domicile call-devtools --view` drives.
 */
export const listedViewSchema = z.object({
  id: z.string(),
  position: z
    .array(z.number().int().min(-2_147_483_648).max(2_147_483_647))
    .min(2)
    .max(2),
  size: z
    .array(z.number().int().min(-2_147_483_648).max(2_147_483_647))
    .min(2)
    .max(2),
});

/**
 * A window as `domicile list-windows` prints it. See
 * [`HostMessage::WindowList`].
 */
export const listedWindowSchema = z.object({
  app: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  engine_id: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  focused: z.boolean(),
  focused_by: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  held_by: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  id: z.string(),
  kind: windowKindSchema,
  pid: z
    .number()
    .int()
    .min(-2_147_483_648)
    .max(2_147_483_647)
    .nullish()
    .transform((value) => value ?? undefined),
  private: z.boolean(),
  size: z
    .array(z.number())
    .min(2)
    .max(2)
    .nullish()
    .transform((value) => value ?? undefined),
  title: z.string(),
  urgent: z.boolean(),
  url: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  views: z.array(listedViewSchema).prefault([]),
});

/** How an input device is attached. See [`ListedInput`]. */
export const inputConnectionSchema = z.enum([
  "usb",
  "bluetooth",
  "unknown",
  "internal",
]);

/** What an input device is. See [`ListedInput`]. */
export const inputKindSchema = z.enum([
  "keyboard",
  "mouse",
  "touchpad",
  "touchscreen",
  "pointing-stick",
  "tablet",
  "other",
]);

/**
 * An input device as `domicile list-inputs` prints it. See
 * [`HostMessage::InputList`]. A device that is both, like a keyboard with a
 * touchpad, is listed once for each kind under one id.
 */
export const listedInputSchema = z.object({
  connection: inputConnectionSchema,
  id: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  kind: inputKindSchema,
  name: z.string(),
  product: z.number().int().min(0).max(65_535),
  sys_path: z.string(),
  vendor: z.number().int().min(0).max(65_535),
});

/** One system tray icon. */
export const trayItemSchema = z.object({
  bus: z.string(),
  icon: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  id: z.string(),
  item_is_menu: z.boolean(),
  menu: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  title: z.string(),
});

/** One button of a [`Notification`]. */
export const notificationActionSchema = z.object({
  key: z.string(),
  label: z.string(),
});

/** A notification's `urgency` hint. */
export const urgencySchema = z.enum(["low", "normal", "critical"]);

/** One notification. */
export const notificationSchema = z.object({
  actions: z.array(notificationActionSchema),
  app_name: z.string(),
  body: z.string(),
  browser_window: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  clickable: z.boolean(),
  icon: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  id: z.number().int().min(0).max(4_294_967_295),
  summary: z.string(),
  time: z.number().int().min(0),
  timeout_ms: z
    .number()
    .int()
    .min(0)
    .max(4_294_967_295)
    .nullish()
    .transform((value) => value ?? undefined),
  urgency: urgencySchema,
});

/**
 * An agent the user let reach the whole desk without asking again, until
 * [`SystemRequest::ForgetAgent`].
 */
export const rememberedAgentSchema = z.object({
  agent: z.string(),
  last_used_ms: z.number().int().min(0),
});

/** The agents the desk knows: those let in now, and those let in for good. */
export const knownAgentsSchema = z.object({
  connected: z.array(connectedAgentSchema),
  remembered: z.array(rememberedAgentSchema),
});

/**
 * An application installed on the desk, from its desktop entry's
 * unlocalized keys. See
 * <https://specifications.freedesktop.org/desktop-entry-spec/latest/>.
 */
export const installedAppSchema = z.object({
  command: z.array(z.string()),
  comment: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  generic_name: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  icon: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  id: z.string(),
  keywords: z.array(z.string()),
  mime_types: z.array(z.string()),
  name: z.string(),
  no_display: z.boolean(),
  origin: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  preview: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  terminal: z.boolean(),
  window_class: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
});

/** An application that opens a file, and the argv it opens the file with. */
export const openerSchema = z.object({
  app: installedAppSchema,
  command: z.array(z.string()),
});

/** The kinds of [`SystemError`] a shell can act on. */
export const systemErrorKindSchema = z.enum([
  "not_found",
  "permission_denied",
  "already_exists",
  "not_a_directory",
  "is_a_directory",
  "other",
  "invalid_input",
  "locked",
  "dbus",
  "canceled",
  "compositor_gone",
]);

/** Why a system call failed. */
export const systemErrorSchema = z.object({
  kind: systemErrorKindSchema,
  message: z.string(),
});

/** The answer to a [`SystemRequest`]. */
export const systemReplySchema = z.union([
  z.object({
    data: z.string(),
    kind: z.literal("read"),
  }),
  z.object({
    kind: z.literal("written"),
  }),
  z.object({
    kind: z.literal("created"),
  }),
  z.object({
    entries: z.array(dirEntrySchema),
    kind: z.literal("entries"),
  }),
  z.object({
    file_type: fileTypeSchema,
    kind: z.literal("stat"),
    modified_ms: z
      .number()
      .int()
      .min(0)
      .nullish()
      .transform((value) => value ?? undefined),
    real_path: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    size: z.number().int().min(0),
  }),
  z.object({
    body: z.string(),
    kind: z.literal("returned"),
    signature: z.string(),
  }),
  z.object({
    kind: z.literal("started"),
  }),
  z.object({
    kind: z.literal("saved"),
    path: z.string(),
  }),
  z.object({
    kind: z.literal("copied"),
  }),
  z.object({
    frame: z.string(),
    kind: z.literal("preview"),
  }),
  z.object({
    kind: z.literal("login_form"),
    password: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    username: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    kind: z.literal("sent"),
    output: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    kind: z.literal("set"),
  }),
  z.object({
    kind: z.literal("virtual_monitor"),
    output: z.string(),
  }),
  z.object({
    kind: z.literal("agent"),
    reach: agentReachSchema,
    session: z.number().int().min(0).max(4_294_967_295),
  }),
  knownAgentsSchema.extend(
    z.object({
      kind: z.literal("agents"),
    }).shape,
  ),
  z.object({
    apps: z.array(installedAppSchema),
    kind: z.literal("apps"),
  }),
  z.object({
    content_type: z.string(),
    kind: z.literal("openers"),
    openers: z.array(openerSchema),
  }),
  z.object({
    ids: z.array(z.string()),
    kind: z.literal("default_apps"),
  }),
  z.object({
    apps: z.array(appNameSchema),
    kind: z.literal("app_names"),
  }),
  z.object({
    icons: z.array(foundIconSchema),
    kind: z.literal("icons"),
  }),
  z.object({
    argv: z
      .array(z.string())
      .nullish()
      .transform((value) => value ?? undefined),
    kind: z.literal("desk_terminal"),
  }),
  z.object({
    error: systemErrorSchema,
    kind: z.literal("failed"),
  }),
]);

/** One of a process's output streams. */
export const streamSchema = z.enum(["stdout", "stderr"]);

/** Why the lock did not take a passphrase. See `docs/LOCK.md`. */
export const unlockRefusalSchema = z.enum([
  "wrong_passphrase",
  "unverifiable",
  "too_soon",
]);

/**
 * The edges a client's resize drag pulls, as `xdg_toplevel.resize_edge`
 * names them.
 */
export const resizeEdgesSchema = z.enum([
  "top",
  "bottom",
  "left",
  "right",
  "top_left",
  "top_right",
  "bottom_left",
  "bottom_right",
]);

/**
 * What a client asked of its window. The compositor only reports it; the
 * shell grants it with [`SystemRequest::SetWindowStates`].
 */
export const windowRequestSchema = z.union([
  z.object({
    kind: z.literal("maximize"),
  }),
  z.object({
    kind: z.literal("unmaximize"),
  }),
  z.object({
    display: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    kind: z.literal("fullscreen"),
  }),
  z.object({
    kind: z.literal("unfullscreen"),
  }),
  z.object({
    kind: z.literal("minimize"),
  }),
  z.object({
    kind: z.literal("move"),
  }),
  z.object({
    edges: resizeEdgesSchema,
    kind: z.literal("resize"),
  }),
]);

/** One of the keymaps [`SystemEvent::Keymaps`] lists. */
export const listedKeymapSchema = z.object({
  description: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  name: z.string(),
});

/** Something a running watch or process produced. */
export const systemEventSchema = z.union([
  z.object({
    data: z.string(),
    kind: z.literal("output"),
    stream: streamSchema,
  }),
  z.object({
    kind: z.literal("changed"),
    path: z.string(),
  }),
  z.object({
    kind: z.literal("device_changed"),
    subsystem: z.string(),
  }),
  z.object({
    kind: z.literal("missed"),
  }),
  z.object({
    agent: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    command: z.array(z.string()),
    kind: z.literal("shell_command"),
    sent: z.number().int().min(0),
    window: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    command: z.array(z.string()),
    kind: z.literal("complete_shell_command"),
    sent: z.number().int().min(0),
  }),
  z.object({
    app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    kind: z.literal("link"),
    url: z.string(),
  }),
  z.object({
    idle: z.boolean(),
    kind: z.literal("idle"),
  }),
  z.object({
    failures: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("unlock_refused"),
    refusal: unlockRefusalSchema,
    retry_in_ms: z.number().int().min(0),
  }),
  z.object({
    app_id: z.string(),
    kind: z.literal("window_request"),
    request: windowRequestSchema,
  }),
  z.object({
    app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    kind: z.literal("bell"),
  }),
  z.object({
    kind: z.literal("agent_reach"),
    reach: agentReachSchema,
  }),
  z.object({
    active: z.string(),
    keymaps: z.array(listedKeymapSchema),
    kind: z.literal("keymaps"),
  }),
  z.object({
    holders: z.array(z.string()),
    kind: z.literal("idle_holds"),
  }),
  z.object({
    asleep: z.boolean(),
    kind: z.literal("displays_asleep"),
  }),
  z.object({
    field: textFieldSchema,
    kind: z.literal("keyboard_field"),
  }),
  z.object({
    body: z.string(),
    interface: z.string(),
    kind: z.literal("signal"),
    member: z.string(),
    path: z.string(),
    sender: z.string(),
    signature: z.string(),
  }),
]);

/** How a watch or process ended. */
export const systemEndSchema = z.union([
  z.object({
    code: z
      .number()
      .int()
      .min(-2_147_483_648)
      .max(2_147_483_647)
      .nullish()
      .transform((value) => value ?? undefined),
    kind: z.literal("exited"),
    signal: z
      .number()
      .int()
      .min(-2_147_483_648)
      .max(2_147_483_647)
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    kind: z.literal("stopped"),
  }),
  z.object({
    error: systemErrorSchema,
    kind: z.literal("failed"),
  }),
]);

/** A session change an [`Inhibition`] holds off. */
export const inhibitedSchema = z.enum(["logout", "user_switch", "suspend"]);

/** What an application's inhibitor holds off, and why. */
export const inhibitionSchema = z.object({
  reason: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  what: z.array(inhibitedSchema),
});

/** What a RemoteDesktop session asks to control. */
export const remoteDesktopDialogSchema = z.object({
  clipboard: z.boolean(),
  devices: devicesSchema,
});

/** What an InputCapture session asks to take. */
export const inputCaptureDialogSchema = z.object({
  devices: devicesSchema,
});

/** One shortcut a [`ShortcutsDialog`] reviews. */
export const proposedShortcutSchema = z.object({
  description: z.string(),
  id: z.string(),
  trigger: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
});

/** A chord another application holds. */
export const takenChordSchema = z.object({
  app_id: z.string(),
  chord: z.string(),
});

/**
 * The shortcuts an application asks to bind, for the user to accept, change
 * or clear.
 */
export const shortcutsDialogSchema = z.object({
  shortcuts: z.array(proposedShortcutSchema),
  taken: z.array(takenChordSchema),
});

/** Where a Wallpaper portal picture goes: the portal's `set-on`. */
export const wallpaperTargetSchema = z.enum([
  "background",
  "lockscreen",
  "both",
]);

/** A `SetWallpaperURI` with `show-preview`. */
export const wallpaperDialogSchema = z.object({
  path: z.string(),
  set_on: wallpaperTargetSchema,
});

/** What a launcher starts: the portal's `launcher_type`. */
export const launcherTypeSchema = z.enum(["application", "webapp"]);

/** A `PrepareInstall`: the launcher an application would install. */
export const launcherDialogSchema = z.object({
  editable_name: z.boolean(),
  icon: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  launcher_type: launcherTypeSchema,
  name: z.string(),
  target: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
});

/** One USB device, named as udev names it. */
export const usbDeviceSchema = z.object({
  id: z.string(),
  product: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  vendor: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  writable: z.boolean(),
});

/** An `AcquireDevices`: the devices an application would open. */
export const usbDialogSchema = z.object({
  devices: z.array(usbDeviceSchema),
});

/** A screen cast source picker's choices. */
export const screenCastDialogSchema = z.object({
  browser_windows: z.boolean(),
  desk: frozenDeskSchema.nullish().transform((value) => value ?? undefined),
  multiple: z.boolean(),
  region: z.boolean(),
  sources: z.array(castSourceSchema),
});

/** A paper size. */
export const mediaSchema = z.object({
  label: z.string(),
  name: z.string(),
});

/**
 * A CUPS queue and the options it supports. An empty list means the
 * printer takes no choice of that option.
 */
export const printerSchema = z.object({
  color_modes: z.array(colorModeSchema),
  copies_max: z.number().int().min(0).max(4_294_967_295),
  description: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  initial: printOptionsSchema,
  media: z.array(mediaSchema),
  name: z.string(),
  orientations: z.array(orientationSchema),
  page_ranges: z.boolean(),
  qualities: z.array(printQualitySchema),
  sides: z.array(sidesSchema),
});

/**
 * A print dialog: the printers CUPS offers, each with what it supports, and
 * saving to a PDF.
 */
export const printDialogSchema = z.object({
  accept_label: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  home: z.string(),
  pdf: printerSchema,
  printer: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  printers: z.array(printerSchema),
  title: z.string(),
});

/** A dialog an application asked for through a portal. */
export const portalRequestSchema = z.union([
  z.object({
    app_id: z.string(),
    body: accessDialogSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("access"),
    parent_app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    app_id: z.string(),
    body: appChooserDialogSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("app_chooser"),
    parent_app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    app_id: z.string(),
    body: fileChooserDialogSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("file_chooser"),
    parent_app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    app_id: z.string(),
    body: inhibitionSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("inhibit"),
    parent_app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    app_id: z.string(),
    body: remoteDesktopDialogSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("remote_desktop"),
    parent_app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    app_id: z.string(),
    body: inputCaptureDialogSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("input_capture"),
    parent_app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    app_id: z.string(),
    body: accountDialogSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("account"),
    parent_app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    app_id: z.string(),
    body: shortcutsDialogSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("global_shortcuts"),
    parent_app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    app_id: z.string(),
    body: wallpaperDialogSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("wallpaper"),
    parent_app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    app_id: z.string(),
    body: launcherDialogSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("dynamic_launcher"),
    parent_app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    app_id: z.string(),
    body: usbDialogSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("usb"),
    parent_app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    app_id: z.string(),
    body: screenCastDialogSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("screen_cast"),
    parent_app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    app_id: z.string(),
    body: printDialogSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("print"),
    parent_app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    app_id: z.string(),
    body: frozenDeskSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("screenshot"),
    parent_app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    app_id: z.string(),
    body: frozenDeskSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("pick_color"),
    parent_app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
  z.object({
    app_id: z.string(),
    body: agentDialogSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    kind: z.literal("agent"),
    parent_app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
  }),
]);

/**
 * The pictures applications set through the Wallpaper portal, as absolute
 * paths the shell reads with `read_file`. Absent where none was set.
 */
export const portalWallpaperSchema = z.object({
  background: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  lockscreen: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
});

/** Messages sent from the host to the chrome (in-page client). */
export const hostMessageSchema = z.union([
  z.object({
    protocol_version: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("welcome"),
  }),
  z.object({
    alt: z.boolean(),
    ctrl: z.boolean(),
    logo: z.boolean(),
    shift: z.boolean(),
    type: z.literal("modifiers"),
  }),
  z.object({
    already_open: z.boolean().optional(),
    app_id: z.string(),
    client_frame: z.boolean(),
    desktop_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    dialog: z.boolean(),
    frame: z.number().int().min(0).max(4_294_967_295).optional(),
    owner: ownerSchema,
    size: z.array(z.number()).min(2).max(2),
    title: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    toplevel_id: z.string(),
    transient_for: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    type: z.literal("app_appeared"),
  }),
  z.object({
    toplevel_ids: z.record(z.string(), z.string()),
    type: z.literal("browser_toplevel_ids"),
  }),
  z.object({
    app_id: z.string(),
    title: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    type: z.literal("app_titled"),
  }),
  z.object({
    app_id: z.string(),
    desktop_id: z.string(),
    type: z.literal("app_desktop_id"),
  }),
  z.object({
    app_id: z.string(),
    size: z.array(z.number()).min(2).max(2),
    type: z.literal("app_resized"),
  }),
  z.object({
    app_id: z.string(),
    frames: z.array(appFrameSchema).optional(),
    grab: z.boolean(),
    parent: z.string(),
    position: z.array(z.number()).min(2).max(2),
    size: z.array(z.number()).min(2).max(2),
    type: z.literal("popup_placed"),
  }),
  z.object({
    app_id: z.string(),
    size: z.array(z.number()).min(2).max(2),
    type: z.literal("app_min_size"),
  }),
  z.object({
    app_id: z.string(),
    size: z.array(z.number()).min(2).max(2),
    type: z.literal("app_max_size"),
  }),
  z.object({
    app_id: z.string(),
    type: z.literal("app_closed"),
  }),
  z.object({
    app_id: z.string(),
    cursor: cursorShapeSchema,
    image: appCursorImageSchema
      .nullish()
      .transform((value) => value ?? undefined),
    type: z.literal("app_cursor"),
  }),
  z.object({
    app_id: z.string(),
    constraint: pointerConstraintSchema
      .nullish()
      .transform((value) => value ?? undefined),
    region: z
      .array(surfaceRectSchema)
      .nullish()
      .transform((value) => value ?? undefined),
    type: z.literal("app_pointer_constraint"),
  }),
  z.object({
    app_id: z.string(),
    type: z.literal("app_presented"),
  }),
  z.object({
    app_id: z.string(),
    suspended: z.boolean(),
    type: z.literal("app_suspended"),
  }),
  z.object({
    app_id: z.string(),
    transient_for: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    type: z.literal("app_transient_for"),
  }),
  z.object({
    anchor: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    app_id: z.string(),
    type: z.literal("app_anchored"),
  }),
  z.object({
    app_id: z.string(),
    from: z.string(),
    type: z.literal("app_launched_from"),
  }),
  z.object({
    app_id: z.string(),
    type: z.literal("app_urgent"),
    urgent: z.boolean(),
  }),
  z.object({
    app_id: z.string(),
    inhibits: z.boolean(),
    type: z.literal("app_inhibits_shortcuts"),
  }),
  z.object({
    displays: z.array(displayInfoSchema),
    type: z.literal("displays"),
  }),
  z.object({
    monitors: z.array(monitorInfoSchema),
    type: z.literal("monitors"),
  }),
  z.object({
    displays: z.array(listedDisplaySchema),
    type: z.literal("display_list"),
  }),
  z.object({
    type: z.literal("window_list"),
    windows: z.array(listedWindowSchema),
  }),
  desktopStatusSchema.extend(
    z.object({
      type: z.literal("status"),
    }).shape,
  ),
  z.object({
    commands: z.array(shellCommandHelpSchema),
    type: z.literal("shell_command_list"),
  }),
  z.object({
    bindings: z.array(shellBindingSchema),
    type: z.literal("shell_binding_list"),
  }),
  z.object({
    shortcuts: z.array(globalShortcutSchema),
    type: z.literal("global_shortcut_list"),
  }),
  z.object({
    inputs: z.array(listedInputSchema),
    type: z.literal("input_list"),
  }),
  z.object({
    local_seconds: z.number().int().min(0),
    seconds: z.number().int().min(0),
    type: z.literal("idle_time"),
  }),
  z.object({
    refused: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    type: z.literal("window_acted"),
  }),
  z.object({
    refused: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    type: z.literal("display_configured"),
  }),
  z.object({
    overrides: z.array(configOverrideSchema),
    refused: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    type: z.literal("config_overrides"),
  }),
  z.object({
    times: z.number().int().min(0),
    type: z.literal("config_taken_up"),
  }),
  z.object({
    refused: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    type: z.literal("log_levels_set"),
  }),
  z.object({
    refused: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    shot: deskShotSchema.nullish().transform((value) => value ?? undefined),
    type: z.literal("desk_shot"),
  }),
  z.object({
    refused: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    type: z.literal("executed"),
  }),
  z.object({
    refused: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    type: z.literal("emulated"),
  }),
  z.object({
    refused: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    type: z.literal("window_asked"),
  }),
  z.object({
    keymap: z.string(),
    type: z.literal("keymap"),
  }),
  z.object({
    composing: z.boolean(),
    type: z.literal("input_method"),
  }),
  z.object({
    grabbed: z.boolean(),
    keystrokes: z.array(
      z.array(z.number().int().min(0).max(4_294_967_295)).min(2).max(2),
    ),
    modifiers: z.array(z.number().int().min(0).max(4_294_967_295)),
    type: z.literal("screen_reader_grabs"),
    watched: z.boolean(),
  }),
  z.object({
    commit: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    delete: z
      .array(z.number().int().min(0).max(4_294_967_295))
      .min(2)
      .max(2)
      .nullish()
      .transform((value) => value ?? undefined),
    preedit: preeditSchema.nullish().transform((value) => value ?? undefined),
    serial: z.number().int().min(0),
    type: z.literal("composition"),
  }),
  z.object({
    keycode: z.number().int().min(0).max(4_294_967_295),
    pressed: z.boolean(),
    serial: z.number().int().min(0),
    type: z.literal("key_passed"),
  }),
  z.object({
    settings: z.record(z.string(), extensionSettingsSchema),
    type: z.literal("extensions"),
    unpacked: z.array(z.string()),
    web_store: z.array(z.string()),
  }),
  z.object({
    block_in_electron_apps: z.boolean(),
    block_lists: z.array(z.string()),
    block_rules: z.array(z.string()),
    cookie_banner_lists: z.array(z.string()),
    default_private_profile: z.string(),
    default_profile: z.string(),
    profiles: z.array(browserProfileSchema),
    scriptlet_resources: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    sites: z.record(z.string(), z.string()),
    type: z.literal("browser_profiles"),
  }),
  z.object({
    enabled: z.boolean(),
    languages: z.array(z.string()),
    type: z.literal("spellcheck"),
  }),
  z.object({
    sites: z.array(z.string()),
    type: z.literal("force_dark"),
  }),
  z.object({
    app_id: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    type: z.literal("focus_changed"),
  }),
  z.object({
    app_id: z.string(),
    type: z.literal("focus_requested"),
  }),
  z.object({
    files: z.array(z.string()),
    indexing: z.boolean(),
    matched: z.number().int().min(0).max(4_294_967_295),
    query: z.string(),
    type: z.literal("found_files"),
  }),
  z.object({
    entries: z.array(clipboardEntrySchema),
    type: z.literal("clipboard"),
  }),
  z.object({
    seats: z.array(agentSeatSchema),
    type: z.literal("seats"),
  }),
  z.object({
    barred: z.array(z.string()).optional(),
    input: agentPageInputSchema,
    quiet: z.boolean().optional(),
    seat: z.string(),
    serial: z.number().int().min(0),
    type: z.literal("agent_input"),
  }),
  z.object({
    theme: themeSchema,
    type: z.literal("theme"),
  }),
  z.object({
    idle: z.boolean(),
    type: z.literal("idle"),
  }),
  z.object({
    locked: z.boolean(),
    type: z.literal("locked"),
  }),
  z.object({
    theme: themeSchema,
    type: z.literal("windows_theme"),
  }),
  appearanceSchema.extend(
    z.object({
      type: z.literal("appearance"),
    }).shape,
  ),
  z.object({
    items: z.array(trayItemSchema),
    type: z.literal("tray"),
  }),
  z.object({
    items: z.array(notificationSchema),
    type: z.literal("notifications"),
  }),
  z.object({
    keys: z.record(
      z.string(),
      z.array(z.number().int().min(0).max(4_294_967_295)),
    ),
    options: z.string(),
    type: z.literal("shell_config"),
  }),
  z.object({
    id: z.number().int().min(0).max(4_294_967_295),
    reply: systemReplySchema,
    type: z.literal("system_reply"),
  }),
  z.object({
    event: systemEventSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("system_event"),
  }),
  z.object({
    end: systemEndSchema,
    id: z.number().int().min(0).max(4_294_967_295),
    type: z.literal("system_end"),
  }),
  z.object({
    agents_full_control: z.boolean().optional(),
    capturing: z.array(capturingSchema).prefault([]),
    items: z.array(portalRequestSchema),
    shortcuts: z.array(boundShortcutSchema).optional(),
    type: z.literal("portal_requests"),
    wallpaper: portalWallpaperSchema.optional(),
  }),
]);

/** A line on the chrome socket: from the host or from the chrome. */
export const wireLineSchema = z.union([hostMessageSchema, chromeMessageSchema]);
