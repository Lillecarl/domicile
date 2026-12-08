import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { TOKENS_DOC, TOKENS_DOC_COMMAND, tokensDoc } from "../tests/tokens-doc";

describe(TOKENS_DOC, () => {
  it("lists every token Panda generated", () => {
    const committed = readFileSync(
      join(import.meta.dir, "..", TOKENS_DOC),
      "utf8",
    );

    expect(
      committed === tokensDoc()
        ? "up to date"
        : `${TOKENS_DOC} is stale: run \`${TOKENS_DOC_COMMAND}\` and commit it`,
    ).toBe("up to date");
  });

  // A negative step shares its positive step's custom property, so a value
  // that reads the property could be named after either.
  it("names a token and a reference to it by the positive step", () => {
    const doc = tokensDoc();

    expect(doc).toContain("| `spacing.tabGap` | `{spacing.1}` |");
    expect(doc).not.toContain("{spacing.-");
    expect(doc).not.toContain("`spacing.-tabGap`");
  });
});
