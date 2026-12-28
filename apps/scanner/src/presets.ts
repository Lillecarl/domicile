// The presets: what is scanned, with the settings that suit it.

import { z } from "zod";
import { FORMATS } from "./file-names";
import type { Settings } from "./settings";
import { DOCUMENT, settingsSchema } from "./settings";

export const presetSchema = z.object({
  hint: z.string(),
  id: z.string(),
  name: z.string(),
  settings: settingsSchema,
});

export type Preset = z.output<typeof presetSchema>;

export const DOCUMENT_PRESET: Preset = {
  hint: "Color PDF you can search",
  id: "document",
  name: "Document",
  settings: { ...DOCUMENT, turns: "text" },
};

export const PHOTOS_PRESET: Preset = {
  hint: "600 dpi, each its own file",
  id: "photo",
  name: "Photos",
  settings: {
    ...DOCUMENT,
    dpi: 600,
    save: {
      ...DOCUMENT.save,
      format: "jpeg",
      name: "{date} Photo",
      oneFile: false,
      quality: 92,
      readText: false,
    },
    subject: "picture",
  },
};

/** The app's own presets. The user's come after them. */
export const PRESETS: readonly Preset[] = [
  DOCUMENT_PRESET,
  PHOTOS_PRESET,
  {
    hint: "Small black & white PDF",
    id: "receipt",
    name: "Receipt",
    settings: {
      ...DOCUMENT,
      blackBelow: 62,
      colors: "black_and_white",
      dpi: 200,
      save: { ...DOCUMENT.save, name: "{date} {first line}" },
      turns: "text",
    },
  },
  {
    hint: "Negatives turned to positives",
    id: "film",
    name: "Film & slides",
    settings: {
      ...DOCUMENT,
      deep: true,
      dpi: 4800,
      save: {
        ...DOCUMENT.save,
        deep: true,
        format: "tiff",
        name: "{date} Film",
        oneFile: false,
        readText: false,
      },
      sharpen: 30,
      source: "film",
      subject: "picture",
    },
  },
];

/** The user's preset holding `settings`, but for the password. */
export const presetNamed = (
  name: string,
  settings: Settings,
  id: string,
): Preset => ({
  hint: `${String(settings.dpi)} dpi, ${FORMATS[settings.save.format]}`,
  id,
  name,
  settings: withoutPassword(settings),
});

/** `settings` as a preset can hold them. */
export const withoutPassword = (settings: Settings): Settings => ({
  ...settings,
  save: { ...settings.save, password: "" },
});

/** Whether the user made `preset`, so can delete it. */
export const isOwn = ({ id }: Preset): boolean =>
  PRESETS.every((preset) => preset.id !== id);
