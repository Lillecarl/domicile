// A session's cookies for a test: kept by host, as the engine keeps those with
// no `Domain`, and given back to that host's URLs.

import type { Cookie, Cookies } from "./session-calls.ts";
import { giveJar } from "./session-cookies.ts";

/** A cookie of `host` alone, with what `more` says. */
export const siteCookie = (
  name: string,
  host: string,
  more: Partial<Cookie> = {},
): Cookie => ({
  domain: host,
  hostOnly: true,
  httpOnly: false,
  name,
  path: "/",
  sameSite: "unspecified",
  secure: false,
  session: true,
  value: "1",
  ...more,
});

/** A session whose cookies start as `cookies`; `kept` names what it holds. */
export const cookieSession = (cookies: readonly Cookie[] = []) => {
  const jar = [...cookies];
  const session = {
    get kept() {
      return jar.map(({ name }) => name);
    },
  };
  giveJar(session, {
    cookies: {
      get: ({ url = "" }) => {
        const { hostname } = new URL(url);
        return Promise.resolve(
          jar.filter(
            ({ domain, hostOnly }) =>
              hostname === domain.replace(/^\./, "") ||
              (!hostOnly && hostname.endsWith(domain)),
          ),
        );
      },
      set: ({ name = "", sameSite = "unspecified", url, value = "" }) => {
        jar.push(siteCookie(name, new URL(url).hostname, { sameSite, value }));
        return Promise.resolve();
      },
    } satisfies Pick<Cookies, "get" | "set">,
    refused: (why) => {
      throw new Error(why);
    },
    send: (input) => Promise.resolve(new Response(`sent ${String(input)}`)),
    userAgent: () => "Notes/1 Electron/45",
  });
  return session;
};
