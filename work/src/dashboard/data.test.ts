import { expect, test } from "bun:test";

import { decodePool, loadPool } from "./data";

test("reads the pool the sync writes into the data issue", () => {
  const pool = { items: [], order: [3], synced: "2026-12-21T00:00:00Z" };
  expect(
    decodePool(`Data.\n\n\`\`\`json\n${JSON.stringify(pool)}\n\`\`\`\n`),
  ).toEqual(pool);
});

test("refuses a body with no pool", () => {
  expect(() => decodePool("nothing")).toThrow("no pool");
});

test("joins the second data issue's pieces and fills in what the sync left out", async () => {
  const body = (data: unknown) => ({
    body: `\`\`\`json\n${JSON.stringify(data)}\n\`\`\``,
  });
  const group = {
    blockedBy: [],
    n: 1,
    subItems: [{ n: 2, open: true }],
    title: "Group",
  };
  const piece = {
    blockedBy: [{ n: 1, open: true }],
    n: 2,
    status: "in progress",
    subItems: [],
    title: "Piece",
  };
  const fake = (async (url: string) =>
    Response.json(
      url.endsWith("/9")
        ? body({ items: [piece] })
        : body({ items: [group], more: 9, order: [] }),
    )) as unknown as typeof fetch;
  const pool = await loadPool(fake);
  expect(pool.items.map((t) => t.n)).toEqual([1, 2]);
  expect(pool.items[0]?.subItems[0]).toEqual({
    n: 2,
    open: true,
    status: "in progress",
    title: "Piece",
  });
  expect(pool.items[1]?.blockedBy[0]?.title).toBe("Group");
  expect(pool.items[0]?.subTotal).toBe(0);
});
