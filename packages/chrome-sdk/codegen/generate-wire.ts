// Writes the TypeScript sides of the chrome socket from `domicile-protocol`'s
// JSON Schema, `wire/protocol.schema.json`: the e2e harness's Zod schemas of
// every line, and the SDK's of the lines its portal functions read and write.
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
];

const generate = (directory: string | undefined): void => {
  const root = parseRootSchema(JSON.parse(readFileSync(SCHEMA, "utf8")));
  for (const output of OUTPUTS) {
    const target = path.join(ROOT, output.target);
    const text = output.write(root, [...GENERATED, ...output.about]);
    writeFileSync(
      directory === undefined
        ? target
        : path.join(directory, path.basename(target)),
      formatted(target, ["check", "--write"], text),
    );
  }
};

generate(process.argv[2]);
