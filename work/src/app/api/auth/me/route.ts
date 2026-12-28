import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { app } from "../../../../dashboard/github-auth";
import { keepSession, sessionOf } from "../../../../dashboard/session";

/** Whether sign-in is set up here, and the maintainer's login when they're signed in. */
export const GET = async (req: NextRequest) => {
  const session = await sessionOf(req);
  return keepSession(
    NextResponse.json(
      { available: app() !== undefined, login: session?.login ?? null },
      { headers: { "Cache-Control": "no-store" } },
    ),
    session?.renewed,
  );
};
