// The maintainer's sign-in, renewed when its token runs out. Server only.

import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  app,
  gh as defaultGh,
  MAINTAINER,
  REFRESH_COOKIE,
  TOKEN_COOKIE,
} from "./github-auth";

/** `renewed` holds new tokens the answer must save: GitHub has dropped the old ones. */
export type Session = { login: string; renewed?: Tokens; token: string };

/** The tokens GitHub signs someone in with. An app whose tokens never expire gets only the first. */
export type Tokens = z.infer<typeof tokensSchema>;

/** The maintainer's session, or `undefined` for anyone else. */
export const sessionOf = async (
  req: NextRequest,
  gh: typeof defaultGh = defaultGh,
  renew: typeof renewTokens = renewTokens,
): Promise<Session | undefined> => {
  const token = req.cookies.get(TOKEN_COOKIE)?.value;
  const who = token === undefined ? Who.Expired : await whose(token, gh);
  if (token !== undefined && who === Who.Maintainer) {
    return { login: MAINTAINER.login, token };
  }
  const refresh = req.cookies.get(REFRESH_COOKIE)?.value;
  if (who === Who.Other || refresh === undefined) {
    return undefined;
  }
  const renewed = await renew(refresh);
  return renewed !== undefined &&
    (await whose(renewed.access_token, gh)) === Who.Maintainer
    ? { login: MAINTAINER.login, renewed, token: renewed.access_token }
    : undefined;
};

/** Saves the tokens in the browser, each for as long as GitHub takes it. */
export const keepSession = <Answer extends NextResponse>(
  res: Answer,
  tokens: Tokens | undefined,
) => {
  if (tokens !== undefined) {
    res.cookies.set(TOKEN_COOKIE, tokens.access_token, {
      ...COOKIE,
      maxAge: tokens.expires_in ?? SIX_MONTHS,
    });
    if (tokens.refresh_token !== undefined) {
      res.cookies.set(REFRESH_COOKIE, tokens.refresh_token, {
        ...COOKIE,
        maxAge: tokens.refresh_token_expires_in ?? SIX_MONTHS,
      });
    }
  }
  return res;
};

/** Whether a new sign-in is the maintainer's. Unlike `sessionOf`, takes only GitHub's word for it. */
export const isMaintainer = async (
  token: string,
  gh: typeof defaultGh = defaultGh,
) => {
  const r = await gh(token, "/user");
  return r.ok && (await idIn(r)) === MAINTAINER.id;
};

/** Asks GitHub for tokens; `undefined` when it refuses the code or refresh token. */
export const askForTokens = async (
  grant: Record<string, string>,
): Promise<Tokens | undefined> => {
  const a = app();
  if (a === undefined) {
    return undefined;
  }
  const r = await fetch("https://github.com/login/oauth/access_token", {
    body: JSON.stringify({
      client_id: a.id,
      client_secret: a.secret,
      ...grant,
    }),
    cache: "no-store",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    method: "POST",
  });
  const answer = answerSchema.parse(await r.json());
  return "error" in answer ? undefined : answer;
};

const SIX_MONTHS = 15_897_600;

const COOKIE = {
  httpOnly: true,
  path: "/api",
  sameSite: "strict",
  secure: true,
} as const;

const tokensSchema = z.object({
  access_token: z.string(),
  expires_in: z.number().optional(),
  refresh_token: z.string().optional(),
  refresh_token_expires_in: z.number().optional(),
});

const answerSchema = z.union([tokensSchema, z.object({ error: z.string() })]);

const renewTokens = async (refresh: string) =>
  askForTokens({ grant_type: "refresh_token", refresh_token: refresh });

enum Who {
  Expired,
  Maintainer,
  Other,
}

/**
 * Whose token it is. Only the maintainer is ever given one, so it still counts
 * as theirs while GitHub can't say, such as past its rate limit.
 */
const whose = async (token: string, gh: typeof defaultGh) => {
  const r = await gh(token, "/user");
  if (r.status === 401) {
    return Who.Expired;
  }
  return !r.ok || (await idIn(r)) === MAINTAINER.id
    ? Who.Maintainer
    : Who.Other;
};

const idIn = async (r: Response) => userSchema.parse(await r.json()).id;

const userSchema = z.object({ id: z.number() });
