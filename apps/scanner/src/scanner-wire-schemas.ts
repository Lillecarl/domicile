// Generated from `platform/media/scanner/wire/scanner.schema.json` by
// `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change
// `platform/media/scanner/src/wire.rs`, write its schema afresh (see
// `tests/scanner_schema.rs` there) and run `bun run generate` in
// `platform/sdk/core`.
//
// What `domicile-scanner` answers and tells the Scanner app, which parses
// it. A parse drops keys it does not know, so a newer service can add
// fields.

import { z } from "zod";

/** A page on disk. */
export const pageSchema = z.object({
  height: z.number().int().min(0).max(4_294_967_295),
  path: z.string(),
  width: z.number().int().min(0).max(4_294_967_295),
});

/** A page from a file the user has, or a blank one. */
export const addedPageSchema = z.object({
  dpi: z.number(),
  page: pageSchema,
});

/**
 * A box on a page, in shares of its width and height, turned about the
 * box's middle.
 */
export const areaSchema = z.object({
  angle: z.number(),
  height: z.number(),
  width: z.number(),
  x: z.number(),
  y: z.number(),
});

/** One color of a card, in sRGB: `#` and six hex digits each. */
export const cardColorSchema = z.object({
  after: z.string(),
  before: z.string(),
  column: z.number().int().min(0).max(4_294_967_295),
  known: z.string(),
  row: z
    .number()
    .int()
    .min(0)
    .max(4_294_967_295)
    .nullish()
    .transform((value) => value ?? undefined),
});

/**
 * How far a scan's colors are from a card's, by CIEDE2000: 1 is about the
 * least a person can see.
 */
export const cardDifferenceSchema = z.object({
  largest: z.number(),
  usual: z.number(),
});

/** A scanner SANE found. */
export const deviceSchema = z.object({
  kind: z.string(),
  model: z.string(),
  name: z.string(),
  vendor: z.string(),
});

/** Quarter turns clockwise. */
export const turnsSchema = z.enum(["none", "right", "half", "left"]);

/** How many pixels have each of the 256 values of each color. */
export const histogramSchema = z.object({
  blue: z.array(z.number().int().min(0).max(4_294_967_295)),
  green: z.array(z.number().int().min(0).max(4_294_967_295)),
  red: z.array(z.number().int().min(0).max(4_294_967_295)),
});

export const kindSchema = z.enum([
  "switch",
  "whole",
  "decimal",
  "text",
  "button",
]);

/** The values an option takes. */
export const limitsSchema = z.union([
  z.object({
    type: z.literal("any"),
  }),
  z.object({
    max: z.number(),
    min: z.number(),
    step: z.number(),
    type: z.literal("range"),
  }),
  z.object({
    type: z.literal("numbers"),
    values: z.array(z.number()),
  }),
  z.object({
    type: z.literal("texts"),
    values: z.array(z.string()),
  }),
]);

/** A file made. */
export const savedFileSchema = z.object({
  bytes: z.number().int().min(0),
  path: z.string(),
});

/** A message the service sends unasked. */
export const scannerEventSchema = z.object({
  percent: z
    .number()
    .int()
    .min(0)
    .max(4_294_967_295)
    .nullish()
    .transform((value) => value ?? undefined),
  scan: z.number().int().min(0),
  type: z.literal("progress"),
});

export const unitSchema = z.enum([
  "none",
  "pixels",
  "bits",
  "millimeters",
  "dpi",
  "percent",
  "microseconds",
]);

export const valueSchema = z.union([
  z.object({
    on: z.boolean(),
    type: z.literal("switch"),
  }),
  z.object({
    type: z.literal("numbers"),
    values: z.array(z.number()),
  }),
  z.object({
    text: z.string(),
    type: z.literal("text"),
  }),
]);

/** One option of a scanner, as its driver describes it. */
export const scannerOptionSchema = z.object({
  active: z.boolean(),
  advanced: z.boolean(),
  automatic: z.boolean(),
  description: z.string(),
  group: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  kind: kindSchema,
  length: z.number().int().min(0).max(4_294_967_295),
  limits: limitsSchema,
  name: z.string(),
  option: z.number().int().min(0).max(4_294_967_295),
  settable: z.boolean(),
  title: z.string(),
  unit: unitSchema,
  value: valueSchema.nullish().transform((value) => value ?? undefined),
});

/** What came of reading a page's text. */
export const textReadSchema = z.enum([
  "not_asked",
  "read",
  "no_reader",
  "no_language",
]);

/** A point on a page, in shares of its width and height. */
export const spotSchema = z.object({
  x: z.number(),
  y: z.number(),
});

/** Why the scanner did not do as asked, as the app words it. */
export const troubleSchema = z.enum([
  "cover_open",
  "no_sane",
  "busy",
  "jammed",
  "access_denied",
  "unreachable",
  "unsupported",
  "disk_full",
  "folder_closed",
  "not_a_picture",
  "not_a_card_file",
  "card_amiss",
  "card_too_bright",
  "other",
]);

/** The reply to one request. */
export const scannerReplySchema = z.union([
  z.object({
    devices: z.array(deviceSchema),
    type: z.literal("devices"),
  }),
  z.object({
    options: z.array(scannerOptionSchema),
    type: z.literal("options"),
  }),
  z.object({
    page: pageSchema,
    type: z.literal("scanned"),
  }),
  z.object({
    type: z.literal("feeder_empty"),
  }),
  z.object({
    type: z.literal("canceled"),
  }),
  z.object({
    blank: z.boolean(),
    histogram: histogramSchema,
    page: pageSchema,
    type: z.literal("developed"),
  }),
  z.object({
    areas: z.array(areaSchema),
    type: z.literal("things"),
  }),
  z.object({
    text: textReadSchema,
    turns: turnsSchema,
    type: z.literal("upright"),
  }),
  z.object({
    corners: z
      .array(spotSchema)
      .min(4)
      .max(4)
      .nullish()
      .transform((value) => value ?? undefined),
    type: z.literal("card"),
  }),
  z.object({
    after: cardDifferenceSchema,
    before: cardDifferenceSchema,
    colors: z.array(cardColorSchema),
    type: z.literal("card_measured"),
  }),
  z.object({
    path: z.string(),
    type: z.literal("profile_made"),
  }),
  z.object({
    paths: z.array(z.string()),
    type: z.literal("profiles"),
  }),
  z.object({
    pages: z.array(addedPageSchema),
    type: z.literal("added"),
  }),
  z.object({
    bytes: z.number().int().min(0),
    first_line: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    plain_bytes: z.number().int().min(0),
    text: textReadSchema,
    type: z.literal("prepared"),
  }),
  z.object({
    files: z.array(savedFileSchema),
    type: z.literal("saved"),
  }),
  z.object({
    paths: z.array(z.string()),
    type: z.literal("name_taken"),
  }),
  z.object({
    type: z.literal("done"),
  }),
  z.object({
    trouble: troubleSchema,
    type: z.literal("refused"),
    why: z.string(),
  }),
]);
