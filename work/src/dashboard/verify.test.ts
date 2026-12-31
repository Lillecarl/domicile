import { expect, test } from "bun:test";

import {
  newerOf,
  parseVerify,
  pinnedStables,
  splitCheck,
  statusOf,
} from "./verify";

test("reads a stable's checks and what to deploy", () => {
  const list = parseVerify({
    body: "<!-- verify: stable sha=207b984 dotfiles=365 -->\nDeploy dotfiles#365.\n\n- [x] **One.** Try it.\n- [ ] **Two.** Try that.\n\nTick a box.",
    html_url: "https://github.com/cprussin/domicile/issues/1",
    number: 1,
    state: "closed",
    title: "Verify stable 207b984 (dotfiles#365)",
    updated_at: "2026-12-27T00:00:00Z",
  });
  expect(list).toMatchObject({
    dotfiles: "365",
    intro: "Deploy dotfiles#365.",
    kind: "stable",
    open: false,
    sha: "207b984",
  });
  expect(list?.checks).toEqual([
    { done: true, log: [], text: "**One.** Try it." },
    { done: false, log: [], text: "**Two.** Try that." },
  ]);
});

test("skips an issue with no verify marker", () => {
  expect(
    parseVerify({
      body: "- [ ] x",
      html_url: "",
      number: 2,
      state: "open",
      title: "",
      updated_at: "",
    }),
  ).toBeUndefined();
});

test("splits a check's bold headline from the rest", () => {
  expect(splitCheck("**Mark up a screenshot.** Take one.")).toEqual({
    headline: "Mark up a screenshot",
    rest: "Take one.",
  });
});

const issue = (n: number, body: string, updated_at = "") => ({
  body,
  html_url: "",
  number: n,
  state: "open",
  title: "",
  updated_at,
});

const checksOf = (body: string) =>
  parseVerify(issue(1, `<!-- verify: next after=207b984 -->\n${body}`))
    ?.checks ?? [];

const LINE = "· 2026-12-27 19:52 UTC · cprussin, by hand · stable 1 · lyra";

test("reads each check's log, newest first", () => {
  const [one, two] = checksOf(
    `- [x] One\n  - **Passed** ${LINE}\n  - **Failed** ${LINE} · Slow\n- [ ] Two`,
  );
  expect(one?.log.map(({ entry }) => entry?.result)).toEqual([
    "passed",
    "failed",
  ]);
  expect(one?.log[1]?.line).toBe(`  - **Failed** ${LINE} · Slow`);
  expect(two?.log).toEqual([]);
});

test("a check's status is its newest result", () => {
  const status = (body: string) => checksOf(body).map(statusOf);
  expect(status("- [ ] One")).toEqual(["untested"]);
  expect(status("- [x] One")).toEqual(["tested"]);
  expect(status(`- [x] One\n  - **Passed** ${LINE}`)).toEqual(["passed"]);
  expect(
    status(`- [x] One\n  - **Passed** ${LINE.replace("hand", "agent")}`),
  ).toEqual(["agent"]);
  expect(
    status(`- [ ] One\n  - **Failed** ${LINE}\n  - **Passed** ${LINE}`),
  ).toEqual(["failed"]);
  expect(
    status("- [x] One\n  - **Skipped** · 2026-12-27 19:52 UTC · cprussin"),
  ).toEqual(["skipped"]);
  // A box changed on GitHub after the last result.
  expect(status(`- [ ] One\n  - **Passed** ${LINE}`)).toEqual(["untested"]);
  expect(status(`- [x] One\n  - **Failed** ${LINE}`)).toEqual(["tested"]);
});

test("the newest stable is the version tested by default", () => {
  const lists = [
    issue(3, "<!-- verify: next after=bbb -->"),
    issue(1, "<!-- verify: stable sha=aaa -->"),
    issue(2, "<!-- verify: stable sha=bbb -->"),
  ].flatMap((i) => parseVerify(i) ?? []);
  expect(pinnedStables(lists)).toEqual(["bbb", "aaa"]);
});

test("a stable's second issue, opened later, isn't a newer stable", () => {
  const lists = [
    issue(1, "<!-- verify: stable sha=aaa -->"),
    issue(2, "<!-- verify: stable sha=bbb -->"),
    issue(3, "<!-- verify: stable sha=aaa part=2 -->"),
  ].flatMap((i) => parseVerify(i) ?? []);
  expect(pinnedStables(lists)).toEqual(["bbb", "aaa"]);
});

test("shows what was saved here until GitHub's answer catches up", () => {
  const old = issue(1, "old", "2026-12-27T10:00:00Z");
  const saved = issue(1, "saved", "2026-12-27T10:01:00Z");
  const later = issue(1, "later", "2026-12-27T10:02:00Z");
  expect(newerOf(old, saved)).toBe(saved);
  expect(newerOf(later, saved)).toBe(later);
  expect(newerOf(old, undefined)).toBe(old);
});
