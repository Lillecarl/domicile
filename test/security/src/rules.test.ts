import { describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { FIX, fixFor, VERIFY, verifyFor } from "./rules";

// The rules README.md's table under `heading` lists.
const listedUnder = async (heading: string): Promise<string[]> => {
  const readme = await readFile(
    join(import.meta.dir, "..", "README.md"),
    "utf8",
  );
  const section = readme.split(`### ${heading}\n`)[1]?.split("\n#")[0] ?? "";
  return [...section.matchAll(/^\| `([a-z-]+)` \|/gmu)].map(
    (match) => match[1] ?? "",
  );
};

describe("VERIFY", () => {
  it("says what to check for every held rule the README lists, and no other", async () => {
    expect(Object.keys(VERIFY).toSorted()).toEqual(
      (await listedUnder("Held for a signature")).toSorted(),
    );
  });

  it("falls back for a rule it doesn't know", () => {
    expect(verifyFor("no-such-rule")).toContain("Read the change");
  });
});

describe("FIX", () => {
  it("says how to fix every refused rule the README lists, and no other", async () => {
    expect(Object.keys(FIX).toSorted()).toEqual(
      (await listedUnder("Refused")).toSorted(),
    );
  });

  it("falls back for a rule it doesn't know", () => {
    expect(fixFor("no-such-rule")).toContain("policy allows");
  });
});
