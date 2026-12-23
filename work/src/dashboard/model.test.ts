import { expect, test } from "bun:test";
import type { Pool, Ticket } from "./model";
import { board, layout, nextPick, queueKey, statusOf, upstream } from "./model";

const t = (n: number, more: Partial<Ticket> = {}): Ticket => ({
  after: false,
  batches: [],
  blocked: false,
  blockedBy: [],
  contents: [],
  created: `2026-12-${String(n % 28).padStart(2, "0")}`,
  hold: false,
  n,
  needs: [],
  p: 2,
  parent: null,
  pr: false,
  saga: false,
  status: "ready",
  subDone: 0,
  subItems: [],
  subs: [],
  subTotal: 0,
  title: `Ticket ${String(n)}`,
  tracking: false,
  url: `https://github.com/cprussin/domicile/issues/${String(n)}`,
  ...more,
});

const sub = (n: number, open = true) => ({
  n,
  open,
  title: `Ticket ${String(n)}`,
});

test("a ready ticket with an open blocker reads as blocked", () => {
  expect(statusOf(t(1, { blocked: true }))).toBe("blocked");
  expect(statusOf(t(1, { status: "in progress" }))).toBe("in progress");
});

test("the next pick is the first pullable in pull order, else the first idle one", () => {
  const pool: Pool = {
    items: [t(1, { after: true }), t(2, { blocked: true }), t(3)],
    order: [1, 2, 3],
    synced: "",
  };
  expect(nextPick(pool)).toEqual({ idle: false, n: 3 });
  expect(
    nextPick({ ...pool, items: [t(1, { after: true })], order: [1] }),
  ).toEqual({ idle: true, n: 1 });
});

test("a release holds its sagas and steps; the queue leaves saga tickets out", () => {
  const items = [
    t(10, {
      subItems: [sub(20), sub(30)],
      subs: [20, 30],
      title: "Release 1.4.0",
      tracking: true,
    }),
    t(20, {
      parent: 10,
      saga: true,
      subItems: [sub(21), sub(22, false)],
      subs: [21, 22],
      tracking: true,
    }),
    t(21, { parent: 20 }),
    t(30, { parent: 10, status: "in progress" }),
    t(40, { status: "in progress" }),
    t(50),
    t(60, { after: true }),
    t(70, { hold: true }),
    t(80, { saga: true, subItems: [sub(81)], subs: [81], tracking: true }),
    t(81, { after: true, parent: 80 }),
    t(90, { status: "waiting on maintainer" }),
  ];
  const b = board({ items, order: [21, 50], synced: "" });
  expect(b.releases).toHaveLength(1);
  const [release] = b.releases;
  expect(
    release?.sagas.map((s) => s.tickets.map((x) => [x.n, statusOf(x)])),
  ).toEqual([
    [
      [21, "ready"],
      [22, "done"],
    ],
  ]);
  expect(release?.steps.map((x) => x.n)).toEqual([30]);
  expect([release?.done, release?.total]).toEqual([1, 3]);
  expect(b.flight.map((x) => x.n)).toEqual([40, 90]);
  expect(b.queue.before.map((x) => x.n)).toEqual([50]);
  expect(b.queue.after.map((x) => x.n)).toEqual([60]);
  expect(b.queue.hold.map((x) => x.n)).toEqual([70]);
  expect(b.laterSagas.map((s) => s.tickets.map((x) => x.n))).toEqual([[81]]);
  expect(b.waiting.map((x) => x.n)).toEqual([90]);
});

test("chains follow blocked-by depth and lone tickets flow into runs, best first", () => {
  const tickets = [
    t(1, { p: 3 }),
    t(2, { p: 1 }),
    t(3, { blocked: true, blockedBy: [{ n: 2, open: true, title: "" }] }),
    t(4, { p: 2 }),
  ];
  const { edges, groups } = layout(tickets, queueKey(false));
  expect(edges).toEqual([[2, 3]]);
  expect(
    groups.map((g) =>
      g.kind === "run"
        ? g.tickets.map((x) => x.n)
        : g.columns.map((c) => c.map((x) => x.n)),
    ),
  ).toEqual([
    [[2], [3]],
    [4, 1],
  ]);
  expect([...upstream(3, edges)]).toEqual([2]);
});
