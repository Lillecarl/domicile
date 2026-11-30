import { describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { VERIFY, verifyFor } from "./rules";

describe("VERIFY", () => {
  it("says what to check for every rule the README lists, and no other", async () => {
    const readme = await readFile(
      join(import.meta.dir, "..", "README.md"),
      "utf8",
    );
    const listed = [...readme.matchAll(/^\| `([a-z-]+)` \|/gmu)].map(
      (match) => match[1] ?? "",
    );
    expect(Object.keys(VERIFY).toSorted()).toEqual(listed.toSorted());
  });

  it("falls back for a rule it doesn't know", () => {
    expect(verifyFor("no-such-rule")).toContain("Read the change");
  });
});
