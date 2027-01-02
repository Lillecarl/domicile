// Writes the other sides of the chrome socket from `domicile-protocol`'s JSON
// Schema, `wire/protocol.schema.json`: the e2e harness's Zod schemas of every
// line, the SDK's of the lines its portal functions read and write and of the
// wire's closed sets of names, the engine's copies of those sets (see
// `wire-enums.ts`), and the engine's reader of the compositor's lines (see
// `wire-cpp.ts`).
//
//   bun run generate                           # in platform/sdk/core
//   bun codegen/generate-wire.ts <directory>   # each file into <directory>
//
// Rust's `domicile-protocol/tests/schema.rs` checks the schema is current, and
// `tests/test-wire-schemas-match-the-protocol.sh` checks these files are.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { formatted } from "./biome";
import { generateWebViewNames } from "./generate-webview-names";
import type { RootSchema } from "./json-schema";
import { parseRootSchema } from "./json-schema";
import { jsonSchemaToTypeScript } from "./json-schema-to-typescript";
import { jsonSchemaToZod } from "./json-schema-to-zod";
import type { ReaderOptions, WriterOptions } from "./wire-cpp";
import { readerOfLines, writerOfLines } from "./wire-cpp";
import type { WireEnum } from "./wire-enums";
import { cppLists, idlEnum, mojomEnums, withCopyright } from "./wire-enums";

const ROOT = path.resolve(import.meta.dir, "../../../..");
const SCHEMA = path.join(
  ROOT,
  "platform/core/protocol/wire/protocol.schema.json",
);

/** A schema the outputs are generated from, and what their headers say. */
type Source = {
  readonly schema: string;
  readonly generated: readonly string[];
};

const PROTOCOL: Source = {
  generated: [
    "Generated from `platform/core/protocol/wire/protocol.schema.json` by",
    "`platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change",
    "`platform/core/protocol`, write its schema afresh (see `tests/schema.rs`",
    "there) and run `bun run generate` in `platform/sdk/core`.",
    "",
  ],
  schema: SCHEMA,
};

const COMMAND: Source = {
  generated: [
    "Generated from `platform/core/launch/wire/command.schema.json` by",
    "`platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change",
    "`platform/core/launch/src/command.rs`, write its schema afresh (see",
    "`tests/command_schema.rs` there) and run `bun run generate` in",
    "`platform/sdk/core`.",
    "",
  ],
  schema: path.join(ROOT, "platform/core/launch/wire/command.schema.json"),
};

/** A wire reads as a newer writer may have written: unknown keys dropped. */
const APP_HOST: Source = {
  generated: [
    "Generated from `platform/app-runtimes/host/wire/app-host.schema.json` by",
    "`platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change",
    "`platform/app-runtimes/host/src/lib.rs`, write its schema afresh (see",
    "`tests/app_host_schema.rs` there) and run `bun run generate` in",
    "`platform/sdk/core`.",
    "",
  ],
  schema: path.join(
    ROOT,
    "platform/app-runtimes/host/wire/app-host.schema.json",
  ),
};

const SCANNER: Source = {
  generated: [
    "Generated from `platform/media/scanner/wire/scanner.schema.json` by",
    "`platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change",
    "`platform/media/scanner/src/wire.rs`, write its schema afresh (see",
    "`tests/scanner_schema.rs` there) and run `bun run generate` in",
    "`platform/sdk/core`.",
    "",
  ],
  schema: path.join(ROOT, "platform/media/scanner/wire/scanner.schema.json"),
};

/** Written by hand: only TypeScript and C++ speak the Electron socket. */
const ELECTRON: Source = {
  generated: [
    "Generated from `platform/app-runtimes/electron/wire/electron.schema.json`",
    "by `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change the",
    "schema and run `bun run generate` in `platform/sdk/core`.",
    "",
  ],
  schema: path.join(
    ROOT,
    "platform/app-runtimes/electron/wire/electron.schema.json",
  ),
};

const WIRE = {
  unknownKeys: "ignore",
  unsetWithoutDefault: "optional",
} as const;

const CURSOR_SHAPE: WireEnum = {
  about: "The cursors a client can ask for",
  definition: "CursorShape",
  macro: "DOMICILE_CURSOR_SHAPES",
};

const DISPLAY_TRANSFORM: WireEnum = {
  about: "Which way up a monitor is",
  definition: "DisplayTransform",
  macro: "DOMICILE_DISPLAY_TRANSFORMS",
};

const THEME: WireEnum = {
  about: "Whether the desktop is drawn dark or light",
  definition: "Theme",
  macro: "DOMICILE_THEMES",
};

