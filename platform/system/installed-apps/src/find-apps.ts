// A launcher's search over installed applications.

import type { InstalledApp } from "@domicile-desktop/sdk/system";
import { ranked } from "./ranked";

/** What an application is found by, in lower case. */
type Findable = Pick<InstalledApp, "genericName" | "id" | "keywords" | "name">;

/**
 * Up to `limit` applications matching `query`, best first.
 *
 * Every query word must appear, case-insensitively, in the name, generic name
 * or keywords. Names that start with the query rank first, then sort by name.
 */
export const findApps = <T extends Findable>(
  apps: readonly T[],
  query: string,
  limit: number,
): T[] =>
  ranked(apps, query, limit, {
    name: ({ name }) => name,
    tieBreak: ({ id }) => id,
    words: ({ genericName, keywords, name }) =>
      [name, genericName ?? "", ...keywords].join("\n").toLowerCase(),
  });
