import { describe, expect, it } from "bun:test";

import type { Policy } from "./policy";
import { useFindings as findingsOf, useFindings } from "./use-findings";
import type { PlacedUse } from "./uses";

const roots = ["pkg"];

const env = (path: string, entry: string, line = 1): PlacedUse => ({
  at: 0,
  entry,
  key: "env",
  line,
  path,
  text: "",
});

const rules = (uses: readonly PlacedUse[], policy: Policy) =>
  useFindings(uses, roots, policy).map(
    ({ rule, subject }) => `${rule} ${subject}`,
  );

describe("useFindings", () => {
  it("refuses host power handed on anywhere but the hand-off files, whatever the policy lists", () => {
    const electron = "platform/app-runtimes/electron";
    const exposes = (path: string): PlacedUse => ({
      at: 0,
      entry: "p = process",
      key: "exposesHost",
      line: 3,
      path,
      text: "",
    });
    const listing = (root: string, file: string): Policy => ({
      [root]: {
        exposesHost: { "p = process": { files: { [file]: 1 }, why: "w" } },
      },
    });
    const found = (path: string, root: string, policy: Policy) =>
      findingsOf([exposes(path)], [root], policy).map(
        ({ rule, why }) => `${rule}: ${why}`,
      );
    for (const [root, file] of [
      [electron, "src/host-hand-offs.ts"],
      ["platform/core/sandbox", "src/host-globals.ts"],
    ] as const) {
      expect(found(`${root}/${file}`, root, listing(root, file))).toEqual([]);
      expect(found(`${root}/${file}`, root, {})).toEqual([
        `new-host-exposure: ${root}/${file}:3 uses the host object given to code it runs \`p = process\`, which ${root}'s policy does not list for this file.`,
      ]);
    }
    for (const [root, file] of [
      [electron, "src/main.ts"],
      [electron, "src/utility-process-child.ts"],
      ["platform/core/sandbox", "src/run-graph.ts"],
      [electron, "src/other.ts"],
      [electron, "host-hand-offs.ts"],
      ["pkg", "src/host-hand-offs.ts"],
      [`${electron}-copy`, "src/host-hand-offs.ts"],
    ] as const) {
      expect(found(`${root}/${file}`, root, listing(root, file))).toEqual([
        `new-host-exposure: ${root}/${file}:3 uses the host object given to code it runs \`p = process\`, which no policy may allow outside the Electron host's host-hand-offs.ts and the sandbox's host-globals.ts.`,
      ]);
    }
  });

  it("refuses a use its package's policy doesn't list", () => {
    expect(rules([env("pkg/a.ts", "HOME")], {})).toEqual([
      "new-env pkg env HOME",
    ]);
    expect(
      rules([env("pkg/a.ts", "HOME")], {
        pkg: { env: { HOME: { files: { "a.ts": 1 }, why: "w" } } },
      }),
    ).toEqual([]);
  });

  it("holds a named entry to the files and counts listed", () => {
    const policy: Policy = {
      pkg: { programs: { curl: { files: { "a.ts": 1 }, why: "w" } } },
    };
    const curl = (path: string, line = 1): PlacedUse => ({
      at: 0,
      entry: "curl",
      key: "programs",
      line,
      path,
      text: "",
    });
    expect(rules([curl("pkg/a.ts")], policy)).toEqual([]);
    expect(rules([curl("pkg/b.ts")], policy)).toEqual([
      "new-program pkg programs curl",
    ]);
    expect(rules([curl("pkg/a.ts"), curl("pkg/a.ts", 2)], policy)).toEqual([
      "new-program pkg programs curl",
    ]);
  });

  it("finds a use once per file and entry", () => {
    expect(
      rules([env("pkg/a.ts", "HOME"), env("pkg/a.ts", "HOME", 4)], {}),
    ).toEqual(["new-env pkg env HOME"]);
  });

  it("holds a name built at run time to the files and counts listed", () => {
    const policy: Policy = {
      pkg: { env: { "{}": { files: { "a.ts": 1 }, why: "w" } } },
    };
    expect(rules([env("pkg/a.ts", "{}")], policy)).toEqual([]);
    expect(rules([env("pkg/b.ts", "{}")], policy)).toEqual([
      "new-env pkg env {}",
    ]);
    expect(
      rules([env("pkg/a.ts", "{}"), env("pkg/a.ts", "{}", 2)], policy),
    ).toEqual(["new-env pkg env {}"]);
  });

  it("holds the network to the files and counts listed", () => {
    const fetch = (path: string, line = 1): PlacedUse => ({
      at: 0,
      key: "network",
      line,
      path,
      text: "",
    });
    const policy: Policy = {
      pkg: { network: { files: { "a.ts": 1 }, why: "w" } },
    };
    expect(rules([fetch("pkg/a.ts")], {})).toEqual([
      "new-network pkg network ",
    ]);
    expect(rules([fetch("pkg/a.ts")], policy)).toEqual([]);
    expect(rules([fetch("pkg/b.ts")], policy)).toEqual([
      "new-network pkg network ",
    ]);
    expect(rules([fetch("pkg/a.ts"), fetch("pkg/a.ts", 2)], policy)).toEqual([
      "new-network pkg network ",
    ]);
  });

  it("holds every eval to its file", () => {
    const run: PlacedUse = {
      at: 0,
      entry: "eval(x)",
      key: "eval",
      line: 1,
      path: "pkg/a.ts",
      text: "",
    };
    expect(
      rules([run], {
        pkg: { eval: { "eval(x)": { files: { "b.ts": 1 }, why: "w" } } },
      }),
    ).toEqual(["new-eval pkg eval eval(x)"]);
  });
});