const WIRE_ENUMS = [CURSOR_SHAPE, DISPLAY_TRANSFORM, THEME];

/**
 * Closed sets of names only shells read, which the engine has no copy of.
 * They have a file of their own: the engine's layer bundles `wire-enums.ts`,
 * and a zod enum there is in the bundle whether or not the layer reads it.
 */
const SHELL_ENUMS = ["PointerConstraint"];

const ENGINE = "platform/core/engine/src";

/**
 * The compositor's lines the engine's control channel reads into C++ structs.
 * The rest it relays to the page as they arrived.
 */
const HOST_LINES: Omit<ReaderOptions, "header"> = {
  name: "HostLine",
  path: "components/domicile/common/host_lines.h",
  reads: [
    "keymap",
    "extensions",
    "browser_profiles",
    "force_dark",
    "spellcheck",
    "input_method",
    "screen_reader_grabs",
    "agent_input",
    "composition",
    "key_passed",
    "welcome",
    "app_titled",
    "app_desktop_id",
    "app_inhibits_shortcuts",
    "app_appeared",
    "browser_toplevel_ids",
    "app_min_size",
    "app_max_size",
    "popup_placed",
    "app_resized",
    "app_transient_for",
    "app_anchored",
    "app_launched_from",
    "app_urgent",
    "app_closed",
    "app_cursor",
    "app_pointer_constraint",
    "app_presented",
    "app_suspended",
    "modifiers",
    "displays",
    "found_files",
    "theme",
    "windows_theme",
    "appearance",
    "clipboard",
    "seats",
    "tray",
    "notifications",
    "idle",
    "locked",
    "focus_changed",
    "focus_requested",
  ],
  union: "HostMessage",
};

/**
 * The lines the engine writes itself: to the compositor, and the
 * `app_closed`s it tells the page when the compositor hangs up. The page's
 * own, and those that carry what the page wrote (`system_request`,
 * `answer_portal_request`), go as the page wrote them.
 */
const WRITTEN_LINES: Omit<WriterOptions, "header" | "beside"> = {
  lines: [
    {
      name: "ChromeLine",
      union: "ChromeMessage",
      writes: [
        "hello",
        "app_hello",
        "spawn",
        "desk_cursor",
        "agent_input_reached",
        "person_in_agents_window",
        "answer_agent",
        "text_input",
        "key_for_input_method",
        "screen_reader_key",
      ],
    },
    { name: HOST_LINES.name, union: HOST_LINES.union, writes: ["app_closed"] },
  ],
  path: "components/domicile/common/written_lines.h",
};

const WRITTEN_LINES_ABOUT = [
  "The lines the engine writes, as structs, and their writer to the JSON",
  "their reader reads. A type the compositor's lines hold too is",
  "`host_lines.h`'s.",
];

/** The writer, beside the reader whose types it reuses. */
const writtenLines = (root: RootSchema, header: readonly string[]) =>
  writerOfLines(root, {
    ...WRITTEN_LINES,
    beside: {
      path: HOST_LINES.path,
      reader: readerOfLines(root, {
        ...HOST_LINES,
        header: withCopyright(header),
      }),
    },
    header: withCopyright(header),
  });

/** Every line of the union `name`, by its tag. */
const linesOf = (root: RootSchema, name: string): readonly string[] => {
  const union = root.$defs[name];
  const tags = (union?.oneOf ?? union?.anyOf ?? []).map(
    (line) => line.properties?.type?.const,
  );
  if (tags.length === 0 || tags.some((tag) => tag === undefined)) {
    throw new Error(`${name} is not a union of lines tagged by \`type\``);
  }
  return tags.filter((tag): tag is string => tag !== undefined);
};

const COMMAND_NAMESPACE = "domicile::command_wire";

const COMMAND_LINES_PATH = "components/domicile/common/command_lines.h";

/** The engine's reader of every request the command socket carries. */
const commandLines = (root: RootSchema, header: readonly string[]) =>
  readerOfLines(root, {
    header: withCopyright(header),
    name: "Command",
    namespace: COMMAND_NAMESPACE,
    path: COMMAND_LINES_PATH,
    reads: linesOf(root, "Command"),
    union: "Command",
  });

/** The engine's writer of every reply, beside the reader of requests. */
const commandReplies = (root: RootSchema, header: readonly string[]) =>
  writerOfLines(root, {
    beside: { path: COMMAND_LINES_PATH, reader: commandLines(root, header) },
    header: withCopyright(header),
    lines: [{ name: "Reply", union: "Reply", writes: linesOf(root, "Reply") }],
    namespace: COMMAND_NAMESPACE,
    path: "components/domicile/common/command_replies.h",
  });

