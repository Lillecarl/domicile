// Generated from `platform/core/protocol/wire/protocol.schema.json` by
// `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change
// `platform/core/protocol`, write its schema afresh (see `tests/schema.rs`
// there) and run `bun run generate` in `platform/sdk/core`.
//
// What a `portal_requests` push holds, which `portal-wire.ts` reads. Only
// these, so the engine layer bundles no more of the wire than it reads.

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

/** A chord an application holds, as [`HostMessage::PortalRequests`] lists it. */
export const boundShortcutSchema = z.object({
  app_id: z.string(),
  chord: z.string(),
  id: z.number().int().min(0).max(4_294_967_295),
});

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

/**
 * Every portal dialog not yet answered, oldest first.
 *
 * The compositor is the `xdg-desktop-portal` backend; see
 * `docs/PORTALS.md`. Pushed as the full list on any change
 * and on connect, so a reloaded page still sees a pending dialog. The
 * shell answers with [`ChromeMessage::AnswerPortalRequest`].
 *
 * `capturing` lists the sessions that record the screen or control or
 * capture input, so the shell can show each one and stop it with
 * [`PortalAnswer::Stop`].
 * `shortcuts` lists the chords applications hold through the
 * GlobalShortcuts portal. The shell grabs each and sends
 * [`PortalAnswer::Pressed`] under its id when it fires, and
 * [`PortalAnswer::Released`] when it is let go.
 */
export const portalRequestsLineSchema = z.object({
  agents_full_control: z.boolean().optional(),
  capturing: z.array(capturingSchema).prefault([]),
  items: z.array(portalRequestSchema),
  shortcuts: z.array(boundShortcutSchema).optional(),
  type: z.literal("portal_requests"),
  wallpaper: portalWallpaperSchema.optional(),
});
