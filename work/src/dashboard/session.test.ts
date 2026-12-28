import { describe, expect, it } from "bun:test";
import { NextRequest, NextResponse } from "next/server";

import {
  MAINTAINER,
  ORIGIN,
  REFRESH_COOKIE,
  TOKEN_COOKIE,
} from "./github-auth";
import { isMaintainer, keepSession, sessionOf } from "./session";

const RENEWED = {
  access_token: "new",
  expires_in: 28_800,
  refresh_token: "next",
  refresh_token_expires_in: 15_897_600,
};

const request = (cookies: Record<string, string>) => {
  const req = new NextRequest(`${ORIGIN}/api/auth/me`);
  // The test DOM drops cookies given at construction, as a browser would.
  for (const [name, value] of Object.entries(cookies)) {
    req.cookies.set(name, value);
  }
  return req;
};

/** GitHub's `/user`, answering by token; a token it doesn't list has expired. */
const users =
  (answers: Record<string, Response>) => (token: string, _path: string) =>
    Promise.resolve(
      answers[token]?.clone() ?? new Response(null, { status: 401 }),
    );

const maintainer = Response.json(MAINTAINER);
const refuse = () => Promise.resolve(undefined);

describe("sessionOf", () => {
  it("keeps a token that still works", async () => {
    expect(
      await sessionOf(
        request({ [TOKEN_COOKIE]: "old" }),
        users({ old: maintainer }),
        refuse,
      ),
    ).toEqual({ login: MAINTAINER.login, token: "old" });
  });

  it.each([
    ["is gone", { [REFRESH_COOKIE]: "r" }],
    ["has expired", { [REFRESH_COOKIE]: "r", [TOKEN_COOKIE]: "old" }],
  ])("renews the sign-in when the token %s", async (_, cookies) => {
    const renew = (token: string) =>
      Promise.resolve(token === "r" ? RENEWED : undefined);
    expect(
      await sessionOf(request(cookies), users({ new: maintainer }), renew),
    ).toEqual({ login: MAINTAINER.login, renewed: RENEWED, token: "new" });
  });

  it("stays signed in while GitHub refuses to answer", async () => {
    expect(
      await sessionOf(
        request({ [TOKEN_COOKIE]: "old" }),
        users({ old: new Response(null, { status: 403 }) }),
        refuse,
      ),
    ).toEqual({ login: MAINTAINER.login, token: "old" });
  });

  it("is nobody when GitHub refuses to renew, or for someone else", async () => {
    expect(
      await sessionOf(request({ [REFRESH_COOKIE]: "r" }), users({}), refuse),
    ).toBeUndefined();
    expect(
      await sessionOf(
        request({ [TOKEN_COOKIE]: "old" }),
        users({ old: Response.json({ id: 1, login: "other" }) }),
        refuse,
      ),
    ).toBeUndefined();
  });
});

describe("isMaintainer", () => {
  it("takes only GitHub's word for a new sign-in", async () => {
    const gh = users({
      mine: maintainer,
      refused: new Response(null, { status: 403 }),
      theirs: Response.json({ id: 1 }),
    });
    expect(await isMaintainer("mine", gh)).toBe(true);
    expect(await isMaintainer("refused", gh)).toBe(false);
    expect(await isMaintainer("theirs", gh)).toBe(false);
  });
});

describe("keepSession", () => {
  it("keeps the refresh token for as long as GitHub does", () => {
    const { cookies } = keepSession(new NextResponse(), RENEWED);
    expect(cookies.get(TOKEN_COOKIE)).toMatchObject({
      maxAge: 28_800,
      value: "new",
    });
    expect(cookies.get(REFRESH_COOKIE)).toMatchObject({
      httpOnly: true,
      maxAge: 15_897_600,
      sameSite: "strict",
      secure: true,
      value: "next",
    });
  });
});
