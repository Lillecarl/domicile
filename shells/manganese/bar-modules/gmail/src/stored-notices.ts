import { z } from "zod";

// The mail notifications still up, stored locally: the compositor keeps them
// when the shell reloads, and a press or a read mail must still find them.

/** The storage key, versioned per the persisted-state rule. */
const KEY = "gmail-notices:v1";

/** The most kept: as many notifications as the compositor keeps. */
const MOST_KEPT = 100;

const shownSchema = z.object({
  email: z.string(),
  profile: z.string().optional(),
  /** The thread a press opens; the inbox for `undefined`. */
  thread: z.string().optional(),
  unread: z.array(z.string()).readonly(),
});

/**
 * One notification still up: its account, the thread a press opens, and its
 * unread messages.
 */
export type Shown = z.infer<typeof shownSchema>;

/**
 * The stored notifications, by id. Parsed rather than cast: an unreadable
 * value counts as none.
 */
export const storedNotices = (): Map<number, Shown> => {
  const stored = globalThis.localStorage.getItem(KEY);
  return new Map(
    stored === null ? [] : (storedSchema.safeParse(stored).data ?? []),
  );
};

/** Stores the newest of `shown` for the next load. */
export const storeNotices = (shown: ReadonlyMap<number, Shown>): void => {
  globalThis.localStorage.setItem(
    KEY,
    JSON.stringify([...shown].slice(-MOST_KEPT)),
  );
};

// Invalid JSON is a parse issue, not a throw, so it is handled like any other
// invalid value.
const storedSchema = z
  .string()
  .transform((text, context): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      context.addIssue({ code: "custom", message: "not JSON" });
      return z.NEVER;
    }
  })
  .pipe(z.array(z.tuple([z.number().int(), shownSchema])));
