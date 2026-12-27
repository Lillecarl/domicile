// Generated from `platform/core/protocol/wire/protocol.schema.json` by
// `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change
// `platform/core/protocol`, write its schema afresh (see `tests/schema.rs`
// there) and run `bun run generate` in `platform/sdk/core`.
//
// The compositor's answers to a system call, which `system-message.ts`
// reads. Only these, as a page hears only them.

import { z } from "zod";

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

/** An application as its desktop entry names and draws it. */
export const appNameSchema = z.object({
  icon: z.string(),
  id: z.string(),
  name: z.string(),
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

/** An agent let in now. */
export const connectedAgentSchema = z.object({
  agent: z.string(),
  reach: agentReachSchema,
  session: z.number().int().min(0).max(4_294_967_295),
});

/** What a path is. */
export const fileTypeSchema = z.enum(["file", "directory", "symlink", "other"]);

/** One entry of a directory. */
export const dirEntrySchema = z.object({
  file_type: fileTypeSchema,
  name: z.string(),
});

/** An icon found by name. */
export const foundIconSchema = z.object({
  name: z.string(),
  symbolic: z.boolean(),
  url: z.string(),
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

/** A watch or process is over. The last message under its `id`. */
export const systemEndLineSchema = z.object({
  end: systemEndSchema,
  id: z.number().int().min(0).max(4_294_967_295),
  type: z.literal("system_end"),
});

/** Something a running watch or process produced. */
export const systemEventLineSchema = z.object({
  event: systemEventSchema,
  id: z.number().int().min(0).max(4_294_967_295),
  type: z.literal("system_event"),
});

/**
 * The answer to a [`ChromeMessage::SystemRequest`]. Every call that
 * starts something gets exactly one.
 */
export const systemReplyLineSchema = z.object({
  id: z.number().int().min(0).max(4_294_967_295),
  reply: systemReplySchema,
  type: z.literal("system_reply"),
});
