// `domicile-scanner`, the process the app runs, as the app uses it. Every
// reply is parsed. The protocol is `domicile_scanner::wire`'s, which the
// schemas are generated from.

import type { Spawn } from "@domicile-desktop/app-host-client/framed-client";
import {
  framedClient,
  RefusedError,
} from "@domicile-desktop/app-host-client/framed-client";
import { z } from "zod";

import type { Corners } from "./card-grid";
import type {
  areaSchema,
  cardColorSchema,
  cardDifferenceSchema,
  deviceSchema,
  histogramSchema,
  pageSchema,
  savedFileSchema,
  scannerOptionSchema,
  textReadSchema,
  troubleSchema,
} from "./scanner-wire-schemas";
import {
  scannerEventSchema,
  scannerReplySchema,
  spotSchema,
} from "./scanner-wire-schemas";
import type {
  Clash,
  FileToSave,
  Making,
  PageToSave,
  Recipe,
  ScannerRequest,
  Turns,
  Value,
} from "./scanner-wire-types";

export type Device = z.output<typeof deviceSchema>;
export type ScannerOption = z.output<typeof scannerOptionSchema>;
export type PageFile = z.output<typeof pageSchema>;
export type FoundArea = z.output<typeof areaSchema>;
export type Histogram = z.output<typeof histogramSchema>;
export type Trouble = z.output<typeof troubleSchema>;

/** What a scan came to. */
export enum ScannedKind {
  Page,
  FeederEmpty,
  Canceled,
}

export const Scanned = {
  Canceled: () => ({ kind: ScannedKind.Canceled as const }),
  FeederEmpty: () => ({ kind: ScannedKind.FeederEmpty as const }),
  Page: (page: PageFile) => ({ kind: ScannedKind.Page as const, page }),
};

export type Scanned = ReturnType<(typeof Scanned)[keyof typeof Scanned]>;

/** Tesseract, or its data for page turns, is not installed. */
export class MissingReaderError extends Error {}

/** A scan under way. */
export type Scanning = {
  cancel: () => void;
  done: Promise<Scanned>;
};

/** A page made to a recipe. */
export type Developed = {
  /** Whether nothing is on it. */
  blank: boolean;
  /** Its colors before the recipe's levels. */
  histogram: Histogram;
  page: PageFile;
};

/** A page that was not scanned. */
export type AddedPage = PageFile & { dpi: number };

/** A page ready to save. */
export type Prepared = {
  bytes: number;
  /** The first line of its text, if it was read. */
  firstLine: string | undefined;
  /** What it takes as most scanner programs save it. */
  plainBytes: number;
  text: z.output<typeof textReadSchema>;
};

/** How a card's colors came out, and would by a profile made from it. */
export type CardMeasured = {
  after: z.output<typeof cardDifferenceSchema>;
  before: z.output<typeof cardDifferenceSchema>;
  colors: readonly z.output<typeof cardColorSchema>[];
};

/** A scanned color card. */
export type CardOnPage = {
  corners: Corners;
  /** The path of its maker's data file. */
  data: string;
  /** The page's path. */
  from: string;
};

export type SavedFile = z.output<typeof savedFileSchema>;

/** What a save came to. */
export enum SavedKind {
  Saved,
  NameTaken,
}

export const Saved = {
  /** Nothing was saved, as these files are there and the app is to ask. */
  NameTaken: (paths: readonly string[]) => ({
    kind: SavedKind.NameTaken as const,
    paths,
  }),
  Saved: (files: readonly SavedFile[]) => ({
    files,
    kind: SavedKind.Saved as const,
  }),
};

export type Saved = ReturnType<(typeof Saved)[keyof typeof Saved]>;

