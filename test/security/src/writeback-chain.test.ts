import { describe, expect, it } from "bun:test";

import { coveringCommits } from "./writeback-chain";

// a <- b <- c <- d, each with one parent.
const parents: Record<string, string[]> = {
  a: [],
  b: ["a"],
  c: ["b"],
  d: ["c"],
  m: ["b", "x"],
};
const read = (findings: Record<string, number> = {}) => ({
  findingsBetween: async (_from: string, to: string) => findings[to] ?? 0,
  parentsOf: async (commit: string) => parents[commit] ?? [],
});

describe("coveringCommits", () => {
  it("is the head alone when it is no write-back", async () => {
    expect(await coveringCommits("d", new Set(), read())).toEqual(["d"]);
  });

  it("walks back through stamped write-backs that need no approval", async () => {
    expect(await coveringCommits("d", new Set(["d", "c"]), read())).toEqual([
      "d",
      "c",
      "b",
    ]);
  });

  it("stops at a write-back that has a finding of its own", async () => {
    expect(
      await coveringCommits("d", new Set(["d", "c"]), read({ c: 1 })),
    ).toEqual(["d", "c"]);
    expect(await coveringCommits("d", new Set(["d"]), read({ d: 2 }))).toEqual([
      "d",
    ]);
  });

  it("stops at an unstamped commit, even under a stamped one", async () => {
    expect(await coveringCommits("d", new Set(["d", "b"]), read())).toEqual([
      "d",
      "c",
    ]);
  });

  it("takes no merge as a write-back", async () => {
    expect(await coveringCommits("m", new Set(["m"]), read())).toEqual(["m"]);
  });
});
