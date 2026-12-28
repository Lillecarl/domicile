// Answers a request to change one of the log's issues. Server only.

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import type { z } from "zod";

import { editIssue } from "./edit-issue";
import { ORIGIN } from "./github-auth";
import type { Session } from "./session";
import { keepSession, sessionOf } from "./session";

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
  session: typeof sessionOf = sessionOf,
) => {
  // Same-site only: the token cookie is SameSite=Strict, and the page must be ours.
  if (req.headers.get("origin") !== ORIGIN) {
    return fail(403, "Not from the work page");
  }
  const signedIn = await session(req);
  return signedIn === undefined
    ? fail(401, "Sign in first")
    : keepSession(
        // A renewed sign-in is saved even then: the old one no longer works.
        await edit(req, schema, editOf, signedIn).catch((error: unknown) =>
          fail(500, `Couldn't save: ${String(error)}`),
        ),
        signedIn.renewed,
      );
};

const edit = async <Input>(
  req: NextRequest,
  schema: z.ZodType<Input>,
  editOf: (input: Input, who: string) => Edit,
  { login, token }: Session,
) => {
  const input = schema.safeParse(await req.json().catch(() => undefined));
  if (!input.success) {
    return fail(400, "Bad request");
  }
  const { allowed, change, issue } = editOf(input.data, login);
  const edited = await editIssue(token, issue, change, allowed);
  return "error" in edited
    ? fail(edited.status, edited.error)
    : NextResponse.json(edited);
};

const fail = (status: number, error: string) =>
  NextResponse.json({ error }, { status });
