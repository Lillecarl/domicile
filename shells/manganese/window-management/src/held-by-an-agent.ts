import type { BrowserWindow } from "@domicile-desktop/sdk/desktop/browser";
import type { Seat } from "@domicile-desktop/sdk/desktop/seats";

import { appIdOf, browserIdOf } from "./window";

/**
 * Whether an agent's seat holds window `id`. Seats name a client's window by
 * its app id and a browser window by the engine's id for it.
 */
export const heldByAnAgent = (
  seats: readonly Seat[] | undefined,
  id: string,
): boolean => {
  const named = appIdOf(id) ?? browserIdOf(id);
  return (
    named !== undefined &&
    (seats ?? []).some(({ holds }) => holds.includes(named))
  );
};

/**
 * `listed` as its agent's window, when a page in a window an agent's seat holds
 * opened it. Any other window is as it was listed.
 */
export const openedForAnAgent = (
  seats: readonly Seat[] | undefined,
  listed: BrowserWindow,
): BrowserWindow => {
  const seat =
    listed.agent === undefined
      ? seats?.find(({ holds }) => holds.some((id) => id === listed.opener))
      : undefined;
  return seat === undefined ? listed : { ...listed, agent: seat.id };
};
