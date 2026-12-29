import { expect, it } from "bun:test";

import { labeled } from "./package-names";

it("calls a package by its name before the change, and a new one by its root too", () => {
  expect([
    ...labeled(
      new Map([
        ["a", "@x/a"],
        ["b", "@x/b"],
      ]),
      new Map([
        ["a", "@x/renamed"],
        ["b", "@x/b"],
        ["evil", "@x/b"],
        ["new", "@x/new"],
        ["same", "same"],
      ]),
    ),
  ]).toEqual([
    ["a", "@x/a"],
    ["b", "@x/b (b)"],
    ["evil", "@x/b (evil)"],
    ["new", "@x/new (new)"],
    ["same", "same"],
  ]);
});
