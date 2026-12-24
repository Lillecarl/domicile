import { expect, test } from "bun:test";

import { notYetIn, parseVerify, splitCheck, tickKey } from "./verify";

test("reads a stable's checks and what to deploy", () => {
  const list = parseVerify({
    body: "<!-- verify: stable sha=207b984 dotfiles=365 -->\nDeploy dotfiles#365.\n\n- [x] **One.** Try it.\n- [ ] **Two.** Try that.\n\nTick a box.",
    html_url: "https://github.com/cprussin/domicile/issues/1",
    number: 1,
    state: "closed",
    title: "Verify stable 207b984 (dotfiles#365)",
  });
  expect(list).toMatchObject({
    dotfiles: "365",
    intro: "Deploy dotfiles#365.",
    kind: "stable",
    open: false,
    sha: "207b984",
  });
  expect(list?.checks).toEqual([
    { done: true, text: "**One.** Try it." },
    { done: false, text: "**Two.** Try that." },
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
    }),
  ).toBeUndefined();
});

test("splits a check's bold headline from the rest", () => {
  expect(splitCheck("**Mark up a screenshot.** Take one.")).toEqual({
    headline: "Mark up a screenshot",
    rest: "Take one.",
  });
});

test("drops a tick saved here once GitHub has it, so a later change shows", () => {
  const listed = (done: boolean) => {
    const list = parseVerify({
      body: `<!-- verify: next after=207b984 -->\n- [${done ? "x" : " "}] One`,
      html_url: "",
      number: 1,
      state: "open",
      title: "",
    });
    return list === undefined ? [] : [list];
  };
  const saved = { [tickKey(1, "One")]: true };
  expect(notYetIn(saved, listed(false))).toBe(saved);
  expect(notYetIn(saved, listed(true))).toEqual({});
});
