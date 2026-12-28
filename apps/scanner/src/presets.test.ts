import { describe, expect, it } from "bun:test";

import { PRESETS, presetNamed, presetSchema } from "./presets";
import { DOCUMENT } from "./settings";

describe(presetNamed, () => {
  it("keeps the settings through JSON", () => {
    const preset = presetNamed("Bills", { ...DOCUMENT, dpi: 200 }, "my-1");
    expect(presetSchema.parse(JSON.parse(JSON.stringify(preset)))).toEqual(
      preset,
    );
    expect(preset.hint).toBe("200 dpi, PDF");
  });
});

describe("PRESETS", () => {
  it("each has its own id", () => {
    expect(new Set(PRESETS.map(({ id }) => id)).size).toBe(PRESETS.length);
  });

  it("turn pages of text upright, and leave pictures as they lie", () => {
    expect(PRESETS.map(({ id, settings }) => [id, settings.turns])).toEqual([
      ["document", "text"],
      ["photo", "none"],
      ["receipt", "text"],
      ["film", "none"],
    ]);
  });
});
