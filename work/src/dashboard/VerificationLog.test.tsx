import { expect, test } from "bun:test";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CodeChange } from "./code-change";
import type { Tested } from "./log";
import { addEntry, noteEntry, removeEntry } from "./log";
import type { LogEdit } from "./save-edit";
import { VerificationLog } from "./VerificationLog";

const issue = (number: number, body: string) => ({
  body,
  html_url: `https://github.com/cprussin/domicile/issues/${String(number)}`,
  number,
  state: "open",
  title: `Verify stable ${String(number)}`,
  updated_at: "2026-12-27T10:00:00Z",
});
const STABLE = issue(
  1,
  "<!-- verify: stable sha=82e61d5 -->\n- [ ] **Zoom.** Try it.\n- [ ] **Paste.** Try it.",
);
const NEXT = issue(
  2,
  "<!-- verify: next after=82e61d5 -->\n- [ ] **Print.** Try it.",
);

const ENTRY: Tested = {
  at: "2026-12-27T19:52:00Z",
  hardware: "",
  how: "hand",
  note: "",
  result: "passed",
  version: "",
  who: "cprussin",
};

const edited = (body: string, edit: LogEdit) => {
  switch (edit.edit) {
    case "add":
      return addEntry(body, edit.text, { ...ENTRY, ...edit });
    case "skip":
      return addEntry(body, edit.text, {
        at: ENTRY.at,
        note: "",
        result: "skipped",
        who: ENTRY.who,
      });
    case "note":
      return noteEntry(body, edit.text, edit.line, edit.note);
    case "remove":
      return removeEntry(body, edit.text, edit.line);
  }
};

/** The log drawn over `issues`, saving as the server does, and what it was sent. */
const draw = (
  issues = [STABLE, NEXT],
  login: string | null = "cprussin",
  changes: CodeChange[] = [],
) => {
  const sent: LogEdit[] = [];
  const save = (edit: LogEdit) => {
    sent.push(edit);
    const now = issues.find(({ number }) => number === edit.issue);
    const body = edited(now?.body ?? "", edit);
    const saved = {
      ...issue(edit.issue, body ?? ""),
      updated_at: `2026-12-27T11:00:0${String(sent.length)}Z`,
    };
    return Promise.resolve({ issue: saved });
  };
  render(
    <VerificationLog
      changes={() => Promise.resolve(changes)}
      hardware={() =>
        Promise.resolve([
          { name: "lyra", spec: "Framework 13" },
          { name: "desk", spec: "A tower" },
        ])
      }
      issues={issues}
      me={{ available: true, login }}
      save={save}
    />,
  );
  return sent;
};

const check = (name: string) => within(screen.getByRole("listitem", { name }));

test("one press logs a pass, on the default hardware and the newest stable", async () => {
  const sent = draw();
  await screen.findByText(/on lyra/);
  await userEvent.click(
    check("Zoom").getByRole("button", { name: "Log pass" }),
  );
  expect(sent).toEqual([
    {
      edit: "add",
      hardware: "lyra",
      issue: 1,
      note: "",
      result: "passed",
      text: "**Zoom.** Try it.",
      version: "stable 82e61d5",
    },
  ]);
  const row = await check("Zoom").findByRole("row", { name: /lyra/ });
  expect(row.textContent).toContain("Passed");
  expect(row.textContent).toContain("By hand");
});

test("a failure asks what went wrong first", async () => {
  const sent = draw();
  await screen.findByText(/on lyra/);
  await userEvent.click(
    check("Paste").getByRole("button", { name: "Log failure" }),
  );
  expect(sent).toEqual([]);
  await userEvent.type(
    check("Paste").getByRole("textbox", { name: "What went wrong?" }),
    "Nothing pasted",
  );
  await userEvent.click(
    check("Paste").getByRole("button", { name: "Save failure" }),
  );
  expect(sent).toMatchObject([{ note: "Nothing pasted", result: "failed" }]);
  expect(await check("Paste").findByText("Nothing pasted")).toBeDefined();
});

test("a check that's in no stable yet needs the version typed", async () => {
  const sent = draw();
  await screen.findByText(/on lyra/);
  expect(check("Print").queryByRole("button", { name: "Log pass" })).toBeNull();
  await userEvent.click(screen.getByRole("combobox", { name: "Version" }));
  await userEvent.click(
    await screen.findByRole("option", { name: "Another version" }),
  );
  await userEvent.type(
    screen.getByRole("textbox", { name: "Commit or release" }),
    "commit 829da5b",
  );
  await userEvent.click(
    check("Print").getByRole("button", { name: "Log pass" }),
  );
  expect(sent).toMatchObject([{ issue: 2, version: "commit 829da5b" }]);
});

