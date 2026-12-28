import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import {
  app,
  ORIGIN,
  REFRESH_COOKIE,
  TOKEN_COOKIE,
} from "../../../../dashboard/github-auth";

/** Signs out: revokes the token at GitHub and drops the cookies. */
export const POST = async (req: NextRequest) => {
  if (req.headers.get("origin") !== ORIGIN) {
    return new NextResponse(null, { status: 403 });
  }
  const a = app();
  const token = req.cookies.get(TOKEN_COOKIE)?.value;
  if (a && token) {
    await fetch(`https://api.github.com/applications/${a.id}/token`, {
      body: JSON.stringify({ access_token: token }),
      cache: "no-store",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Basic ${btoa(`${a.id}:${a.secret}`)}`,
      },
      method: "DELETE",
    }).catch(() => undefined);
  }
  const res = new NextResponse(null, { status: 204 });
  res.cookies.delete({ name: TOKEN_COOKIE, path: "/api" });
  res.cookies.delete({ name: REFRESH_COOKIE, path: "/api" });
  return res;
};
