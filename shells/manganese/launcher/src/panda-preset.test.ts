import { describe, expect, it } from "bun:test";

import { launcherPreset } from "./panda-preset";

describe("the launcher preset", () => {
  it("colors code variables and types as before until a theme changes them", () => {
    const colors = launcherPreset.theme?.extend?.semanticTokens?.colors;

    expect(colors).toStrictEqual({
      syntaxType: {
        value: "color-mix(in oklab, {colors.warning} 60%, {colors.danger})",
      },
      syntaxVariable: {
        value: "color-mix(in oklab, {colors.accent} 55%, {colors.foreground})",
      },
    });
  });
});
