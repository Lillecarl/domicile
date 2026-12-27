// Changes an issue's body as the signed-in maintainer. Server only.

import { z } from "zod";

import { gh as defaultGh, REPO } from "./github-auth";
import type { Issue } from "./verify";
import { issueSchema } from "./verify";

/** The longest body GitHub takes, in characters. */
const BODY_LIMIT = 65_536;

const EDITS = `query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){issue(number:$n){a:userContentEdits(first:20){nodes{id}} b:userContentEdits(last:20){nodes{id}}}}}`;

export type Edited =
  { issue: Issue; warning?: string } | { error: string; status: number };

/**
 * Writes `change(body)` to the issue, if `allowed` by its labels. Writes
 * nothing when `change` returns `undefined`.
 *
 * GitHub can't refuse a write made against a stale body, so the issue's edit
 * history is read before and after. When another edit landed at the same
 * moment, the answer says so.
 */
export const editIssue = async (
  token: string,
  number: number,
  change: (body: string) => string | undefined,
  allowed: (labels: string[]) => boolean,
  gh: typeof defaultGh = defaultGh,
): Promise<Edited> => {
  const path = `/repos/${REPO}/issues/${String(number)}`;
  // The history first: an edit landing between it and the body read then
  // shows up as a race, not as ours.
  const before = await editIds(token, number, gh);
  const read = await gh(token, path);
  if (!read.ok) {
    return refused(read);
  }
  const current = labeledSchema.parse(await read.json());
  if (!allowed(current.labels.map(({ name }) => name))) {
    return { error: "This issue isn't part of the log", status: 403 };
  }
  const sent = change(current.body ?? "");
  if (sent === undefined) {
    return {
      error: "The list changed on GitHub; reload the page and try again",
      status: 409,
    };
  }
  if (sent.length > BODY_LIMIT) {
    return {
      error: `#${String(number)} is full: GitHub takes no more text in it`,
      status: 413,
    };
  }
  const write = await gh(token, path, {
    body: JSON.stringify({ body: sent }),
    method: "PATCH",
  });
  if (!write.ok) {
    return refused(write);
  }
  const saved = labeledSchema.parse(await write.json());
  const after = await editIds(token, number, gh);
  if (after.filter((id) => !before.includes(id)).length < 2) {
    return { issue: saved };
  }
  const now = await gh(token, path);
  if (!now.ok) {
    return refused(now);
  }
  const landed = labeledSchema.parse(await now.json());
  return landed.body === sent
    ? {
        issue: landed,
        warning: `Saved, but another edit landed at the same moment. Check on GitHub that #${String(number)} lost nothing.`,
      }
    : {
        error:
          "Another edit landed at the same moment; reload the page and check that yours was saved",
        status: 409,
      };
};

const labeledSchema = issueSchema.extend({
  labels: z.array(z.object({ name: z.string() })),
});

const refused = ({ status }: Response) => ({
  error: `GitHub said ${String(status)}; try again`,
  status: 502,
});

const editsSchema = z.object({ nodes: z.array(z.object({ id: z.string() })) });
const historySchema = z.object({
  data: z.object({
    repository: z.object({
      issue: z.object({ a: editsSchema, b: editsSchema }),
    }),
  }),
});

/**
 * The ids of the body's saved versions: its first and last 20, since GitHub
 * doesn't document their order.
 */
const editIds = async (token: string, n: number, gh: typeof defaultGh) => {
  const [owner, name] = REPO.split("/");
  const answer = await gh(token, "/graphql", {
    body: JSON.stringify({ query: EDITS, variables: { n, name, owner } }),
    method: "POST",
  });
  const { a, b } = historySchema.parse(await answer.json()).data.repository
    .issue;
  return [...new Set([...a.nodes, ...b.nodes].map(({ id }) => id))];
};
