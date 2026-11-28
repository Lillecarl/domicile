// Writes the other sides of the chrome socket from `domicile-protocol`'s JSON
// Schema, `wire/protocol.schema.json`: the e2e harness's Zod schemas of every
// line, the SDK's of the lines its portal functions read and write and of the
// wire's closed sets of names, and the engine's copies of those sets (see
// `wire-enums.ts`).
//
//   bun run generate                           # in packages/chrome-sdk
//   bun codegen/generate-wire.ts <directory>   # each file into <directory>
//
// Rust's `domicile-protocol/tests/schema.rs` checks the schema is current, and
// `tests/test-wire-schemas-match-the-protocol.sh` checks these files are.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { formatted } from "./biome";
import type { RootSchema } from "./json-schema";
import { parseRootSchema } from "./json-schema";
import { jsonSchemaToTypeScript } from "./json-schema-to-typescript";
import { jsonSchemaToZod } from "./json-schema-to-zod";
import type { WireEnum } from "./wire-enums";
import { cppLists, idlEnum, mojomEnums } from "./wire-enums";

const ROOT = path.resolve(import.meta.dir, "../../..");
const SCHEMA = path.join(
  ROOT,
  "packages/domicile-protocol/wire/protocol.schema.json",
);

const GENERATED = [
  "Generated from `domicile-protocol/wire/protocol.schema.json` by",
  "`chrome-sdk/codegen/generate-wire.ts`. Do not edit. Change",
  "`packages/domicile-protocol`, write its schema afresh (see",
  "`tests/schema.rs` there) and run `bun run generate` in `packages/chrome-sdk`.",
  "",
];

/** A wire reads as a newer writer may have written: unknown keys dropped. */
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

const ENGINE = "packages/domicile-engine/src";
const BLINK_MODULE = `${ENGINE}/third_party/blink/renderer/modules/domicile`;

type Output = {
  /** Where it is checked in, from the repository. */
  readonly target: string;
  /** What it holds, from the root. */
  readonly write: (root: RootSchema, header: readonly string[]) => string;
  readonly about: readonly string[];
};

const OUTPUTS: readonly Output[] = [
  {
    about: [
      "The chrome socket's lines, both ways. A parse drops keys it does not know,",
      "so a newer compositor can add fields.",
    ],
    target: "packages/e2e-harness/src/wire.ts",
    write: (root, header) => jsonSchemaToZod(root, { header, reading: WIRE }),
  },
  {
    about: [
      "What a `portal_requests` push holds, which `portal-wire.ts` reads. Only",
      "these, so the engine layer bundles no more of the wire than it reads.",
    ],
    target: "packages/chrome-sdk/src/desktop/portal-wire-schemas.ts",
    write: (root, header) =>
      jsonSchemaToZod(root, {
        header,
        only: [
          "BoundShortcut",
          "Capturing",
          "PortalRequest",
          "PortalWallpaper",
        ],
        reading: WIRE,
      }),
  },
  {
    about: [
      "A portal answer as the compositor reads it, which `portal-wire.ts`",
      "writes. Types only, so the engine layer bundles nothing of it.",
    ],
    target: "packages/chrome-sdk/src/desktop/portal-wire-types.ts",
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
    target: "packages/chrome-sdk/src/wire-enums.ts",
    write: (root, header) =>
      jsonSchemaToZod(root, {
        header,
        only: WIRE_ENUMS.map((wire) => wire.definition),
        reading: WIRE,
      }),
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
  const root = parseRootSchema(JSON.parse(readFileSync(SCHEMA, "utf8")));
  for (const output of OUTPUTS) {
    const target = path.join(ROOT, output.target);
    const text = output.write(root, [...GENERATED, ...output.about]);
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
