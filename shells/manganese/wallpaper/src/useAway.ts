import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import { logger } from "@domicile-desktop/sdk/logger";
import { eachOf } from "@domicile-desktop/sdk/streams";
import { WatchState } from "@domicile-desktop/sdk/system";
import { useEffect, useState } from "react";
import { DWELL_MS } from "./dwell";

/**
 * Whether nobody has been at the desk for as long as a photograph shows: no
 * input, and no app holding the screens on, such as a video playing. For
 * `Wallpaper`'s `away`. `false` until the compositor says otherwise, and if
 * it can't watch.
 */
export const useAway = (domicile: Pick<Domicile, "session">): boolean => {
  const [away, setAway] = useState(false);

  useEffect(() => {
    const watch = new WatchState<boolean>();
    domicile.session
      .idleAfter(DWELL_MS / 1000)
      .then((result) => {
        result.match({
          Err: reportFailure,
          Ok: (listening) => {
            watch.listen(listening);
            eachOf(listening.items, setAway).catch(reportFailure);
          },
        });
      })
      .catch(reportFailure);
    return () => {
      watch.stop();
    };
  }, [domicile]);

  return away;
};

const log = logger("idle");

/** Log that the wallpaper keeps rotating while nobody is at the desk. */
const reportFailure = (error: unknown): void => {
  log.error("the wallpaper cannot tell when nobody is at the desk", error);
};
