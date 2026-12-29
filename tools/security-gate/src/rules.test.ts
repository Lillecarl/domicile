import { describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { FIX, fixFor } from "./rules";
import { RULES } from "./signing-items";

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

describe("RULES", () => {
  it("names what every held rule the README lists allows, and no other", async () => {
    expect([...Object.keys(RULES), "sensitive-path"].toSorted()).toEqual(
      (await listedUnder("Held for a signature")).toSorted(),
    );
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
