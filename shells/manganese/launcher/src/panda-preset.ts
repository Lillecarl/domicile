import { definePreset } from "@pandacss/dev";

/** The launcher's syntax colors and keyframes. */
export const launcherPreset = definePreset({
  name: "@domicile-desktop/manganese-launcher",
  theme: {
    extend: {
      keyframes: {
        // A bar of the launcher's now-playing meter. Each bar has its own
        // offset.
        equalizer: {
          "0%": { transform: "scaleY(0.3)" },
          "100%": { transform: "scaleY(1)" },
        },
      },
      semanticTokens: {
        colors: {
          // Types, the second headline level and video files in a preview.
          syntaxType: {
            value: "color-mix(in oklab, {colors.warning} 60%, {colors.danger})",
          },
          // Variables, the fourth headline level and code files in a preview.
          syntaxVariable: {
            value:
              "color-mix(in oklab, {colors.accent} 55%, {colors.foreground})",
          },
        },
      },
    },
  },
});
