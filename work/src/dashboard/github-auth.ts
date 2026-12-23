// The work page's GitHub sign-in, for the maintainer to tick verify checks.
// Server only: it reads the GitHub App's secret.

/** The maintainer's GitHub user id (cprussin): ids, unlike logins, never pass to someone else. */
export const MAINTAINER_ID = 297_575;
export const REPO = "cprussin/domicile";
export const VERIFY_LABEL = "verify stable";
export const TOKEN_COOKIE = "work_token";
export const STATE_COOKIE = "work_oauth_state";
/** Where the work site is served; writes must come from a page there. */
export const ORIGIN = "https://work.domicile-desktop.com";
export const CALLBACK = `${ORIGIN}/api/auth/callback`;

/** The GitHub App's id and secret, set only on main's Vercel builds. */
export const app = () => {
  // biome-ignore lint/style/noProcessEnv: the one place the work site reads its environment
  const env = process.env;
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: read per request on Vercel, never by a turbo task
  const id = env.GITHUB_APP_CLIENT_ID;
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: read per request on Vercel, never by a turbo task
  const secret = env.GITHUB_APP_CLIENT_SECRET;
  return id && secret ? { id, secret } : undefined;
};

/** Calls GitHub's API as the signed-in user. */
export const gh = async (token: string, path: string, init: RequestInit = {}) =>
  fetch(`https://api.github.com${path}`, {
    ...init,
    cache: "no-store",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...init.headers,
    },
  });

/** The signed-in user, or `undefined` when the token is bad. */
export const userOf = async (token: string) => {
  const r = await gh(token, "/user");
  return r.ok ? ((await r.json()) as { id: number; login: string }) : undefined;
};

/** Whether the token is the maintainer's. */
export const isMaintainer = async (token: string | undefined) =>
  token !== undefined && (await userOf(token))?.id === MAINTAINER_ID;
