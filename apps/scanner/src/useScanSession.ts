// One scanner's settings, its preview and the scans made with it.

import { useCallback, useMemo, useReducer, useRef, useState } from "react";
import { scanBothSides } from "./both-sides";
import type { Box } from "./boxes";
import { startingBox } from "./boxes";
import {
  flipsStack,
  glassOf,
  isSetForScans,
  optionNamed,
  settingsOn,
} from "./driver";
import type { Preset } from "./presets";
import {
  DOCUMENT_PRESET,
  isOwn,
  presetNamed,
  withoutPassword,
} from "./presets";
import type {
  Follow,
  Preview,
  ScanJob,
  ScannedCard,
  ScannedPage,
} from "./scan-job";
import { findBoxes, scanCard, scanPages, takePreview } from "./scan-job";
import type { ScannerOption, ScannerService } from "./scanner-service";
import { MissingReaderError } from "./scanner-service";
import type { Value } from "./scanner-wire-types";
import type { Settings } from "./settings";
import type { Failure } from "./trouble";
import { failureOf } from "./trouble";

/** What the scanner is doing. */
export enum BusyKind {
  Idle,
  Previewing,
  Scanning,
  /** Until the next page is scanned by itself. */
  Waiting,
  /** Until the user turns the stack over. */
  Turning,
}

export const Busy = {
  Idle: () => ({ kind: BusyKind.Idle as const }),
  /** `percent` is `undefined` until the scanner says. */
  Previewing: (percent: number | undefined) => ({
    kind: BusyKind.Previewing as const,
    percent,
  }),
  Scanning: (percent: number | undefined, pages: number) => ({
    kind: BusyKind.Scanning as const,
    /** The pages done. */
    pages,
    percent,
  }),
  Turning: () => ({ kind: BusyKind.Turning as const }),
  Waiting: (seconds: number) => ({
    kind: BusyKind.Waiting as const,
    seconds,
  }),
};

export type Busy = ReturnType<(typeof Busy)[keyof typeof Busy]>;

export type ScanSession = {
  options: readonly ScannerOption[];
  settings: Settings;
  preset: Preset;
  /** Whether the settings, but for the password, are no longer the preset's. */
  changed: boolean;
  change: (settings: Partial<Settings>) => void;
  choose: (preset: Preset) => void;
  /**
   * Makes the settings a preset called `name`, and chooses it. It lacks the
   * password, which the session keeps.
   */
  makePreset: (name: string) => Preset;
  setDriver: (option: ScannerOption, value: Value) => void;
  setDriverAutomatic: (option: ScannerOption) => void;
  press: (option: ScannerOption) => void;

  preview: Preview | undefined;
  /** What will be scanned. Empty until found or drawn. */
  boxes: readonly Box[];
  selected: Box | undefined;
  select: (id: number) => void;
  /** Puts boxes the user drew in place of the ones found. */
  draw: (boxes: Box[]) => void;
  /** Finds the boxes on the preview again. */
  findAgain: () => void;

  busy: Busy;
  takePreview: () => Promise<void>;
  /**
   * Scans as set, or by `preset`. Resolves with whether it made any page,
   * once no more are to come.
   */
  scan: (preset?: Preset) => Promise<boolean>;
  /** Scans a color card, or gives `undefined` if stopped or it failed. */
  scanCard: () => Promise<ScannedCard | undefined>;
  /** Whether a scan waits for the user, or goes on until they stop it. */
  needsUser: boolean;
  /** Stops the scan under way, or the wait for the next. */
  cancel: () => void;
  /** Scans the backs, once the stack is turned over. */
  resume: () => void;
  /** Reads the scanner's options again. */
  refresh: () => Promise<readonly ScannerOption[]>;
  failure: Failure | undefined;
  fail: (error: unknown, doing: string, hint?: string) => void;
  dismiss: () => void;
};

type Options = {
  service: ScannerService;
  /** The scanner's options as it opened. */
  opened: readonly ScannerOption[];
  onPage: (page: ScannedPage) => void;
  /** Keeps the pages `onPage` is yet to be given, in place of the last held. */
  onHold: (pages: readonly ScannedPage[]) => void;
};

