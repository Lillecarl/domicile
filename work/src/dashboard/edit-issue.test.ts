import { expect, test } from "bun:test";

import { editIssue } from "./edit-issue";

type Hub = { body: string; edits: string[]; status: number };

/** GitHub holding one issue; `onWrite` runs just before each write lands. */
const github = (start: string, onWrite?: (hub: Hub) => void) => {
  const hub: Hub = { body: start, edits: ["1"], status: 200 };
  const call = (_token: string, path: string, init: RequestInit = {}) => {
    if (path === "/graphql") {
      const nodes = hub.edits.map((id) => ({ id }));
      return Promise.resolve(
        Response.json({
          data: { repository: { issue: { a: { nodes }, b: { nodes } } } },
        }),
      );
    } else if (init.method === "PATCH") {
      onWrite?.(hub);
      if (hub.status === 200) {
        const sent = JSON.parse(String(init.body)) as { body: string };
        hub.body = sent.body;
        hub.edits.push(String(hub.edits.length + 1));
      }
    }
    return Promise.resolve(
      Response.json(
        {
          body: hub.body,
          html_url: "",
          labels: [{ name: "verify stable" }],
          number: 7,
          state: "open",
          title: "",
          updated_at: "2026-12-27T00:00:00Z",
        },
        { status: hub.status },
      ),
    );
  };
  return { call, hub };
};

const append = (body: string) => `${body}!`;

test("writes the change and answers with the issue as saved", async () => {
  const { call, hub } = github("a");
  const saved = await editIssue("t", 7, append, () => true, call);
  expect(saved).toEqual({
    issue: expect.objectContaining({ body: "a!", number: 7 }),
  });
  expect(hub.body).toBe("a!");
});

test("writes nothing when there's no change to make, or it isn't allowed", async () => {
  const { call, hub } = github("a");
  expect(
    await editIssue(
      "t",
      7,
      () => undefined,
      () => true,
      call,
    ),
  ).toMatchObject({ status: 409 });
  expect(await editIssue("t", 7, append, () => false, call)).toMatchObject({
    status: 403,
  });
  expect(hub.body).toBe("a");
});

test("refuses a body over GitHub's limit", async () => {
  const full = "x".repeat(65_536);
  const { call, hub } = github(full);
  expect(await editIssue("t", 7, append, () => true, call)).toMatchObject({
    status: 413,
  });
  expect(hub.body).toBe(full);
});

test("says so when GitHub refuses the write", async () => {
  const { call } = github("a", (hub) => {
    hub.status = 500;
  });
  expect(await editIssue("t", 7, append, () => true, call)).toMatchObject({
    status: 502,
  });
});

test("warns when another edit landed at the same moment", async () => {
  const { call } = github("a", (hub) => {
    hub.edits.push("theirs");
  });
  expect(await editIssue("t", 7, append, () => true, call)).toMatchObject({
    issue: { body: "a!" },
    warning: expect.stringContaining("#7"),
  });
});
