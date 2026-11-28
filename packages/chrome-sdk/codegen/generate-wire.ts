// Writes the e2e harness's Zod schemas of the chrome socket's lines from
// `domicile-protocol`'s JSON Schema, `wire/protocol.schema.json`.
//
//   bun run generate                       # in packages/chrome-sdk
//   bun codegen/generate-wire.ts <path>    # somewhere else
//
// Rust's `domicile-protocol/tests/schema.rs` checks the schema is current, and
// `tests/test-wire-schemas-match-the-protocol.sh` checks this output is.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { formatted } from "./biome";
import { parseRootSchema } from "./json-schema";
import { jsonSchemaToZod } from "./json-schema-to-zod";

const ROOT = path.resolve(import.meta.dir, "../../..");
const SCHEMA = path.join(
  ROOT,
  "packages/domicile-protocol/wire/protocol.schema.json",
);
const TARGET = path.join(ROOT, "packages/e2e-harness/src/wire.ts");

const HEADER = [
  "Generated from `domicile-protocol/wire/protocol.schema.json` by",
  "`chrome-sdk/codegen/generate-wire.ts`. Do not edit. Change",
  "`packages/domicile-protocol`, write its schema afresh (see",
  "`tests/schema.rs` there) and run `bun run generate` in `packages/chrome-sdk`.",
  "",
  "The chrome socket's lines, both ways. A parse drops keys it does not know,",
  "so a newer compositor can add fields.",
];

const generate = (out: string): void => {
  const root = parseRootSchema(JSON.parse(readFileSync(SCHEMA, "utf8")));
  const zod = jsonSchemaToZod(root, {
    header: HEADER,
    reading: { unknownKeys: "ignore", unsetWithoutDefault: "optional" },
  });
  writeFileSync(out, formatted(TARGET, ["check", "--write"], zod));
};

generate(process.argv[2] ?? TARGET);
