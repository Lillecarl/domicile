import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import {
  gh,
  isMaintainer,
  ORIGIN,
  REPO,
  TOKEN_COOKIE,
  VERIFY_LABEL,
} from "../../../../dashboard/github-auth";
import { setCheck, writeOutcome } from "../../../../dashboard/tick";

const EDITS = `query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){issue(number:$n){a:userContentEdits(first:20){nodes{id}} b:userContentEdits(last:20){nodes{id}}}}}`;

const fail = (status: number, error: string) =>
  NextResponse.json({ error }, { status });

/**
 * Ticks or unticks one check in a `verify stable` issue, as the signed-in
 * maintainer. Only the matching line changes. GitHub can't refuse a write
 * made against a stale body, so the issue's edit history is read before and
 * after: if another edit landed at the same moment, the answer says so.
 */
export const POST = async (req: NextRequest) => {
  // Same-site only: the token cookie is SameSite=Strict, and the page must be ours.
  if (req.headers.get("origin") !== ORIGIN) {
    return fail(403, "Not from the work page");
  }
  const token = req.cookies.get(TOKEN_COOKIE)?.value;
  if (!token || !(await isMaintainer(token))) {
    return fail(401, "Sign in first");
  }
  const input = (await req.json().catch(() => undefined)) as
    | { issue?: unknown; text?: unknown; done?: unknown }
    | undefined;
  const { issue, text, done } = input ?? {};
  if (
    typeof issue !== "number" ||
    !Number.isInteger(issue) ||
    typeof text !== "string" ||
    typeof done !== "boolean"
  ) {
    return fail(400, "Bad request");
  }
  const path = `/repos/${REPO}/issues/${String(issue)}`;
  const read = async () => {
    const r = await gh(token, path);
    return r.ok
      ? ((await r.json()) as {
          body: string | null;
          labels: { name: string }[];
        })
      : undefined;
  };
  // The history first: an edit landing between it and the body read then
  // shows up as a race, not as ours.
  const before = await editIds(token, issue);
  if (!before) {
    return fail(502, "Couldn't read the list's history; nothing changed");
  }
  const cur = await read();
  if (!cur) {
    return fail(502, "GitHub didn't answer; try again");
  }
  if (!cur.labels.some((l) => l.name === VERIFY_LABEL)) {
    return fail(403, "Not a verify list");
  }
  const body = cur.body ?? "";
  const sent = setCheck(body, text, done);
  if (sent === undefined) {
    return fail(409, "That check isn't in the list (or is there twice)");
  }
  if (sent === body) {
    return NextResponse.json({ done });
  }
  const w = await gh(token, path, {
    body: JSON.stringify({ body: sent }),
    method: "PATCH",
  });
  if (!w.ok) {
    return fail(502, `GitHub said ${String(w.status)}; nothing changed`);
  }
  // The history can lag the write by a moment.
  let outcome: ReturnType<typeof writeOutcome> = "pending";
  for (let i = 0; i < 4 && outcome === "pending"; i++) {
    if (i > 0) {
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
    const after = await editIds(token, issue);
    outcome = after ? writeOutcome(before, after) : "pending";
  }
  if (outcome === "clean") {
    return NextResponse.json({ done });
  }
  // Another edit landed at the same moment (or the history didn't show ours):
  // check the tick survived, and say what may need a look.
  const now = await read();
  if (now && setCheck(now.body ?? "", text, done) !== (now.body ?? "")) {
    return fail(
      409,
      "Another edit landed at the same moment and undid this tick; try again",
    );
  }
  return NextResponse.json({
    done,
    warning: `Saved, but another edit landed at the same moment; check #${String(issue)} on GitHub that nothing else was lost.`,
  });
};

/**
 * The ids of the issue body's saved versions (its first and last 20, since
 * GitHub doesn't document their order), or `undefined` when GitHub won't say.
 */
const editIds = async (token: string, n: number) => {
  const [owner, name] = REPO.split("/");
  type Edits = { nodes?: { id: string }[] };
  try {
    const h = await gh(token, "/graphql", {
      body: JSON.stringify({ query: EDITS, variables: { n, name, owner } }),
      method: "POST",
    });
    if (!h.ok) {
      return undefined;
    }
    const j = (await h.json()) as {
      errors?: unknown[];
      data?: { repository?: { issue?: { a?: Edits; b?: Edits } } };
    };
    const issue = j.data?.repository?.issue;
    if (j.errors?.length || !issue?.a?.nodes || !issue.b?.nodes) {
      return undefined;
    }
    return [...new Set([...issue.a.nodes, ...issue.b.nodes].map((e) => e.id))];
  } catch {
    return undefined;
  }
};
