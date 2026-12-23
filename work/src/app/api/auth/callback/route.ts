import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import {
  app,
  CALLBACK,
  isMaintainer,
  ORIGIN,
  STATE_COOKIE,
  TOKEN_COOKIE,
} from "../../../../dashboard/github-auth";

/** Finishes the sign-in: checks the state, swaps the code for a token, keeps it only for the maintainer. */
export const GET = async (req: NextRequest) => {
  const a = app();
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const expected = req.cookies.get(STATE_COOKIE)?.value;
  if (!a || !code || !state || state !== expected) {
    return new NextResponse("Sign-in failed; try again.", { status: 400 });
  }
  const r = await fetch("https://github.com/login/oauth/access_token", {
    body: JSON.stringify({
      client_id: a.id,
      client_secret: a.secret,
      code,
      redirect_uri: CALLBACK,
    }),
    cache: "no-store",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    method: "POST",
  });
  const t = (await r.json()) as { access_token?: string; expires_in?: number };
  if (!t.access_token || !(await isMaintainer(t.access_token))) {
    return new NextResponse("Only the maintainer can tick checks.", {
      status: 403,
    });
  }
  const res = NextResponse.redirect(`${ORIGIN}/#verify`);
  res.cookies.delete({ name: STATE_COOKIE, path: "/api/auth" });
  res.cookies.set(TOKEN_COOKIE, t.access_token, {
    httpOnly: true,
    maxAge: Math.min(t.expires_in ?? 28_800, 28_800),
    path: "/api",
    sameSite: "strict",
    secure: true,
  });
  return res;
};
