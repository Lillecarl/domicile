// Answers a request to change one of the log's issues. Server only.

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import type { z } from "zod";

import { editIssue } from "./edit-issue";
import { MAINTAINER_ID, ORIGIN, TOKEN_COOKIE, userOf } from "./github-auth";

type Edit = {
  allowed: (labels: string[]) => boolean;
  change: (body: string) => string | undefined;
  issue: number;
};

/**
 * Makes the edit `editOf` describes, given the parsed input and the login of
 * the signed-in maintainer, who alone may.
 */
export const answerEdit = async <Input>(
  req: NextRequest,
  schema: z.ZodType<Input>,
  editOf: (input: Input, who: string) => Edit,
) => {
  // Same-site only: the token cookie is SameSite=Strict, and the page must be ours.
  if (req.headers.get("origin") !== ORIGIN) {
    return fail(403, "Not from the work page");
  }
  const token = req.cookies.get(TOKEN_COOKIE)?.value;
  const user = token === undefined ? undefined : await userOf(token);
  if (token === undefined || user?.id !== MAINTAINER_ID) {
    return fail(401, "Sign in first");
  }
  const input = schema.safeParse(await req.json().catch(() => undefined));
  if (!input.success) {
    return fail(400, "Bad request");
  }
  const { allowed, change, issue } = editOf(input.data, user.login);
  const edited = await editIssue(token, issue, change, allowed);
  return "error" in edited
    ? fail(edited.status, edited.error)
    : NextResponse.json(edited);
};

const fail = (status: number, error: string) =>
  NextResponse.json({ error }, { status });