/** What the app asks of the service. */
export type ScannerService = {
  /** The scanners on this computer and the network. Takes seconds. */
  devices: () => Promise<Device[]>;
  /** Opens a scanner and gives its options. */
  open: (device: string) => Promise<ScannerOption[]>;
  /** Sets one option and gives them all, as others may change with it. */
  set: (option: number, value: Value) => Promise<ScannerOption[]>;
  setAutomatic: (option: number) => Promise<ScannerOption[]>;
  press: (option: number) => Promise<ScannerOption[]>;
  /** The options again, with how the scanner's own buttons are. */
  refresh: () => Promise<ScannerOption[]>;
  /**
   * Scans one page, telling its percent as it comes, or `undefined` when the
   * scanner does not know the page's length.
   */
  scan: (onProgress: (percent: number | undefined) => void) => Scanning;
  /** Ends a scan, or a feeder's run of them. */
  finish: () => Promise<void>;
  /** Makes the page at `from` to a recipe, at most `longest` pixels a side. */
  develop: (
    from: string,
    recipe: Recipe,
    longest?: number,
  ) => Promise<Developed>;
  /** The pages and photos on a scan of the glass. */
  findThings: (from: string, dpi: number) => Promise<FoundArea[]>;
  /** How to turn a page so its text is upright. Takes about a second. */
  findUpright: (from: string, dpi: number) => Promise<Turns>;
  /** Where a color card is on a page, or `undefined` when none shows. */
  findCard: (from: string, data: string) => Promise<Corners | undefined>;
  measureCard: (card: CardOnPage) => Promise<CardMeasured>;
  /** Makes the scanner's color profile from a card and gives its path. */
  makeProfile: (card: CardOnPage & { name: string }) => Promise<string>;
  /** The paths of the profiles made from cards. */
  profiles: () => Promise<readonly string[]>;
  /** The pages of a picture or PDF the user has. */
  add: (path: string) => Promise<AddedPage[]>;
  /** A page of blank paper, this many pixels a side. */
  blank: (size: {
    dpi: number;
    height: number;
    width: number;
  }) => Promise<AddedPage[]>;
  /** Deletes pages from days ago, but for those to `keep`. */
  tidy: (keep: readonly string[]) => Promise<void>;
  /** Deletes pages the app is done with. */
  remove: (pages: readonly string[]) => Promise<void>;
  /** Makes a page ready to save, which reads its text and takes seconds. */
  prepare: (page: PageToSave, making: Making) => Promise<Prepared>;
  save: (
    files: readonly FileToSave[],
    making: Making,
    clash: Clash,
  ) => Promise<Saved>;
};

/** The part of the service that works on pages, and needs no scanner. */
export type PageMaker = Pick<
  ScannerService,
  "add" | "blank" | "develop" | "prepare" | "remove" | "save" | "tidy"
>;

/**
 * The service as a process the app spawns. It starts on the first request, and
 * again after it ends.
 */
