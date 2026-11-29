import type { Keymaps } from "@domicile-desktop/sdk/keymap-choice";
import { perDesktop } from "@domicile-desktop/sdk-react/per-desktop";
import type { SharedWatch } from "@domicile-desktop/sdk-react/shared-watch";
import { sharedWatch } from "@domicile-desktop/sdk-react/shared-watch";

import { hostKeymaps } from "./host-keymaps";

/** The keymaps, watched once for every bar, the lock screen and the toast. */
export const deskKeymaps = perDesktop(
  (domicile): SharedWatch<Keymaps> =>
    sharedWatch((onKeymaps) => hostKeymaps(domicile).watch(onKeymaps)),
);
