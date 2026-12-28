import { expect, test } from "bun:test";
import { NextRequest } from "next/server";
import { z } from "zod";

import { ORIGIN, REFRESH_COOKIE } from "./github-auth";
import { answerEdit } from "./maintainer-edit";
import type { Session } from "./session";

const ask = (origin: string, session?: Session) => {
  const req = new NextRequest(`${ORIGIN}/api/verify/log`, {
    body: "{}",
    method: "POST",
  });
  // The test DOM drops an origin given at construction, as a browser would.
  req.headers.set("origin", origin);
  return answerEdit(
    req,
    z.object({}),
    () => {
      throw new Error("made an edit");
    },
    () => Promise.resolve(session),
  );
};

test("refuses another site's request", async () => {
  expect((await ask("https://example.com")).status).toBe(403);
});

test("refuses a visitor who isn't signed in", async () => {
  expect((await ask(ORIGIN)).status).toBe(401);
});

test("saves a renewed sign-in even when the edit fails", async () => {
  const renewed = { access_token: "new", refresh_token: "next" };
  const answer = await ask(ORIGIN, { login: "me", renewed, token: "new" });
  expect(answer.status).toBe(500);
  expect(answer.cookies.get(REFRESH_COOKIE)?.value).toBe("next");
});
