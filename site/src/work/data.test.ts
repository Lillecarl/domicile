import { expect, test } from "bun:test";

import { decodePool } from "./data";

test("reads the pool the sync writes into the data issue", () => {
  const pool = { items: [], order: [3], synced: "2026-12-21T00:00:00Z" };
  expect(
    decodePool(`Data.\n\n\`\`\`json\n${JSON.stringify(pool)}\n\`\`\`\n`),
  ).toEqual(pool);
});

test("refuses a body with no pool", () => {
  expect(() => decodePool("nothing")).toThrow("no pool");
});
