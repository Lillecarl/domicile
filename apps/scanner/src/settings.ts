// How to scan and what to do with the picture: what a preset holds. The
// scanner's own options are kept by their driver's names.

import { z } from "zod";

import { valueSchema } from "./scanner-wire-schemas";

const levelsSchema = z.object({
  black: z.number(),
  gamma: z.number(),
  white: z.number(),
});

/** How the pages are made into files. */
const saveSchema = z.object({
  /** PDF/A, which PDF readers decades from now can still open. */
  archive: z.boolean(),
  author: z.string(),
  /** What happens to a file that has the name already. */
  clash: z.enum(["number", "ask", "replace"]),
  colorSpace: z.enum(["srgb", "adobe_rgb", "display_p3"]),
  compression: z.enum(["automatic", "none", "zip", "lzw", "jbig2", "fax"]),
  /** Keeps 16 bits a color, in the formats that can. */
  deep: z.boolean(),
  /** How many digits a file's number has at least. */
  digits: z.number(),
  embedProfile: z.boolean(),
  firstNumber: z.number(),
  format: z.enum([
    "pdf",
    "jpeg",
    "png",
    "tiff",
    "webp",
    "pnm",
    "postscript",
    "text",
  ]),
  /** Tesseract's name for the language the text is in. */
  language: z.string(),
  /** The name of a new file, with `{date}` and the like filled in. */
  name: z.string(),
  /** One file for a document's pages, rather than one a page. */
  oneFile: z.boolean(),
  paper: z.enum(["scan", "letter", "a4"]),
  /** What a PDF asks for before it opens. Never kept in a preset. */
  password: z.string(),
  quality: z.number(),
  readText: z.boolean(),
  /** The command run after saving, or empty for none. */
  runAfter: z.string(),
  shrink: z.enum(["balanced", "smallest", "lossless", "off"]),
  title: z.string(),
});

/** What the scanner's own button scans. */
export const scanButtonSchema = z.enum([
  "chosen",
  "document",
  "photos",
  "nothing",
]);

export type ScanButton = z.infer<typeof scanButtonSchema>;

/** Kept in presets, so what a field is called there must not change. */
export const settingsSchema = z.object({
  blackBelow: z.number(),
  bothSides: z.boolean(),
  brightness: z.number(),
  colors: z.enum(["color", "gray", "black_and_white"]),
  contrast: z.number(),
  /** Keeps 16 bits a color. */
  deep: z.boolean(),
  dither: z.boolean(),
  dots: z.enum(["off", "newspaper", "magazine", "art"]),
  dpi: z.number(),
  /** The scanner's options the user set, by their driver's names. */
  driver: z.record(z.string(), valueSchema),
  evenFold: z.boolean(),
  /** Splits an open book's two pages. */
  facing: z.boolean(),
  film: z.enum(["negative", "gray_negative", "slide"]),
  fix: z.boolean(),
  grain: z.number(),
  hue: z.number(),
  /** What becomes of the profile's colors that sRGB lacks. */
  intent: z
    .enum(["perceptual", "relative", "absolute", "saturation"])
    .default("relative"),
  invert: z.boolean(),
  leaveOut: z.enum(["none", "red", "green", "blue"]),
  levels: z.object({
    all: levelsSchema,
    blue: levelsSchema,
    green: levelsSchema,
    red: levelsSchema,
  }),
  /** Whether the darkest the scanner sees turns black. */
  matchBlack: z.boolean().default(true),
  mirror: z.boolean(),
  /** Seconds until the next page, or `undefined` to wait for Scan. */
  nextAfter: z.number().optional(),
  paper: z.enum([
    "find",
    "letter",
    "legal",
    "a4",
    "a5",
    "photo_4x6",
    "photo_5x7",
    "card",
    "whole",
    "custom",
  ]),
  previewDpi: z.number(),
  previewInGray: z.boolean(),
  /** The path of the scanner's color profile, or `undefined` for sRGB. */
  profile: z.string().optional(),
  saturation: z.number(),
  save: saveSchema,
  sharpen: z.number(),
  skipBlank: z.boolean(),
  soften: z.number(),
  source: z.enum(["glass", "feeder", "film"]),
  specks: z.number(),
  /** The film stock chosen, or `undefined` for any. */
  stock: z.string().optional(),
  straighten: z.boolean(),
  /** What is scanned, which says how its tones are fixed. */
  subject: z.enum(["paper", "picture"]),
  /** `text` turns each page so its text is upright. */
  turns: z.enum(["none", "text", "right", "half", "left"]),
  units: z.enum(["inches", "millimeters", "pixels"]),
  whitenEdges: z.boolean(),
});

export type Settings = z.output<typeof settingsSchema>;
export type SaveSettings = z.output<typeof saveSchema>;
export type Paper = Settings["paper"];
export type Units = Settings["units"];
export type Channel = keyof Settings["levels"];
export type Levels = z.output<typeof levelsSchema>;

/** Changes nothing. */
export const PLAIN_LEVELS: Levels = { black: 0, gamma: 1, white: 1 };

const SEARCHABLE_PDF: SaveSettings = {
  archive: false,
  author: "",
  clash: "number",
  colorSpace: "srgb",
  compression: "automatic",
  deep: false,
  digits: 1,
  embedProfile: true,
  firstNumber: 1,
  format: "pdf",
  language: "eng",
  name: "{date} Scan",
  oneFile: true,
  paper: "scan",
  password: "",
  quality: 80,
  readText: true,
  runAfter: "",
  shrink: "balanced",
  title: "",
};

/** A color document, searchable once saved. */
export const DOCUMENT: Settings = {
  blackBelow: 55,
  bothSides: false,
  brightness: 0,
  colors: "color",
  contrast: 0,
  deep: false,
  dither: false,
  dots: "off",
  dpi: 300,
  driver: {},
  evenFold: false,
  facing: false,
  film: "negative",
  fix: true,
  grain: 0,
  hue: 0,
  intent: "relative",
  invert: false,
  leaveOut: "none",
  levels: {
    all: PLAIN_LEVELS,
    blue: PLAIN_LEVELS,
    green: PLAIN_LEVELS,
    red: PLAIN_LEVELS,
  },
  matchBlack: true,
  mirror: false,
  nextAfter: undefined,
  paper: "find",
  previewDpi: 75,
  previewInGray: false,
  profile: undefined,
  saturation: 0,
  save: SEARCHABLE_PDF,
  sharpen: 20,
  skipBlank: true,
  soften: 0,
  source: "glass",
  specks: 0,
  stock: undefined,
  straighten: true,
  subject: "paper",
  turns: "none",
  units: "inches",
  whitenEdges: false,
};