export const spawnedScannerService = (spawn: Spawn): ScannerService => {
  const progress = new Map<number, (percent: number | undefined) => void>();
  /** The scanner the app has open. */
  let device: string | undefined;
  /** Its opening in the running process. */
  let opening: Promise<ScannerOption[]> | undefined;
  const { ask, send, start } = framedClient<
    ScannerRequest,
    z.output<typeof scannerReplySchema>,
    z.output<typeof scannerEventSchema>
  >({
    name: "The scanner service",
    onEvent: ({ percent, scan }) => {
      progress.get(scan)?.(percent);
    },
    parseEvent: (message) => scannerEventSchema.parse(message),
    parseReply: (message) => scannerReplySchema.parse(message),
    spawn: () => {
      opening = undefined;
      return spawn();
    },
  });
  const options = async (request: ScannerRequest) =>
    (await ask(request, "options")).options;

  const open = (name: string): Promise<ScannerOption[]> => {
    const asked = options({ device: name, type: "open" });
    device = name;
    opening = asked;
    asked.catch(() => {
      // The next request opens it again. This one's failure is told to its
      // caller.
      if (opening === asked) {
        opening = undefined;
      }
    });
    return asked;
  };

  /** Opens the scanner again if the process that had it open ended. */
  const opened = async (): Promise<void> => {
    start();
    if (device !== undefined) {
      await (opening ?? open(device));
    }
  };

  const scannerOptions = async (request: ScannerRequest) => {
    await opened();
    return options(request);
  };

  const added = async (
    request: Extract<ScannerRequest, { type: "add" | "blank" }>,
  ): Promise<AddedPage[]> =>
    (await ask(request, "added")).pages.map(({ dpi, page }) => ({
      ...page,
      dpi,
    }));

  return {
    add: (path) => added({ path, type: "add" }),
    blank: (size) => added({ ...size, type: "blank" }),
    develop: async (from, recipe, longest) =>
      ask({ from, longest, recipe, type: "develop" }, "developed"),
    devices: async () => (await ask({ type: "devices" }, "devices")).devices,
    findCard: async (from, data) => {
      const { corners } = await ask({ data, from, type: "find_card" }, "card");
      return corners === undefined ? undefined : cornersSchema.parse(corners);
    },
    findThings: async (from, dpi) =>
      (await ask({ dpi, from, type: "find_things" }, "things")).areas,
    findUpright: async (from, dpi) => {
      const { text, turns } = await ask(
        { dpi, from, type: "find_upright" },
        "upright",
      );
      if (text !== "read") {
        throw new MissingReaderError(
          "Tesseract, or its data for page turns, is missing",
        );
      }
      return turns;
    },
    finish: async () => {
      await opened();
      await ask({ type: "finish" }, "done");
    },
    makeProfile: async (card) =>
      (await ask({ ...card, type: "make_profile" }, "profile_made")).path,
    measureCard: async (card) =>
      ask({ ...card, type: "measure_card" }, "card_measured"),
    open,
    prepare: async (page, making) => {
      const prepared = await ask({ making, page, type: "prepare" }, "prepared");
      return {
        bytes: prepared.bytes,
        firstLine: prepared.first_line,
        plainBytes: prepared.plain_bytes,
        text: prepared.text,
      };
    },
    press: (option) => scannerOptions({ option, type: "press" }),
    profiles: async () => (await ask({ type: "profiles" }, "profiles")).paths,
    refresh: () => scannerOptions({ type: "refresh" }),
    remove: async (pages) => {
      await ask({ pages, type: "remove" }, "done");
    },
    save: async (files, making, clash) =>
      saved(await send({ clash, files, making, type: "save" }).reply),
    scan: (onProgress) => {
      const { id, reply } = send({ type: "scan" });
      progress.set(id, onProgress);
      return {
        cancel: () => {
          ask({ scan: id, type: "cancel" }, "done").catch((error: unknown) => {
            // biome-ignore lint/suspicious/noConsole: the scan's own reply tells the user
            console.error("cannot cancel the scan", error);
          });
        },
        done: reply.then(scanned).finally(() => {
          progress.delete(id);
        }),
      };
    },
    set: (option, value) => scannerOptions({ option, type: "set", value }),
    setAutomatic: (option) => scannerOptions({ option, type: "set_automatic" }),
    tidy: async (keep) => {
      await ask({ keep, type: "tidy" }, "done");
    },
  };
};

/** Why the service refused, or `undefined` for any other error. */
export const troubleOf = (error: unknown): Trouble | undefined => {
  if (error instanceof RefusedError) {
    const reply = scannerReplySchema.parse(error.reply);
    return reply.type === "refused" ? reply.trouble : undefined;
  } else {
    return undefined;
  }
};

const cornersSchema = z.tuple([spotSchema, spotSchema, spotSchema, spotSchema]);

const saved = (reply: { type: string }): Saved => {
  const parsed = scannerReplySchema.parse(reply);
  switch (parsed.type) {
    case "saved": {
      return Saved.Saved(parsed.files);
    }
    case "name_taken": {
      return Saved.NameTaken(parsed.paths);
    }
    default: {
      throw new Error(`The scanner service answered a save ${parsed.type}`);
    }
  }
};

const scanned = (reply: { type: string }): Scanned => {
  const parsed = scannerReplySchema.parse(reply);
  switch (parsed.type) {
    case "scanned": {
      return Scanned.Page(parsed.page);
    }
    case "feeder_empty": {
      return Scanned.FeederEmpty();
    }
    case "canceled": {
      return Scanned.Canceled();
    }
    default: {
      throw new Error(`The scanner service answered a scan ${parsed.type}`);
    }
  }
};
