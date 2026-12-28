import { logger } from "@domicile-desktop/sdk/logger";
import { useEffect, useMemo, useState } from "react";

import type { FoundApps } from "./found-apps";
import { holdsEveryWord } from "./holds-every-word";

const log = logger("launcher");

/**
 * The applications and bookmarks matching `query`, searched again on every
 * change. Stale answers are dropped.
 *
 * The empty query is never searched. It uses `opening` (see
 * `useOpeningApps`), read before the launcher opened, so the first rows don't
 * shift in late. Until a query is answered, the rows shown before it whose
 * names match it stay.
 */
export const useFoundApps = (
  searchApps: (query: string) => Promise<FoundApps>,
  query: string,
  opening: FoundApps,
): FoundApps => {
  const [answer, setAnswer] = useState({ found: opening, query: "" });

  useEffect(() => {
    let current = true;
    if (query !== "") {
      searchApps(query)
        .then(({ apps, bookmarks }) => {
          if (current) {
            setAnswer({ found: { apps, bookmarks }, query });
          }
        })
        .catch((error: unknown) => {
          log.error("Could not search the applications", error);
        });
    }
    return () => {
      current = false;
    };
  }, [searchApps, query]);

  return useMemo(() => {
    if (query === "") {
      return opening;
    } else {
      return answer.query === query
        ? answer.found
        : stillMatching(answer.found, query);
    }
  }, [answer, opening, query]);
};

/** `found` without the rows whose names do not match `query`. */
const stillMatching = (
  { apps, bookmarks }: FoundApps,
  query: string,
): FoundApps => ({
  apps: apps.filter(({ name }) => holdsEveryWord(name, query)),
  bookmarks: bookmarks.filter(({ name }) => holdsEveryWord(name, query)),
});
