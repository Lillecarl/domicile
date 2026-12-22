import { runManganese } from "@domicile-desktop/manganese";
import {
  DEFAULT_KEYBINDINGS,
  exec,
} from "@domicile-desktop/manganese-window-management/keyboard/commands";

// Two terminal keys, each a foot of its own color, so a screen shows which
// key opened what. Each writes the keys and clicks it gets, as the terminal
// sends them to a program, to `/tmp/heard-<background>`.
const foot = (background: string) =>
  exec(
    "foot",
    `--override=colors-dark.background=${background}`,
    `--override=colors-light.background=${background}`,
    "sh",
    "-c",
    `stty raw -echo; printf '\\033[?1000h\\033[?1006h'; exec cat >/tmp/heard-${background}`,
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
