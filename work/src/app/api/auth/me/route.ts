import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import {
  app,
  MAINTAINER_ID,
  TOKEN_COOKIE,
  userOf,
} from "../../../../dashboard/github-auth";

/** Whether sign-in is set up here, and the maintainer's login when they're signed in. */
export const GET = async (req: NextRequest) => {
  const token = req.cookies.get(TOKEN_COOKIE)?.value;
  const user = token ? await userOf(token) : undefined;
  return NextResponse.json(
    {
      available: app() !== undefined,
      login: user?.id === MAINTAINER_ID ? user.login : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
};