type Bed = {
  preview: Preview | undefined;
  drawn: readonly Box[] | undefined;
  selected: number;
};

const EMPTY: Bed = { drawn: undefined, preview: undefined, selected: 1 };

export const useScanSession = ({
  onHold,
  onPage,
  opened,
  service,
}: Options): ScanSession => {
  const [options, setOptions] = useState(opened);
  const [preset, setPreset] = useState(DOCUMENT_PRESET);
  const [chosen, setSettings] = useState(preset.settings);
  const settings = useMemo(
    () => settingsOn(options, chosen),
    [options, chosen],
  );
  const [bed, changeBed] = useReducer(
    (now: Bed, change: Partial<Bed>) => ({ ...now, ...change }),
    EMPTY,
  );
  const [busy, setBusy] = useState<Busy>(Busy.Idle);
  const [failure, setFailure] = useState<Failure>();
  const cancel = useRef<(() => void) | undefined>(undefined);
  // Kept past the end of what it stopped, for a press between two pages.
  const stopped = useRef(false);
  // What each of the scanner's own options held before the app first set it.
  const before = useRef(new Map<string, ScannerOption["value"]>());
  const resume = useRef<(() => void) | undefined>(undefined);
  // Kept here as well as in `busy`, so a second press before React renders
  // starts no second scan.
  const working = useRef(false);

  const fail = useCallback((error: unknown, doing: string, hint?: string) => {
    setFailure(failureOf(error, doing, hint));
  }, []);

  const glass = useMemo(() => glassOf(options), [options]);
  const boxes = useMemo(
    () => bed.drawn ?? boxesOn(settings, glass, bed.preview),
    [bed, settings, glass],
  );

  const dropPreview = useCallback(
    (preview: Preview | undefined) => {
      if (preview !== undefined) {
        service.remove([preview.page.path]).catch((error: unknown) => {
          // biome-ignore lint/suspicious/noConsole: the service deletes the rest when it ends
          console.error("cannot delete the last preview", error);
        });
      }
    },
    [service],
  );

  /** Finds what is on `preview`, for `wanted`'s paper and straightening. */
  const refind = useCallback(
    (
      preview: Preview,
      wanted: Settings,
      put: (found: Box[]) => Partial<Bed>,
    ) => {
      findBoxes(service, wanted, preview).then(
        (found) => {
          changeBed({ ...put(found), selected: 1 });
        },
        (error: unknown) => {
          fail(error, "Can't find the page's edges");
        },
      );
    },
    [service, fail],
  );

  const apply = useCallback(
    (next: Settings) => {
      setSettings(next);
      if (
        next.paper !== settings.paper ||
        next.straighten !== settings.straighten
      ) {
        if (bed.preview === undefined) {
          changeBed({ drawn: undefined, selected: 1 });
        } else {
          const { preview } = bed;
          refind(preview, next, (found) => ({
            drawn: undefined,
            preview: { ...preview, boxes: found },
          }));
        }
      }
    },
    [settings, bed, refind],
  );

  /** Runs one preview or scan, telling the user how it goes. */
  const work = useCallback(
    async <Done>(
      start: (percent: number | undefined) => Busy,
      doing: string,
      job: (follow: Follow) => Promise<Done>,
    ): Promise<Done | undefined> => {
      if (working.current) {
        return undefined;
      } else {
        working.current = true;
        stopped.current = false;
        setFailure(undefined);
        setBusy(start(undefined));
        try {
          return await job({
            isStopped: () => stopped.current,
            onOptions: setOptions,
            onProgress: (percent) => {
              setBusy(start(percent));
            },
            onScanning: (stop) => {
              cancel.current = stop;
            },
          });
        } catch (error) {
          fail(error, doing);
          return undefined;
        } finally {
          cancel.current = undefined;
          working.current = false;
          setBusy(Busy.Idle());
        }
      }
    },
    [fail],
  );

  /**
   * `wanted` on this scanner. Its own options the app set, but `wanted` does
   * not, go back to what they held.
   */
  const forScanner = (wanted: Settings): Settings => {
    for (const name of Object.keys(wanted.driver)) {
      if (!before.current.has(name)) {
        before.current.set(name, optionNamed(options, name)?.value);
      }
    }
    // The last set goes back first, as it may depend on one set earlier. Those
    // `wanted` sets are left out, so they keep its order.
    const putBack = [...before.current]
      .toReversed()
      .flatMap(([name, value]) =>
        value === undefined || isSetForScans(name) || name in wanted.driver
          ? []
          : [[name, valueKept(value)] as const],
      );
    return {
      ...settingsOn(options, wanted),
      driver: { ...Object.fromEntries(putBack), ...wanted.driver },
    };
  };

  const preview = async (): Promise<void> => {
    const taken = await work(
      Busy.Previewing,
      "Can't take a preview",
      (follow) =>
        takePreview({ follow, service, settings: forScanner(settings) }),
    );
    if (taken !== undefined) {
      dropPreview(bed.preview);
      changeBed({
        preview: taken,
        ...(settings.paper === "custom"
          ? {}
          : { drawn: undefined, selected: 1 }),
      });
    }
  };

  /** Resolves with whether the time passed, rather than the user stopping. */
  const passed = async (seconds: number): Promise<boolean> => {
    for (let left = seconds; left > 0 && !stopped.current; left -= 1) {
      setBusy(Busy.Waiting(Math.ceil(left)));
      const { promise, resolve } = Promise.withResolvers<void>();
      const timer = setTimeout(() => {
        resolve();
      }, Math.min(left, 1) * 1000);
      cancel.current = () => {
        clearTimeout(timer);
        resolve();
      };
      await promise;
    }
    return !stopped.current;
  };

  /** Resolves with whether the stack was turned over, rather than left. */
  const turnedOver = async (): Promise<boolean> => {
    if (stopped.current) {
      return false;
    }
    const { promise, resolve } = Promise.withResolvers<boolean>();
    cancel.current = () => {
      resolve(false);
    };
    resume.current = () => {
      resolve(true);
    };
    setBusy(Busy.Turning());
    const turned = await promise;
    resume.current = undefined;
    return turned;
  };

  const scan = async (by?: Preset) => {
    if (working.current) {
      return false;
    }
    const wanted = forScanner(by?.settings ?? settings);
    const used = by ?? preset;
    if (by !== undefined) {
      setPreset(by);
      setSettings(by.settings);
    }
    let pages = 0;
    // The paper's own box is left to the scan, which knows the glass by then.
    const shown = bed.drawn ?? (settings.paper === "find" ? boxes : []);
    const run = (follow: Follow, take: ScanJob["onPage"], drawn = shown) =>
      scanPages({
        boxes: by === undefined ? drawn : [],
        follow,
        onPage: (page, sheet) => {
          pages += 1;
          take(page, sheet);
        },
        onUnturned: (error) => {
          if (error instanceof MissingReaderError && !asksForTurns(used)) {
            // The panel that saves the pages says to install Tesseract.
            // biome-ignore lint/suspicious/noConsole: the user didn't ask for turns
            console.error("cannot turn pages by their text", error);
          } else {
            fail(
              error,
              "Can't turn every page by its text",
              "No page is lost. Turn the ones that need it yourself.",
            );
          }
        },
        service,
        settings: wanted,
      });
    await work(
      (percent) => Busy.Scanning(percent, pages),
      "Can't scan",
      async (follow) => {
        if (flipsStack(options, wanted)) {
          await scanBothSides({
            hold: onHold,
            onUneven: (error) => {
              fail(
                error,
                "The backs don't match the fronts",
                `${error.message}. The backs are after the fronts: drag them into order, or undo and scan again.`,
              );
            },
            put: onPage,
            run: (take) => run(follow, take),
            turnedOver,
          });
        } else {
          let ran = await run(follow, onPage);
          if (wanted.source === "feeder" && !ran.canceled && ran.sheets === 0) {
            fail(
              new Error("The scanner found no paper"),
              "The feeder is empty",
              "Put your pages in it, then scan again.",
            );
          }
          const { nextAfter } = wanted;
          if (nextAfter !== undefined && wanted.source !== "feeder") {
            // The next page lies elsewhere on the glass, so it is found anew.
            const next = wanted.paper === "custom" ? shown : [];
            while (!ran.canceled && (await passed(nextAfter))) {
              ran = await run(follow, onPage, next);
            }
          }
        }
      },
    );
    if (pages > 0) {
      dropPreview(bed.preview);
      changeBed(wanted.paper === "custom" ? { preview: undefined } : EMPTY);
    }
    return pages > 0;
  };

  const selected = boxes.find(({ id }) => id === bed.selected) ?? boxes[0];

  const refresh = useCallback(async () => {
    const read = await service.refresh();
    setOptions(read);
    return read;
  }, [service]);

  const setOption = (
    option: ScannerOption,
    set: () => Promise<ScannerOption[]>,
  ) => {
    set().then(setOptions, (error: unknown) => {
      fail(error, `Can't change ${option.title}`);
    });
  };

  return {
    boxes,
    busy,
    cancel: () => {
      stopped.current = true;
      cancel.current?.();
    },
    change: (change) => {
      apply({ ...settings, ...change });
    },
    changed:
      JSON.stringify(withoutPassword(settings)) !==
      JSON.stringify(settingsOn(options, preset.settings)),
    choose: (next) => {
      setPreset(next);
      apply(next.settings);
    },
    dismiss: () => {
      setFailure(undefined);
    },
    draw: (drawn) => {
      changeBed({ drawn });
    },
    fail,
    failure,
    findAgain: () => {
      if (bed.preview !== undefined) {
        refind(bed.preview, { ...settings, paper: "find" }, (found) => ({
          drawn: found,
        }));
      }
    },
    makePreset: (name) => {
      const made = presetNamed(name, settings, crypto.randomUUID());
      setPreset(made);
      return made;
    },
    needsUser:
      flipsStack(options, settings) ||
      (settings.nextAfter !== undefined && settings.source !== "feeder"),
    options,
    preset,
    press: (option) => {
      setOption(option, () => service.press(option.option));
    },
    preview: bed.preview,
    refresh,
    resume: () => {
      resume.current?.();
    },
    scan,
    scanCard: () =>
      work(
        (percent) => Busy.Scanning(percent, 0),
        "Can't scan the card",
        (follow) =>
          scanCard(
            { follow, service, settings: forScanner(settings) },
            selected,
          ),
      ),
    select: (selected) => {
      changeBed({ selected });
    },
    selected,
    setDriver: (option, value) => {
      if (!before.current.has(option.name)) {
        before.current.set(option.name, option.value);
      }
      setSettings({
        ...settings,
        driver: { ...settings.driver, [option.name]: valueKept(value) },
      });
      setOption(option, () => service.set(option.option, value));
    },
    setDriverAutomatic: (option) => {
      const { [option.name]: _set, ...driver } = settings.driver;
      before.current.delete(option.name);
      setSettings({ ...settings, driver });
      setOption(option, () => service.setAutomatic(option.option));
    },
    settings,
    takePreview: preview,
  };
};

/** Whether pages turned by their text were the user's wish, not `preset`'s. */
const asksForTurns = (preset: Preset): boolean =>
  isOwn(preset) || preset.settings.turns !== "text";

/** The boxes there are before any is drawn. */
const boxesOn = (
  settings: Settings,
  glass: ReturnType<typeof glassOf>,
  preview: Preview | undefined,
): readonly Box[] => {
  if (settings.paper === "find") {
    return preview?.boxes ?? [];
  } else if (glass === undefined) {
    return [];
  } else {
    const box = startingBox(settings.paper, glass);
    return box === undefined ? [] : [box];
  }
};

const valueKept = (value: Value): Settings["driver"][string] =>
  value.type === "numbers" ? { ...value, values: [...value.values] } : value;
