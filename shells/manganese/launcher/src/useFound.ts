import type { DomicileFileSearch } from "@domicile-desktop/sdk/domicile-host";
import { logger } from "@domicile-desktop/sdk/logger";
import { superseded } from "@domicile-desktop/sdk-react/superseded";
import { useEffect, useMemo, useState } from "react";

import type { After } from "./after";
import { afterMs } from "./after";
import { holdsEveryWord } from "./holds-every-word";

const log = logger("launcher");

/**
 * How often to repeat a query while the host's index is still building.
 *
 * Indexing a home takes seconds and nothing signals new results, so the hook
 * polls. One second fills the list visibly without searching every frame.
 */
const ASK_AGAIN = afterMs(1000);

/** The host's search result. */
export type Found = DomicileFileSearch;

/** The result before the host has answered. */
const NOTHING_YET: Found = { files: [], indexing: false, matched: 0 };

/**
 * The host's file search results for `query`, re-queried on every change.
 *
 * The compositor indexes home and returns only matches (see
 * `domicile_host::file_search`). Answers for a stale query are dropped, since
 * they can arrive out of order. Until the current query is answered, the last
 * answer's files that still match it stay.
 *
 * Before the first answer the result is empty, not an error or "indexing". If
 * the compositor can't read home it never answers; the box still accepts a
 * path, URL or search.
 */
export const useFound = (
  search: (query: string) => Promise<Found>,
  query: string,
  again: After = ASK_AGAIN,
): Found => {
  const [answer, setAnswer] = useState({ found: NOTHING_YET, query });

  useEffect(() => {
    let current = true;
    let stopAsking: (() => void) | undefined;
    const ask = () => {
      search(query)
        .then(({ files, indexing, matched }) => {
          if (current) {
            setAnswer({ found: { files, indexing, matched }, query });
            if (indexing) {
              stopAsking = again(ask);
            }
          }
        })
        .catch((error: unknown) => {
          // A newer search replaced this one, and is what the box is waiting on.
          if (!superseded(error)) {
            log.error("The host could not search the home", error);
          }
        });
    };
    ask();
    return () => {
      current = false;
      stopAsking?.();
    };
  }, [again, search, query]);

  return useMemo(
    () =>
      answer.query === query
        ? answer.found
        : stillMatching(answer.found, query),
    [answer, query],
  );
};

/** `found` without the files that do not match `query`. */
const stillMatching = (
  { files, indexing, matched }: Found,
  query: string,
): Found => {
  const matching = files.filter((path) => holdsEveryWord(path, query));
  return {
    files: matching,
    indexing,
    matched: matched - (files.length - matching.length),
  };
};
