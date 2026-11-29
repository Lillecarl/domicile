// Generated from `platform/core/protocol/wire/protocol.schema.json` by
// `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change
// `platform/core/protocol`, write its schema afresh (see `tests/schema.rs`
// there) and run `bun run generate` in `platform/sdk/core`.
//
// A `config_overrides` answer, which `config.ts` reads. Only it, so the
// engine layer bundles no more of the wire than it reads.

import { z } from "zod";

/**
 * One step from the top of the config down to a value: a key, or an index
 * into a list.
 */
export const configKeySchema = z.union([z.number().int().min(0), z.string()]);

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

/**
 * Answers [`ChromeMessage::SetConfigOverride`],
 * [`ChromeMessage::ResetConfigOverrides`] and
 * [`ChromeMessage::WhichConfigOverrides`] on the asking connection only:
 * the temporary changes after the request, in the order they were made,
 * and why it was refused, if it was.
 */
export const configOverridesLineSchema = z.object({
  overrides: z.array(configOverrideSchema),
  refused: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  type: z.literal("config_overrides"),
});
