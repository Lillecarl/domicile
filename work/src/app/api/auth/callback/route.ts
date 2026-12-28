import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import {
  app,
  CALLBACK,
  ORIGIN,
  STATE_COOKIE,
} from "../../../../dashboard/github-auth";
import {
  askForTokens,
  isMaintainer,
  keepSession,
} from "../../../../dashboard/session";

/** Finishes the sign-in: checks the state, swaps the code for tokens, keeps them only for the maintainer. */
export const GET = async (req: NextRequest) => {
  const a = app();
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const expected = req.cookies.get(STATE_COOKIE)?.value;
  if (!a || !code || !state || state !== expected) {
    return new NextResponse("Sign-in failed; try again.", { status: 400 });
  }
  const tokens = await askForTokens({ code, redirect_uri: CALLBACK });
  if (tokens === undefined || !(await isMaintainer(tokens.access_token))) {
    return new NextResponse("Only the maintainer can tick checks.", {
      status: 403,
    });
  }
  const res = NextResponse.redirect(`${ORIGIN}/#verify`);
  res.cookies.delete({ name: STATE_COOKIE, path: "/api/auth" });
  return keepSession(res, tokens);
};