const COMMAND_LINES_ABOUT = [
  "The command socket's requests, as structs, and their reader: what",
  "`domicile` asks the engine. A key it does not know is ignored.",
];

const COMMAND_REPLIES_ABOUT = [
  "The engine's replies on the command socket, as structs, and their writer.",
  "A type the requests hold too is `command_lines.h`'s.",
];

const ELECTRON_NAMESPACE = "domicile::electron_wire";

const ELECTRON_LINES_PATH = "components/domicile/common/electron_lines.h";

/** The engine's reader of the lines electron-host writes. */
const electronLines = (root: RootSchema, header: readonly string[]) =>
  readerOfLines(root, {
    header: withCopyright(header),
    name: "Request",
    namespace: ELECTRON_NAMESPACE,
    path: ELECTRON_LINES_PATH,
    reads: linesOf(root, "ElectronRequest"),
    union: "ElectronRequest",
  });

/** The engine's writer of its own lines, beside the reader of the host's. */
const electronEvents = (root: RootSchema, header: readonly string[]) =>
  writerOfLines(root, {
    beside: { path: ELECTRON_LINES_PATH, reader: electronLines(root, header) },
    header: withCopyright(header),
    lines: [
      {
        name: "Event",
        union: "ElectronEvent",
        writes: linesOf(root, "ElectronEvent"),
      },
    ],
    namespace: ELECTRON_NAMESPACE,
    path: "components/domicile/common/electron_events.h",
  });

const ELECTRON_LINES_ABOUT = [
  "The Electron socket's lines electron-host writes, as structs, and their",
  "reader. A key it does not know is ignored.",
];

const ELECTRON_EVENTS_ABOUT = [
  "The engine's lines on the Electron socket, as structs, and their writer.",
  "A type electron-host's lines hold too is `electron_lines.h`'s.",
];

const HOST_LINES_ABOUT = [
  "The compositor's lines the control channel reads, as structs, and their",
  "reader. A key it does not know is ignored, as is an enum's name in a field",
  "with a default, so a newer compositor can add either.",
];
const BLINK_MODULE = `${ENGINE}/third_party/blink/renderer/modules/domicile`;

type Output = {
  /** The schema it is generated from: the protocol's, unless another. */
  readonly from?: Source;
  /** Where it is checked in, from the repository. */
  readonly target: string;
  /** What it holds, from the root. */
  readonly write: (root: RootSchema, header: readonly string[]) => string;
  readonly about: readonly string[];
};

