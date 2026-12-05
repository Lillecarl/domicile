import { describe, expect, it } from "bun:test";

import { endpointsIn, policyMap } from "./policy";

describe("policyMap", () => {
  it("puts each package's lists, network and endpoints together, keeping each why", () => {
    const policy = policyMap(
      [
        { line: 'await fetch("https://a.org/x");', path: "pkg/a.ts" },
        { line: 'const A = "https://b.org";', path: "other/a.ts" },
      ],
      [
        { at: 0, key: "network", line: 1, path: "pkg/a.ts", text: "" },
        {
          at: 0,
          entry: "HOME",
          key: "env",
          line: 2,
          path: "pkg/a.ts",
          text: "",
        },
      ],
      ["pkg", "other", "gone"],
      {
        gone: {
          programs: { git: { files: { "a.ts": 1 }, why: "It ran git." } },
        },
        pkg: {
          endpoints: { "https://a.org/x": { kind: "fetched", why: "w" } },
          env: { HOME: { files: { "b.ts": 1 }, why: "Finds the config." } },
          layer: "app",
          network: { files: { "a.ts": 1 }, why: "It reads a.org." },
        },
      },
    );
    expect(policy).toEqual({
      other: { endpoints: { "https://b.org": { kind: "", why: "" } } },
      pkg: {
        endpoints: { "https://a.org/x": { kind: "fetched", why: "w" } },
        env: { HOME: { files: { "a.ts": 1 }, why: "Finds the config." } },
        layer: "app",
        network: { files: { "a.ts": 1 }, why: "It reads a.org." },
      },
    });
    expect(Object.keys(endpointsIn(policy))).toEqual(["other", "pkg"]);
  });

  it("gives a new entry an empty why, and lists every entry by file", () => {
    expect(
      policyMap(
        [],
        [
          {
            at: 0,
            entry: "git",
            key: "programs",
            line: 1,
            path: "pkg/a.ts",
            text: "",
          },
          {
            at: 9,
            entry: "{}",
            key: "programs",
            line: 2,
            path: "pkg/a.ts",
            text: "",
          },
          {
            at: 0,
            entry: "{}",
            key: "programs",
            line: 1,
            path: "pkg/b.ts",
            text: "",
          },
          {
            at: 4,
            entry: "{}",
            key: "programs",
            line: 3,
            path: "pkg/a.ts",
            text: "",
          },
        ],
        ["pkg"],
      ),
    ).toEqual({
      pkg: {
        programs: {
          "{}": { files: { "a.ts": 2, "b.ts": 1 }, why: "" },
          git: { files: { "a.ts": 1 }, why: "" },
        },
      },
    });
  });
});
