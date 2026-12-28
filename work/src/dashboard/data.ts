import { codeChangesSchema } from "./code-change";
import { parseHardware } from "./hardware";
import type { Pool } from "./model";
import type { Issue } from "./verify";

const API = "https://api.github.com/repos/cprussin/domicile";

/** The closed, locked issue whose body carries `pool.json`, which the sync writes. */
export const POOL_ISSUE = 3449;

/** The closed, locked issue that lists the computers checks are tested on. */
export const HARDWARE_ISSUE = 4755;

/** The closed, locked issue where the sync lists checks whose code changed. */
export const CHANGES_ISSUE = 4757;

export const POOL_URL = `${API}/issues/${String(POOL_ISSUE)}`;
export const VERIFY_URL = `${API}/issues?labels=${encodeURIComponent("verify stable")}&state=all&per_page=100`;

const FENCE = /```json\r?\n([\s\S]*?)\r?\n```/;

/** Reads `pool.json` from the data issue's body, where the sync writes it as a JSON code block. */
export const decodePool = (body: string) => fenced(body) as Pool;

const fenced = (body: string): unknown => {
  const m = FENCE.exec(body);
  if (!m) {
    throw new Error("the data issue holds no data");
  }
  return JSON.parse(m[1] ?? "");
};

const getJson = async (url: string, fetcher: typeof fetch) => {
  const r = await fetcher(url, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!r.ok) {
    throw new Error(
      r.status === 403
        ? "GitHub's hourly limit ran out; try later"
        : `GitHub said ${String(r.status)}`,
    );
  }
  return (await r.json()) as unknown;
};

/**
 * The whole pool: the first data issue, plus the items of the issue it names
 * named in `more`, and the next each of those names (the sync splits the data
 * across as many issues as it needs), with what the sync left out to save room
 * (a piece's or blocker's title and status, read by number) filled back in.
 */
export const loadPool = async (fetcher: typeof fetch = fetch) => {
  const pool = decodePool(
    ((await getJson(POOL_URL, fetcher)) as Issue).body ?? "",
  );
  // Each part names the next one; stop at a repeat so a bad link can't loop.
  const seen = new Set<number>();
  for (let next = pool.more; next !== undefined && !seen.has(next); ) {
    seen.add(next);
    const more = decodePool(
      ((await getJson(`${API}/issues/${String(next)}`, fetcher)) as Issue)
        .body ?? "",
    );
    pool.items = [...pool.items, ...more.items];
    next = more.more;
  }
  return hydrate(pool);
};

/** Fills each piece's and blocker's title and status from its own item. */
export const hydrate = (pool: Pool): Pool => {
  const byN = new Map(pool.items.map((t) => [t.n, t]));
  for (const t of pool.items) {
    // Left out of the published copy when they don't apply.
    t.subDone = (t.subDone as number | undefined) ?? 0;
    t.subTotal = (t.subTotal as number | undefined) ?? 0;
    t.subItems = t.subItems.map((s) => {
      const item = byN.get(s.n);
      return item
        ? {
            ...s,
            status: item.status,
            title: (s.title as string | undefined) ?? item.title,
          }
        : s;
    });
    t.blockedBy = t.blockedBy.map((b) => ({
      ...b,
      title:
        (b.title as string | undefined) ??
        byN.get(b.n)?.title ??
        `#${String(b.n)}`,
    }));
  }
  return pool;
};

export const loadVerify = async (fetcher: typeof fetch = fetch) =>
  (await getJson(VERIFY_URL, fetcher)) as Issue[];

export const loadHardware = async (fetcher: typeof fetch = fetch) => {
  const url = `${API}/issues/${String(HARDWARE_ISSUE)}`;
  return parseHardware(((await getJson(url, fetcher)) as Issue).body ?? "");
};

export const loadCodeChanges = async (fetcher: typeof fetch = fetch) => {
  const url = `${API}/issues/${String(CHANGES_ISSUE)}`;
  const { body } = (await getJson(url, fetcher)) as Issue;
  return codeChangesSchema.parse(fenced(body ?? "")).checks;
};
