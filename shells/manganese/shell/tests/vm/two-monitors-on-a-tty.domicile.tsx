import { runManganese } from "@domicile-desktop/manganese";
import {
  DEFAULT_KEYBINDINGS,
  exec,
} from "@domicile-desktop/manganese-window-management/keyboard/commands";

// Two terminal keys, each a foot of its own color, so a screen shows which
// key opened what.
const foot = (background: string) =>
  exec(
    "foot",
    `--override=colors-dark.background=${background}`,
    `--override=colors-light.background=${background}`,
    "sleep",
    "600",
  );

export const Shell = runManganese({
  keybindings: {
    keybindings: {
      ...DEFAULT_KEYBINDINGS,
      "Meta+t": foot("3366cc"),
      "Meta+y": foot("cc6633"),
    },
  },
});
