import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import type { Seat } from "@domicile-desktop/sdk/desktop/seats";
import { useCallback, useState } from "react";

import { appIdOf, browserIdOf } from "./window";

/** The active window the user handed an agent, by the name seats give it. */
type Lent = { readonly seat: string; readonly window: string };

export type LentWindow = {
  /**
   * Answers seat `seatId` asking for window `appId`, as seats name it.
   * Handing it over moves the user's keyboard off it first.
   */
  answer: (seatId: string, appId: string, handOver: boolean) => void;
  /** Whether window `id` is lent: it keeps the focus, but not the keyboard. */
  lent: (id: string) => boolean;
  /** The user reached into window `id`, which takes it back. */
  reached: (id: string) => void;
};

/**
 * The active window the user handed to an agent that asked for it. The agent's
 * keyboard can't go where the user's is, so a lent window stays focused and
 * lit but leaves the keyboard on the page, until the user reaches into it,
 * their focus moves, or the agent goes.
 */
export const useLentWindow = (
  domicile: Pick<Domicile, "seats" | "windows">,
  activeId: string | undefined,
  seats: readonly Seat[] | undefined,
): LentWindow => {
  const [lent, setLent] = useState<Lent | undefined>(undefined);
  const active = activeId === undefined ? undefined : seatNameOf(activeId);
  if (
    lent !== undefined &&
    (lent.window !== active ||
      !(seats ?? []).some((seat) => seat.id === lent.seat))
  ) {
    setLent(undefined);
  }

  const answer = useCallback(
    (seatId: string, appId: string, handOver: boolean) => {
      if (handOver && appId === active) {
        setLent({ seat: seatId, window: appId });
        domicile.windows.focusShell();
      }
      domicile.seats.answer(seatId, appId, handOver);
    },
    [active, domicile],
  );
  const reached = useCallback((id: string) => {
    const named = seatNameOf(id);
    setLent((before) => (before?.window === named ? undefined : before));
  }, []);
  const lentNow = lent?.window;
  const isLent = useCallback(
    (id: string) => lentNow !== undefined && seatNameOf(id) === lentNow,
    [lentNow],
  );
  return { answer, lent: isLent, reached };
};

/** Window `id` as seats name it: a client's app id, or the engine's id. */
const seatNameOf = (id: string): string | undefined =>
  appIdOf(id) ?? browserIdOf(id);
