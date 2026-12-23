import { NextResponse } from "next/server";

import { app, CALLBACK, STATE_COOKIE } from "../../../../dashboard/github-auth";

/** Starts the GitHub sign-in, with a one-time state the callback checks. */
export const GET = () => {
  const a = app();
  if (!a) {
    return new NextResponse("Sign-in isn't set up here.", { status: 404 });
  }
  const state = crypto.randomUUID();
  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", a.id);
  url.searchParams.set("redirect_uri", CALLBACK);
  url.searchParams.set("state", state);
  const res = NextResponse.redirect(url);
  res.cookies.set(STATE_COOKIE, state, {
    httpOnly: true,
    maxAge: 600,
    path: "/api/auth",
    sameSite: "lax",
    secure: true,
  });
  return res;
};