const OUTPUTS: readonly Output[] = [
  {
    about: [
      "The engine's lines on the Electron socket, which electron-host parses. A",
      "parse drops keys it does not know, so a newer engine can add fields.",
    ],
    from: ELECTRON,
    target: "platform/app-runtimes/electron/src/engine-wire-schemas.ts",
    write: (root, header) =>
      jsonSchemaToZod(root, {
        header,
        only: ["ElectronEvent"],
        reading: WIRE,
      }),
  },
  {
    about: [
      "The lines electron-host writes on the Electron socket. Types only: the",
      "engine checks each line.",
    ],
    from: ELECTRON,
    target: "platform/app-runtimes/electron/src/engine-wire-types.ts",
    write: (root, header) =>
      jsonSchemaToTypeScript(root, {
        header,
        only: ["ElectronRequest"],
        optionalMayBeUndefined: true,
        readonlyArrays: true,
      }),
  },
  {
    about: ELECTRON_LINES_ABOUT,
    from: ELECTRON,
    target: `${ENGINE}/${ELECTRON_LINES_PATH}`,
    write: (root, header) => electronLines(root, header).header,
  },
  {
    about: ELECTRON_LINES_ABOUT,
    from: ELECTRON,
    target: `${ENGINE}/${ELECTRON_LINES_PATH.replace(/\.h$/, ".cc")}`,
    write: (root, header) => electronLines(root, header).source,
  },
  {
    about: ELECTRON_EVENTS_ABOUT,
    from: ELECTRON,
    target: `${ENGINE}/components/domicile/common/electron_events.h`,
    write: (root, header) => electronEvents(root, header).header,
  },
  {
    about: ELECTRON_EVENTS_ABOUT,
    from: ELECTRON,
    target: `${ENGINE}/components/domicile/common/electron_events.cc`,
    write: (root, header) => electronEvents(root, header).source,
  },
  {
    about: [
      "What `domicile-app-host` answers and tells an app, which the client",
      "parses. A parse drops keys it does not know, so a newer host can add",
      "fields.",
    ],
    from: APP_HOST,
    target: "platform/app-runtimes/client/src/wire-schemas.ts",
    write: (root, header) =>
      jsonSchemaToZod(root, {
        header,
        only: ["AppEvent", "AppReply"],
        reading: WIRE,
      }),
  },
  {
    about: [
      "What an app asks `domicile-app-host`, as the host reads it. Types only:",
      "the host checks each request.",
    ],
    from: APP_HOST,
    target: "platform/app-runtimes/client/src/wire-types.ts",
    write: (root, header) =>
      jsonSchemaToTypeScript(root, {
        header,
        only: ["AppRequest"],
        optionalMayBeUndefined: true,
        readonlyArrays: true,
      }),
  },
  {
    about: [
      "What `domicile-scanner` answers and tells the Scanner app, which parses",
      "it. A parse drops keys it does not know, so a newer service can add",
      "fields.",
    ],
    from: SCANNER,
    target: "apps/scanner/src/scanner-wire-schemas.ts",
    write: (root, header) =>
      jsonSchemaToZod(root, {
        header,
        only: ["ScannerEvent", "ScannerReply"],
        reading: WIRE,
      }),
  },
  {
    about: [
      "What the Scanner app asks `domicile-scanner`, as the service reads it.",
      "Types only: the service checks each request.",
    ],
    from: SCANNER,
    target: "apps/scanner/src/scanner-wire-types.ts",
    write: (root, header) =>
      jsonSchemaToTypeScript(root, {
        header,
        only: ["ScannerRequest"],
        optionalMayBeUndefined: true,
        readonlyArrays: true,
      }),
  },
  {
    about: [
      "The chrome socket's lines, both ways. A parse drops keys it does not know,",
      "so a newer compositor can add fields.",
    ],
    target: "tools/testing/harnesses/e2e/src/wire.ts",
    write: (root, header) => jsonSchemaToZod(root, { header, reading: WIRE }),
  },
  {
    about: [
      "What a `portal_requests` push holds, which `portal-wire.ts` reads. Only",
      "these, so the engine layer bundles no more of the wire than it reads.",
    ],
    target: "platform/sdk/core/src/desktop/portal-wire-schemas.ts",
    write: (root, header) =>
      jsonSchemaToZod(root, {
        header,
        lines: { types: ["portal_requests"], union: "HostMessage" },
        only: ["PortalRequest"],
        reading: WIRE,
      }),
  },
  {
    about: [
      "The compositor's answers to a system call, which `system-message.ts`",
      "reads. Only these, as a page hears only them.",
    ],
    target: "platform/sdk/core/src/system-wire-schemas.ts",
    write: (root, header) =>
      jsonSchemaToZod(root, {
        header,
        lines: {
          types: ["system_reply", "system_event", "system_end"],
          union: "HostMessage",
        },
        reading: WIRE,
      }),
  },
  {
    about: [
      "A `config_overrides` answer, which `config.ts` reads. Only it, so the",
      "engine layer bundles no more of the wire than it reads.",
    ],
    target: "platform/sdk/core/src/desktop/config-wire-schemas.ts",
    write: (root, header) =>
      jsonSchemaToZod(root, {
        header,
        lines: { types: ["config_overrides"], union: "HostMessage" },
        reading: WIRE,
      }),
  },
  {
    about: [
      "A portal answer as the compositor reads it, which `portal-wire.ts`",
      "writes. Types only, so the engine layer bundles nothing of it.",
    ],
    target: "platform/sdk/core/src/desktop/portal-wire-types.ts",
    write: (root, header) =>
      jsonSchemaToTypeScript(root, {
        header,
        only: ["PortalAnswer"],
        optionalMayBeUndefined: true,
      }),
  },
  {
    about: [
      "The wire's closed sets of names, which the engine's own copies of are",
      "generated beside this, so a shell parses what the engine hands it.",
    ],
    target: "platform/sdk/core/src/wire-enums.ts",
    write: (root, header) =>
      jsonSchemaToZod(root, {
        header,
        only: WIRE_ENUMS.map((wire) => wire.definition),
        reading: WIRE,
      }),
  },
  {
    about: [
      "The wire's closed sets of names that only shells read, so a shell",
      "parses what the compositor tells it. The engine has no copy of these.",
    ],
    target: "platform/sdk/core/src/shell-wire-enums.ts",
    write: (root, header) =>
      jsonSchemaToZod(root, { header, only: SHELL_ENUMS, reading: WIRE }),
  },
  {
    about: [
      "The lists the engine's codecs from a wire name to a `mojom` enum and back",
      "expand: `cursor_shape.h`, `display_transform.h` and `theme.h`.",
    ],
    target: `${ENGINE}/components/domicile/common/wire_enums.h`,
    write: (root, header) => cppLists(root, WIRE_ENUMS, header),
  },
  {
    about: [
      "The wire's closed sets of names as they cross between the engine's",
      "processes. Numbered by position, in the Rust enums' order.",
    ],
    target: `${ENGINE}/components/domicile/mojom/wire_enums.mojom`,
    write: (root, header) => mojomEnums(root, WIRE_ENUMS, header),
  },
  {
    about: HOST_LINES_ABOUT,
    target: `${ENGINE}/${HOST_LINES.path}`,
    write: (root, header) =>
      readerOfLines(root, { ...HOST_LINES, header: withCopyright(header) })
        .header,
  },
  {
    about: HOST_LINES_ABOUT,
    target: `${ENGINE}/${HOST_LINES.path.replace(/\.h$/, ".cc")}`,
    write: (root, header) =>
      readerOfLines(root, { ...HOST_LINES, header: withCopyright(header) })
        .source,
  },
  {
    about: WRITTEN_LINES_ABOUT,
    target: `${ENGINE}/${WRITTEN_LINES.path}`,
    write: (root, header) => writtenLines(root, header).header,
  },
  {
    about: WRITTEN_LINES_ABOUT,
    target: `${ENGINE}/${WRITTEN_LINES.path.replace(/\.h$/, ".cc")}`,
    write: (root, header) => writtenLines(root, header).source,
  },
  {
    about: COMMAND_LINES_ABOUT,
    from: COMMAND,
    target: `${ENGINE}/${COMMAND_LINES_PATH}`,
    write: (root, header) => commandLines(root, header).header,
  },
  {
    about: COMMAND_LINES_ABOUT,
    from: COMMAND,
    target: `${ENGINE}/${COMMAND_LINES_PATH.replace(/\.h$/, ".cc")}`,
    write: (root, header) => commandLines(root, header).source,
  },
  {
    about: COMMAND_REPLIES_ABOUT,
    from: COMMAND,
    target: `${ENGINE}/components/domicile/common/command_replies.h`,
    write: (root, header) => commandReplies(root, header).header,
  },
  {
    about: COMMAND_REPLIES_ABOUT,
    from: COMMAND,
    target: `${ENGINE}/components/domicile/common/command_replies.cc`,
    write: (root, header) => commandReplies(root, header).source,
  },
  {
    about: [],
    target: `${BLINK_MODULE}/domicile_cursor_shape.idl`,
    write: (root, header) =>
      idlEnum(
        root,
        CURSOR_SHAPE,
        "DomicileCursorShape",
        [
          "The cursors a client can ask the chrome to show over its window.",
          "",
          "The `wp_cursor_shape_v1` shapes, named by the CSS `cursor` keyword the",
          "chrome assigns, plus `none` for a hidden cursor. An enum, not a",
          "DOMString, so the bindings refuse a name CSS would silently ignore.",
        ],
        header,
      ),
  },
  {
    about: [],
    target: `${BLINK_MODULE}/domicile_theme.idl`,
    write: (root, header) =>
      idlEnum(
        root,
        THEME,
        "DomicileTheme",
        [
          "The desktop's light or dark theme.",
          "",
          "An enum rather than a `DOMString` because `setTheme()` takes it, so the",
          "bindings refuse an invalid value at the call. There is no `system`",
          "value: the compositor owns the theme.",
        ],
        header,
      ),
  },
];

/** What Biome formats; the engine's files are written as they are checked in. */
const isTypeScript = (target: string): boolean => target.endsWith(".ts");

const generate = (directory: string | undefined): void => {
  const roots = new Map(
    [PROTOCOL, COMMAND, APP_HOST, SCANNER, ELECTRON].map((source) => [
      source,
      parseRootSchema(JSON.parse(readFileSync(source.schema, "utf8"))),
    ]),
  );
  for (const output of OUTPUTS) {
    const from = output.from ?? PROTOCOL;
    const root = roots.get(from);
    if (root === undefined) {
      throw new Error(`no schema for ${output.target}`);
    }
    const target = path.join(ROOT, output.target);
    const text = output.write(root, [...from.generated, ...output.about]);
    writeFileSync(
      directory === undefined
        ? target
        : path.join(directory, path.basename(target)),
      isTypeScript(target)
        ? formatted(target, ["check", "--write"], text)
        : text,
    );
  }
};

generate(process.argv[2]);
// The `<webview>` element's names, from the SDK's lists rather than a schema.
generateWebViewNames(process.argv[2]);
