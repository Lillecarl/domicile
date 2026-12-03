import { describe, expect, it } from "bun:test";

import type { Policy } from "./policy";
import { useFindings } from "./use-findings";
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

  it("counts no file for an entry in the old format, a sentence or no files", () => {
    const fetched: PlacedUse = {
      at: 0,
      key: "network",
      line: 1,
      path: "pkg/a.ts",
      text: "",
    };
    expect(
      rules([fetched, env("pkg/a.ts", "HOME")], {
        pkg: { env: { HOME: { why: "w" } }, network: "Fetches." },
      }),
    ).toEqual(["new-network pkg network ", "new-env pkg env HOME"]);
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
