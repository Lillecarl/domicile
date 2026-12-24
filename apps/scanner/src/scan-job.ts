// A preview or a scan from start to end: sets the scanner, scans, and makes
// the pages the settings ask for.

import type { Box } from "./boxes";
import {
  areaWithin,
  boxesOf,
  boxForPaper,
  facingPages,
  regionFor,
  startingBox,
} from "./boxes";
import type { Turned } from "./documents";
import type { Region, Size, Step } from "./driver";
import {
  areaSteps,
  detailFor,
  glassOf,
  holds,
  optionNamed,
  regionOf,
  stagesFor,
} from "./driver";
import { recipeFor } from "./recipe";
import type {
  PageFile,
  ScannerOption,
  ScannerService,
} from "./scanner-service";
import { Scanned, ScannedKind } from "./scanner-service";
import type { Turns } from "./scanner-wire-types";
import type { Settings } from "./settings";

const MM_PER_INCH = 25.4;

/** A picture of the glass, with what is on it. */
export type Preview = {
  boxes: Box[];
  glass: Size;
  page: PageFile;
  /** The part of the glass on `page`. */
  region: Region;
  dpi: number;
};

/** A page made to the settings. */
export type ScannedPage = PageFile & {
  dpi: number;
  /** Quarter turns clockwise that put its text upright. */
  turned: Turned;
};

/** What the user hears of a scan, and how they stop it. */
export type Follow = {
  onOptions: (options: readonly ScannerOption[]) => void;
  onProgress: (percent: number | undefined) => void;
  /** Hands over what cancels the scan under way. */
  onScanning: (cancel: () => void) => void;
  /** Whether the user stopped it, which may be between two pages. */
  isStopped: () => boolean;
};

export type Job = {
  follow: Follow;
  service: ScannerService;
  settings: Settings;
};

/** A quick scan of the whole glass, or `undefined` if canceled. */
export const takePreview = async (job: Job): Promise<Preview | undefined> => {
  const { service, settings } = job;
  const ready = await setUp(job, true);
  const dpi = detailFor(ready, { preview: true, settings });
  const options = await setAll(job, ready, areaSteps(ready, dpi, undefined));
  try {
    const page = await scanPage(job);
    if (page === undefined) {
      return undefined;
    } else {
      const region = regionScanned(options, page, dpi);
      const glass = glassOf(options) ?? region;
      return {
        boxes: await findBoxes(service, settings, { dpi, glass, page, region }),
        dpi,
        glass,
        page,
        region,
      };
    }
  } finally {
    await service.finish();
  }
};

/** The boxes `settings` puts on a preview: its paper's, or what is found. */
export const findBoxes = async (
  service: ScannerService,
  settings: Pick<Settings, "paper" | "straighten">,
  { dpi, glass, page, region }: Omit<Preview, "boxes">,
): Promise<Box[]> => {
  const paper = boxForPaper(settings.paper, glass);
  if (paper === undefined) {
    const found = boxesOf(
      await service.findThings(page.path, dpi),
      region,
      settings.straighten,
    );
    return found.length === 0 ? [{ ...region, angle: 0, id: 1 }] : found;
  } else {
    return [paper];
  }
};

/** A color card as the scanner sent it. */
export type ScannedCard = { dpi: number; page: PageFile };

/**
 * Scans a color card with nothing changed, or gives `undefined` if canceled.
 * One of film is as small as a slide, so it is scanned finer, and `box` alone.
 */
export const scanCard = async (
  job: Job,
  box: Box | undefined,
): Promise<ScannedCard | undefined> => {
  const { service, settings } = job;
  const film = settings.source === "film";
  const card: Job = {
    ...job,
    settings: {
      ...settings,
      colors: "color",
      deep: true,
      dpi: film ? FILM_CARD_DPI : CARD_DPI,
      source: film ? "film" : "glass",
    },
  };
  const ready = await setUp(card, false);
  const dpi = detailFor(ready, { preview: false, settings: card.settings });
  const glass = glassOf(ready);
  await setAll(
    card,
    ready,
    areaSteps(
      ready,
      dpi,
      film && box !== undefined && glass !== undefined
        ? regionFor([box], glass)
        : undefined,
    ),
  );
  try {
    const page = await scanPage(job);
    return page === undefined ? undefined : { dpi, page };
  } finally {
    await service.finish();
  }
};

/** Plenty for a card's colors, each about a quarter inch or, on film, less. */
const CARD_DPI = 200;
const FILM_CARD_DPI = 1200;

export type ScanJob = Job & {
  /** What to scan, or none for the paper chosen or what is found. */
  boxes: readonly Box[];
  /** Takes each page as it is made, and which sheet it is from, from 0. */
  onPage: (page: ScannedPage, sheet: number) => void;
  /** Hears why a page was left as scanned rather than turned by its text. */
  onUnturned: (error: unknown) => void;
};

/** What a run of scans came to. */
export type Ran = {
  /** Whether the user stopped it. */
  canceled: boolean;
  sheets: number;
};

/**
 * Scans `boxes` in one pass of the glass, or every sheet in the feeder, whose
 * boxes come from the paper chosen or are found on each sheet.
 */
