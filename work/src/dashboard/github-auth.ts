// The work page's GitHub sign-in, for the maintainer to tick verify checks.
// Server only: it reads the GitHub App's secret.

/** The maintainer on GitHub. Check the id: ids, unlike logins, never pass to someone else. */
export const MAINTAINER = { id: 297_575, login: "cprussin" };
export const REPO = "cprussin/domicile";
export const VERIFY_LABEL = "verify stable";
export const TOKEN_COOKIE = "work_token";
export const REFRESH_COOKIE = "work_refresh";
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
