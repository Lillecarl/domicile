// What the app remembers between runs, in the window's `localStorage`.

import { z } from "zod";

import type { Documents } from "./documents";
import { documentsSchema } from "./documents";
import type { Film } from "./films";
import { filmSchema } from "./films";
import type { Preset } from "./presets";
import { presetSchema } from "./presets";
import type { Device } from "./scanner-service";
import { deviceSchema } from "./scanner-wire-schemas";
import type { ScanButton } from "./settings";
import { scanButtonSchema } from "./settings";

/** The part of `localStorage` used. */
export type Storage = Pick<
  globalThis.Storage,
  "getItem" | "removeItem" | "setItem"
>;

export type Store = {
  /** The scanner used last. */
  scanner: Slot<Device | undefined>;
  /** The folder saved to last. */
  folder: Slot<string | undefined>;
  /** The command faxes were last sent with. */
  fax: Slot<string>;
  /**
   * The documents not saved when the app last closed. `undefined` in a second
   * window, whose pages would replace the first's.
   */
  unsaved: Slot<Documents> | undefined;
  /** Whether documents not saved are kept at all. */
  keepUnsaved: Slot<boolean>;
  /** What the scanner's own button scans, whatever the preset. */
  button: Slot<ScanButton>;
  /** The film stocks the user saved. */
  films: Slot<Film[]>;
  /** The presets the user saved. */
  presets: Slot<Preset[]>;
};

type Slot<Value> = { read: () => Value; write: (value: Value) => void };

export const storeIn = (storage: Storage, isFirstWindow: boolean): Store => ({
  button: slot(storage, "button", scanButtonSchema, "chosen"),
  fax: slot(storage, "fax", z.string(), "sendfax -n -d {number}"),
  films: slot(storage, "films", z.array(filmSchema), []),
  folder: slot(storage, "folder", z.string(), undefined),
  keepUnsaved: slot(storage, "keep-unsaved", z.boolean(), true),
  presets: slot(storage, "presets", z.array(presetSchema), []),
  scanner: slot(storage, "scanner", deviceSchema, undefined),
  unsaved: isFirstWindow
    ? slot(storage, "unsaved", documentsSchema, [])
    : undefined,
});

/**
 * One value kept as JSON under `key`. One that can't be read, such as from a
 * later version, is logged and reads as `none`.
 */
const slot = <Schema extends z.ZodType, None>(
  storage: Storage,
  key: string,
  shape: Schema,
  none: None,
): Slot<z.output<Schema> | None> => ({
  read: () => {
    const text = storage.getItem(key);
    if (text === null) {
      return none;
    } else {
      try {
        return shape.parse(JSON.parse(text));
      } catch (error) {
        // biome-ignore lint/suspicious/noConsole: the app opens without it; say why
        console.error(`cannot read the ${key} kept from last time`, error);
        return none;
      }
    }
  },
  write: (value) => {
    if (value === undefined) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, JSON.stringify(value));
    }
  },
});
