import type { Pool } from "./model";
import type { Issue } from "./verify";

const API = "https://api.github.com/repos/cprussin/domicile";

/** The closed, locked issue whose body carries `pool.json`, which the sync writes. */
export const POOL_ISSUE = 3449;

export const POOL_URL = `${API}/issues/${String(POOL_ISSUE)}`;
export const VERIFY_URL = `${API}/issues?labels=${encodeURIComponent("verify stable")}&state=all&per_page=20`;

const FENCE = /```json\r?\n([\s\S]*?)\r?\n```/;

/** Reads `pool.json` from the data issue's body, where the sync writes it as a JSON code block. */
export const decodePool = (body: string): Pool => {
  const m = FENCE.exec(body);
  if (!m) {
    throw new Error("the data issue carries no pool");
  }
  return JSON.parse(m[1] ?? "") as Pool;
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

export const loadPool = async (fetcher: typeof fetch = fetch) =>
  decodePool(((await getJson(POOL_URL, fetcher)) as Issue).body ?? "");

export const loadVerify = async (fetcher: typeof fetch = fetch) =>
  (await getJson(VERIFY_URL, fetcher)) as Issue[];
