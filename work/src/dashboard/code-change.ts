import { z } from "zod";

import type { Check } from "./verify";
import { splitCheck } from "./verify";

/** A check whose code changed after the version it passed on, as the sync found. */
const codeChangeSchema = z.object({
  /** When the pass it's about was logged; empty for a tick with no details. */
  at: z.string(),
  /** The commit's subject. */
  change: z.string(),
  /** The check's headline. */
  check: z.string(),
  /** The issue the check is in. */
  n: z.number(),
  sha: z.string(),
});

export type CodeChange = z.infer<typeof codeChangeSchema>;

export const codeChangesSchema = z.object({
  checks: z.array(codeChangeSchema),
});

/** What changed since a check's newest result, unless it was tested again since. */
export const changeSince = (
  changes: readonly CodeChange[],
  issue: number,
  { done, log, text }: Check,
) =>
  done
    ? changes.find(
        ({ at, check, n }) =>
          n === issue &&
          check === splitCheck(text).headline &&
          at === (log[0]?.entry?.at ?? ""),
      )
    : undefined;
