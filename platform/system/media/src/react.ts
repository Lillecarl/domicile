// Media players for a React shell: one watch per desktop, however many parts
// read it.

import type { Result } from "@cprussin/option-result";
import { perDesktop } from "@domicile-desktop/sdk/per-desktop";
import type { SystemError } from "@domicile-desktop/sdk/system";
import type { SharedWatch } from "@domicile-desktop/sdk-react/shared-watch";
import { sharedWatch } from "@domicile-desktop/sdk-react/shared-watch";
import { useDeskWatch } from "@domicile-desktop/sdk-react/use-shared-watch";

import type { Player } from "./media";
import { watchPlayers } from "./media";

/** The players, watched once per desktop. */
export const deskPlayers = perDesktop(
  (domicile): SharedWatch<Result<Player[], SystemError>> =>
    sharedWatch((onPlayers) => watchPlayers(domicile, onPlayers)),
);

/** The players, or `undefined` before the first read. */
export const usePlayers = (): Result<Player[], SystemError> | undefined =>
  useDeskWatch(deskPlayers);
