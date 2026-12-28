import type { Result } from "@cprussin/option-result";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import { logger } from "@domicile-desktop/sdk/logger";
import type { SystemError } from "@domicile-desktop/sdk/system";
import type { SharedWatch } from "@domicile-desktop/sdk-react/shared-watch";
import type { Player } from "@domicile-desktop/system-media/media";
import {
  next,
  playPause,
  previous,
} from "@domicile-desktop/system-media/media";
import { useEffect, useMemo, useRef } from "react";
import { chosenPlayer, recentPlayers } from "./recent-players";

const log = logger("media");

/** What the keyboard's player keys do. */
export type PlayerKeys = {
  playPause: () => void;
  /**
   * Pauses what plays. MPRIS's `Stop` ends a web page's player, so Play could
   * not start it again.
   */
  stop: () => void;
  next: () => void;
  previous: () => void;
};

type MediaDesktop = { readonly dbus: Pick<Domicile["dbus"], "call"> };

/**
 * The player keys, acting on the media player that is playing, else the last
 * that played, as other desktops do.
 *
 * Holds the watch of `players` while mounted, to know which played last. A
 * press before the first reading, or with no player, does nothing.
 */
export const usePlayerKeys = (
  domicile: MediaDesktop,
  players: SharedWatch<Result<Player[], SystemError>>,
): PlayerKeys => {
  const recent = useRef<readonly Player[]>([]);
  useEffect(
    () =>
      players.subscribe(() => {
        players.current()?.match({
          Err: (error) => {
            log.error("Could not read the media players", error);
          },
          Ok: (now) => {
            recent.current = recentPlayers(recent.current, now);
          },
        });
      }),
    [players],
  );

  return useMemo(() => {
    const press =
      (ask: Ask, which = (_player: Player) => true) =>
      () => {
        const player = chosenPlayer(recent.current);
        if (player !== undefined && which(player)) {
          ask(domicile, player.name)
            .then((asked) => {
              asked.match({ Err: logRefusal, Ok: () => undefined });
            })
            .catch(logRefusal);
        }
      };
    return {
      next: press(next),
      playPause: press(playPause),
      previous: press(previous),
      stop: press(playPause, ({ status }) => status === "Playing"),
    };
  }, [domicile]);
};

type Ask = typeof playPause;

const logRefusal = (error: unknown) => {
  log.error("The media player refused a key", error);
};
