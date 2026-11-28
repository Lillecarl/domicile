// Generated from `domicile-protocol/wire/protocol.schema.json` by
// `chrome-sdk/codegen/generate-wire.ts`. Do not edit. Change
// `packages/domicile-protocol`, write its schema afresh (see
// `tests/schema.rs` there) and run `bun run generate` in `packages/chrome-sdk`.
//
// The wire's closed sets of names that only shells read, so a shell
// parses what the compositor tells it. The engine has no copy of these.

import { z } from "zod";

/** What a client asked the pointer to do over its window. */
export const pointerConstraintSchema = z.enum(["lock", "confine"]);
