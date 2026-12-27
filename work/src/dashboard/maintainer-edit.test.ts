import { expect, test } from "bun:test";
import { NextRequest } from "next/server";
import { z } from "zod";

import { ORIGIN } from "./github-auth";
import { answerEdit } from "./maintainer-edit";

const ask = async (origin: string) => {
  const req = new NextRequest(`${ORIGIN}/api/verify/log`, {
    body: "{}",
    method: "POST",
  });
  // The test DOM drops an origin given at construction, as a browser would.
  req.headers.set("origin", origin);
  const answer = await answerEdit(req, z.object({}), () => {
    throw new Error("made an edit");
  });
  return answer.status;
};

test("refuses another site's request", async () => {
  expect(await ask("https://example.com")).toBe(403);
});

test("refuses a visitor who isn't signed in", async () => {
  expect(await ask(ORIGIN)).toBe(401);
});
