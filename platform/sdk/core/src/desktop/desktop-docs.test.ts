import { expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// An editor shows a member's own comment, not the one on the `System` call it
// takes its type from.
it("documents each call where a shell author reads it", () => {
  const undocumented = readdirSync(import.meta.dir)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .flatMap((name) =>
      [
        ...readFileSync(path.join(import.meta.dir, name), "utf8").matchAll(
          /(?<before>.*)\n {2}(?<member>\w+): System\["/g,
        ),
      ]
        .filter(({ groups }) => !groups?.before?.endsWith("*/"))
        .map(({ groups }) => `${name}: ${groups?.member}`),
    );

  expect(undocumented).toEqual([]);
});