export const scanPages = async (job: ScanJob): Promise<Ran> => {
  const { onPage, service, settings } = job;
  const fed = settings.source === "feeder";
  const ready = await setUp(job, false);
  const dpi = detailFor(ready, { preview: false, settings });
  const glass = glassOf(ready);
  const boxes = boxesToScan(job, glass);
  const options = await setAll(
    job,
    ready,
    areaSteps(
      ready,
      dpi,
      boxes.length === 0 || glass === undefined
        ? undefined
        : regionFor(boxes, glass),
    ),
  );
  try {
    let sheets = 0;
    let scanned = await scanSheet(job);
    while (scanned.kind === ScannedKind.Page) {
      const { page: raw } = scanned;
      const region = regionScanned(options, raw, dpi);
      const cut =
        boxes.length > 0
          ? boxes
          : await boxesFoundOn(service, settings, { dpi, page: raw, region });
      const { facing, turns } = settings;
      const pages = facing
        ? cut.flatMap((box) =>
            facingPages(box, turns === "text" ? "none" : turns),
          )
        : cut;
      for (const box of pages) {
        const { blank, page } = await service.develop(
          raw.path,
          recipeFor(settings, dpi, areaWithin(box, region)),
        );
        if (fed && settings.skipBlank && blank) {
          await service.remove([page.path]);
        } else {
          const turned =
            settings.turns === "text"
              ? await turnByText(job, page.path, dpi)
              : 0;
          onPage({ ...page, dpi, turned }, sheets);
        }
      }
      await service.remove([raw.path]);
      sheets += 1;
      if (fed) {
        scanned = await scanSheet(job);
      } else {
        break;
      }
    }
    return { canceled: scanned.kind === ScannedKind.Canceled, sheets };
  } finally {
    await service.finish();
  }
};

/**
 * The turn that puts a page's text upright. A page whose text can't be read
 * stays as it is: its sheet has left the feeder.
 */
const turnByText = async (
  { onUnturned, service }: ScanJob,
  path: string,
  dpi: number,
): Promise<Turned> => {
  try {
    return TURNED[await service.findUpright(path, dpi)];
  } catch (error) {
    onUnturned(error);
    return 0;
  }
};

/** The boxes drawn, else the paper's. A feeder's sheets have only the paper's. */
const boxesToScan = (
  { boxes, settings }: ScanJob,
  glass: Size | undefined,
): readonly Box[] => {
  const fed = settings.source === "feeder";
  if (!fed && boxes.length > 0) {
    return boxes;
  } else if (glass === undefined) {
    return [];
  } else {
    const box = (fed ? boxForPaper : startingBox)(settings.paper, glass);
    return box === undefined ? [] : [box];
  }
};

/**
 * What lies on a scan. A sheet from the feeder is one page, so more than one
 * thing found on it is what is printed there.
 */
const boxesFoundOn = async (
  service: ScannerService,
  settings: Settings,
  scanned: Pick<Preview, "dpi" | "page" | "region">,
): Promise<Box[]> => {
  const boxes = await findBoxes(service, settings, {
    ...scanned,
    glass: scanned.region,
  });
  return settings.source === "feeder" && boxes.length > 1
    ? [{ ...scanned.region, angle: 0, id: 1 }]
    : boxes;
};

/** Sets all but the area for a preview or a scan, and gives the options after. */
const setUp = async (
  job: Job,
  preview: boolean,
): Promise<readonly ScannerOption[]> => {
  const { follow, service, settings } = job;
  // Read again, as a scanner opened anew holds none of what it was set to.
  let now: readonly ScannerOption[] = await service.refresh();
  follow.onOptions(now);
  for (const stage of stagesFor({ preview, settings })) {
    now = await setAll(job, now, stage(now));
  }
  return now;
};

/** Sets each of `steps` the scanner needs, and gives its options after. */
const setAll = async (
  { follow, service }: Job,
  options: readonly ScannerOption[],
  steps: readonly Step[],
): Promise<readonly ScannerOption[]> => {
  let now = options;
  for (const step of steps) {
    const option = settable(now, step);
    if (option !== undefined) {
      now = await service.set(option.option, step.value);
      follow.onOptions(now);
    }
  }
  return now;
};

/** The option `step` sets, unless the scanner lacks it or it is so already. */
const settable = (
  options: readonly ScannerOption[],
  { name, value }: Step,
): ScannerOption | undefined => {
  const option = optionNamed(options, name);
  return option?.active === true && option.settable && !holds(option, value)
    ? option
    : undefined;
};

const TURNED: Record<Turns, Turned> = { half: 2, left: 3, none: 0, right: 1 };

/** One page as the scanner sent it; none if canceled. */
const scanPage = async (job: Job): Promise<PageFile | undefined> => {
  const scanned = await scanSheet(job);
  return scanned.kind === ScannedKind.Page ? scanned.page : undefined;
};

/** The next sheet, unless the user stopped: starting a scan pulls one in. */
const scanSheet = async ({ follow, service }: Job): Promise<Scanned> => {
  if (follow.isStopped()) {
    return Scanned.Canceled();
  } else {
    const { cancel, done } = service.scan(follow.onProgress);
    follow.onScanning(cancel);
    return await done;
  }
};

/** The part of the glass on a scan, by its own size if the driver won't say. */
const regionScanned = (
  options: readonly ScannerOption[],
  page: PageFile,
  dpi: number,
): Region =>
  regionOf(options) ?? {
    height: (page.height / dpi) * MM_PER_INCH,
    width: (page.width / dpi) * MM_PER_INCH,
    x: 0,
    y: 0,
  };