test("one press skips an untested check, even one that's in no stable yet", async () => {
  const sent = draw();
  await screen.findByText(/on lyra/);
  await userEvent.click(check("Print").getByRole("button", { name: "Skip" }));
  expect(sent).toEqual([
    { edit: "skip", issue: 2, text: "**Print.** Try it." },
  ]);
  const row = await check("Print").findByRole("row", { name: /cprussin/ });
  expect(row.textContent).toContain("No hardware or account for it");
  expect(check("Print").queryByRole("button", { name: "Skip" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Skipped 1" }));
  expect(screen.queryByRole("listitem", { name: "Zoom" })).toBeNull();
  await userEvent.click(check("Print").getByRole("button", { name: "Remove" }));
  expect(
    await screen.findByRole("button", { name: "Skipped 0" }),
  ).toBeDefined();
});

test("only an untested check can be skipped", async () => {
  draw();
  await screen.findByText(/on lyra/);
  await userEvent.click(
    check("Zoom").getByRole("button", { name: "Log pass" }),
  );
  await check("Zoom").findByRole("row", { name: /lyra/ });
  expect(check("Zoom").queryByRole("button", { name: "Skip" })).toBeNull();
});

test("filters by where each check stands", async () => {
  draw([
    issue(
      1,
      `<!-- verify: stable sha=1 -->\n${addEntry("- [ ] **Zoom.** x", "**Zoom.** x", { ...ENTRY, hardware: "Cloud desktop", how: "agent", version: "commit 1" }) ?? ""}\n- [ ] **Paste.** x`,
    ),
  ]);
  await screen.findByText(/on lyra/);
  expect(check("Zoom").getByText("Passed by an agent")).toBeDefined();
  await userEvent.click(screen.getByRole("button", { name: "Not tested 1" }));
  expect(screen.queryByRole("listitem", { name: "Zoom" })).toBeNull();
  expect(screen.getByRole("listitem", { name: "Paste" })).toBeDefined();
});

test("asks to retest a check whose code changed, until it's logged again", async () => {
  const passed =
    addEntry("- [ ] **Zoom.** x", "**Zoom.** x", {
      ...ENTRY,
      hardware: "lyra",
      version: "stable 1",
    }) ?? "";
  draw(
    [issue(1, `<!-- verify: stable sha=1 -->\n${passed}\n- [ ] **Paste.** x`)],
    "cprussin",
    [{ at: ENTRY.at, change: "Zoom faster", check: "Zoom", n: 1, sha: "abc" }],
  );
  const filter = await screen.findByRole("button", { name: "Needs retest 1" });
  await userEvent.click(filter);
  expect(screen.queryByRole("listitem", { name: "Paste" })).toBeNull();
  expect(
    check("Zoom").getByRole("link", { name: "Zoom faster" }),
  ).toHaveProperty("href", "https://github.com/cprussin/domicile/commit/abc");
  await userEvent.click(
    await check("Zoom").findByRole("button", { name: "Log failure" }),
  );
  await userEvent.click(
    check("Zoom").getByRole("button", { name: "Save failure" }),
  );
  expect(
    await screen.findByRole("button", { name: "Needs retest 0" }),
  ).toBeDefined();
});

test("finished stables count, and picking a filter shows their checks", async () => {
  const finished = (n: number, name: string) => ({
    ...issue(
      n,
      `<!-- verify: stable sha=${String(n)} -->\n${addEntry(`- [ ] **${name}.** x`, `**${name}.** x`, { ...ENTRY, hardware: "desk", version: "stable 1" }) ?? ""}`,
    ),
    state: "closed",
  });
  const empty = issue(3, "<!-- verify: next after=2 -->");
  draw([empty, finished(2, "Zoom"), finished(1, "Paste")]);
  await screen.findByText(/on lyra/);
  expect(screen.getByRole("button", { name: "All 2" })).toBeDefined();
  // With nothing left to test, the newest finished stable shows its log.
  expect(check("Zoom").getByRole("row", { name: /desk/ })).toBeDefined();
  expect(screen.queryByRole("listitem", { name: "Paste" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Passed 2" }));
  expect(check("Paste").getByRole("row", { name: /desk/ })).toBeDefined();
});

test("only the maintainer logs results", async () => {
  draw([STABLE], null);
  await screen.findByRole("button", { name: "Needs retest 0" });
  expect(screen.queryByRole("button", { name: "Log pass" })).toBeNull();
  expect(screen.getByRole("link", { name: "Sign in" })).toBeDefined();
});
