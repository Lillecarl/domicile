// The session's cookies a request from the main process carries and keeps,
// as Chromium picks them for Electron's `net` and `session.fetch`, and the
// user agent it goes by.

import type { Cookie, Cookies } from "./session-calls.ts";

type Jar = {
  readonly cookies: Pick<Cookies, "get" | "set">;
  /** Hears why the engine wouldn't keep a cookie. */
  readonly refused: (why: string) => void;
  /** The session's `fetch`. */
  readonly send: (
    input: string | Request,
    init?: RequestInit,
  ) => Promise<Response>;
  readonly userAgent: () => string;
};

/** Each session's cookies, for `net`, which a utility process loads alone. */
const jars = new WeakMap<object, Jar>();

/** Gives `session` the cookies its requests go by. */
export const giveJar = (session: object, jar: Jar) => {
  jars.set(session, jar);
};

const jarOf = (session: object) => {
  const jar = jars.get(session);
  if (jar === undefined) {
    // Electron's words.
    throw new TypeError("`session` should be an instance of the Session class");
  } else {
    return jar;
  }
};

/** Fetches with `session`, for `net`'s own fetch. */
export const sendAs = (
  session: object,
  input: string | Request,
  init?: RequestInit,
) => jarOf(session).send(input, init);

/** The user agent `session`'s requests go by. */
export const userAgentOf = (session: object) => jarOf(session).userAgent();

/** A request as cookies see it. */
export type CookieRequest = {
  readonly credentials: "include" | "omit" | "same-origin";
  /** What redirected to it, from the app's own request on. */
  readonly from: readonly string[];
  /** Its `Origin`. None is the app itself, which no site is foreign to. */
  readonly origin: string | undefined;
  readonly url: string;
};

/** The `Cookie` header `request` carries of `session`'s cookies, or none. */
export const cookieHeader = async (
  session: object,
  request: CookieRequest,
): Promise<string | undefined> => {
  const carried = hasCookies(request)
    ? (await jarOf(session).cookies.get({ url: request.url })).filter(
        (cookie) => isCarried(cookie, request),
      )
    : [];
  return carried.length === 0
    ? undefined
    : carried.map(({ name, value }) => `${name}=${value}`).join("; ");
};

/** Keeps in `session` the cookies `response` to `request` sets. */
export const keepCookies = async (
  session: object,
  request: CookieRequest,
  response: Response,
) => {
  const kept = hasCookies(request)
    ? response.headers
        .getSetCookie()
        .map((line) => cookieFrom(request.url, line))
        .filter(
          ({ sameSite }) =>
            sameSite === "no_restriction" || !isForeign(request),
        )
    : [];
  const { cookies, refused } = jarOf(session);
  for (const cookie of kept) {
    try {
      await cookies.set(cookie);
    } catch (error) {
      // A browser drops a cookie it can't keep and goes on.
      refused(
        `a cookie of ${new URL(request.url).origin} was dropped: ${String(error)}`,
      );
    }
  }
};

/** Whether `request` sends and keeps cookies at all. */
const hasCookies = ({ credentials, from, origin, url }: CookieRequest) => {
  if (/^https?:/.test(url)) {
    switch (credentials) {
      case "include":
        return true;
      case "omit":
        return false;
      case "same-origin":
        // One redirect elsewhere and back is no longer the origin's own.
        return [...from, url].every((each) => new URL(each).origin === origin);
    }
  } else {
    return false;
  }
};

/** The sites Chromium holds a request to `url` up against. */
const partiesOf = ({ from: [first], origin }: CookieRequest) =>
  [first, origin].filter((party) => party !== undefined);

/**
 * Whether `request` carries `cookie`: any that may cross sites, and others
 * only from their own site. Which sites are one takes the public suffix
 * list, which the host doesn't have. The engine does and refuses a cookie for
 * a whole suffix, so hosts under one cookie's `domain` are one site. Where
 * that doesn't tell, as for a cookie of one host, the cookie stays home.
 */
const isCarried = (cookie: Cookie, request: CookieRequest) => {
  const { hostname, protocol } = new URL(request.url);
  const domain = cookie.domain.replace(/^\./, "");
  return (
    cookie.sameSite === "no_restriction" ||
    partiesOf(request).every((party) => {
      const other = URL.canParse(party) ? new URL(party) : undefined;
      return (
        other?.protocol === protocol &&
        (other.hostname === hostname ||
          (!cookie.hostOnly &&
            (other.hostname === domain ||
              other.hostname.endsWith(`.${domain}`))))
      );
    })
  );
};

/** Whether `request` is surely to another site than one it came from. */
const isForeign = (request: CookieRequest) =>
  partiesOf(request).some(
    (party) =>
      !URL.canParse(party) ||
      lastLabels(new URL(party)) !== lastLabels(new URL(request.url)),
  );

/** The end of a host's name that two hosts of one site always share. */
const lastLabels = ({ hostname }: URL) =>
  hostname.split(".").slice(-2).join(".");

/** The `cookies.set` details for a `Set-Cookie` line a response to `url` had. */
const cookieFrom = (url: string, line: string) => {
  const [pair = "", ...attributes] = line.split(";").map((part) => part.trim());
  const split = pair.indexOf("=");
  const details: {
    url: string;
    name: string;
    value: string;
    domain?: string;
    path?: string;
    secure?: boolean;
    httpOnly?: boolean;
    expirationDate?: number;
    sameSite?: "unspecified" | "no_restriction" | "lax" | "strict";
  } = {
    name: pair.slice(0, split),
    url,
    value: pair.slice(split + 1),
  };
  for (const attribute of attributes) {
    const [key = "", value = ""] = attribute.split("=");
    switch (key.toLowerCase()) {
      case "domain":
        details.domain = value;
        break;
      case "path":
        details.path = value;
        break;
      case "secure":
        details.secure = true;
        break;
      case "httponly":
        details.httpOnly = true;
        break;
      case "max-age":
        details.expirationDate = Date.now() / 1000 + Number(value);
        break;
      case "expires":
        details.expirationDate ??= Date.parse(value) / 1000;
        break;
      case "samesite":
        details.sameSite =
          value.toLowerCase() === "none"
            ? "no_restriction"
            : (value.toLowerCase() as "lax" | "strict");
        break;
    }
  }
  return details;
};
