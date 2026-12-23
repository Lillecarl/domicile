/**
 * The work pool as the sync writes it (`pool.json`), and what the work page
 * draws from it: releases, their sagas, other work in flight, and the queue.
 */

export type Blocker = { n: number; open: boolean; title: string };
export type Content = {
  n: number;
  title: string;
  pr: boolean;
  state: "open" | "closed" | "merged";
  url: string;
};
export type SubItem = {
  n: number;
  title: string;
  open: boolean;
  /** The piece's pool status, when it is a pool item. */
  status?: string;
};

export type Ticket = {
  n: number;
  title: string;
  url: string;
  pr: boolean;
  status: string;
  p: number;
  batches: string[];
  needs: string[];
  after: boolean;
  hold: boolean;
  tracking: boolean;
  saga: boolean;
  created: string;
  blockedBy: Blocker[];
  subs: number[];
  subItems: SubItem[];
  subDone: number;
  subTotal: number;
  parent: number | null;
  blocked: boolean;
  contents: Content[];
  /** What a ticket waiting on the maintainer needs from them, from its body's "Needs from the maintainer:" line. */
  ask?: string;
  /** Open PRs that close it (the sync reads their "Closes #N"). */
  prs?: number[];
  /** Drawn for a closed sub-issue, which the pool doesn't list. */
  done?: boolean;
};

export type SignAsk = {
  n: number;
  title: string;
  url: string;
  why: string;
  since: string;
  ready: boolean;
  cmd: string;
};

export type Pool = {
  /** One command that signs every ready PR in `sign`, in merge order. */
  signCmd?: string | null;
  /** The data issue holding the rest of the items (pieces of split tickets). */
  more?: number;
  synced: string;
  order: number[];
  items: Ticket[];
  sign?: SignAsk[];
  /** Every PR to sign, in merge order (`sign` holds one combined entry for the old page). */
  signs?: SignAsk[];
};

export const STATUSES = [
  "ready",
  "in progress",
  "waiting on maintainer",
  "waiting on others",
  "blocked",
  "done",
] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_LABEL: Record<Status, string> = {
  blocked: "Blocked",
  done: "Done",
  "in progress": "In progress",
  ready: "Ready",
  "waiting on maintainer": "Waiting on the maintainer",
  "waiting on others": "Waiting on others",
};

const IN_FLIGHT = new Set([
  "in progress",
  "waiting on maintainer",
  "waiting on others",
]);

/** A ticket's status as drawn: a ready ticket with an open blocker is blocked. */
/** A ticket split into pieces (sub-issues), each done or not; sagas are drawn as panels instead. */
export const isGroup = (t: Ticket) =>
  t.tracking && !t.saga && t.subItems.length > 0;

export const statusOf = (t: Ticket): Status => {
  if (t.done) {
    return "done";
  }
  if (isGroup(t)) {
    // A group is as far along as its pieces.
    const done = t.subItems.filter((s) => !s.open).length;
    return t.subItems.some((s) => s.open && s.status === "in progress") ||
      done > 0
      ? "in progress"
      : "ready";
  }
  if (t.blocked && t.status === "ready") {
    return "blocked";
  }
  return (STATUSES as readonly string[]).includes(t.status)
    ? (t.status as Status)
    : "ready";
};

export const inFlight = (t: Ticket) => IN_FLIGHT.has(t.status);

/** Whether a thread may pull the ticket now; `idle` lets after-release ones in. */
export const pullable = (t: Ticket, idle: boolean) =>
  !t.tracking &&
  !t.hold &&
  !t.blocked &&
  t.status === "ready" &&
  (idle || !t.after);

/** The ticket a thread picks up next, and whether only idle time allows it. */
export const nextPick = (
  pool: Pool,
): { n: number; idle: boolean } | undefined => {
  const byN = new Map(pool.items.map((t) => [t.n, t]));
  const ordered = pool.order.flatMap((n) => byN.get(n) ?? []);
  const now = ordered.find((t) => pullable(t, false));
  if (now) {
    return { idle: false, n: now.n };
  }
  const idle = ordered.find((t) => pullable(t, true));
  return idle ? { idle: true, n: idle.n } : undefined;
};

/** A tracking issue's sub-issues as tickets, closed ones drawn as done. */
export const childrenOf = (t: Ticket, byN: Map<number, Ticket>): Ticket[] =>
  t.subItems.flatMap((s) => {
    const item = byN.get(s.n);
    if (item) {
      return [item];
    }
    return s.open ? [] : [doneTicket(s)];
  });

const doneTicket = (s: SubItem): Ticket => ({
  after: false,
  batches: [],
  blocked: false,
  blockedBy: [],
  contents: [],
  created: "",
  done: true,
  hold: false,
  n: s.n,
  needs: [],
  p: 9,
  parent: null,
  pr: false,
  saga: false,
  status: "",
  subDone: 0,
  subItems: [],
  subs: [],
  subTotal: 0,
  title: s.title,
  tracking: false,
  url: `https://github.com/cprussin/domicile/issues/${String(s.n)}`,
});

export type Release = {
  release: Ticket;
  sagas: { saga: Ticket; tickets: Ticket[] }[];
  steps: Ticket[];
  done: number;
  total: number;
};

export type Board = {
  releases: Release[];
  /** In flight, outside every release's sagas and steps. */
  flight: Ticket[];
  /** Not started and outside every saga, by when they may start. */
  queue: { before: Ticket[]; after: Ticket[]; hold: Ticket[] };
  /** Sagas no current release holds, with their tickets. */
  laterSagas: { saga: Ticket; tickets: Ticket[] }[];
  waiting: Ticket[];
  next: { n: number; idle: boolean } | undefined;
};

/** Sorts the pool into what the work page draws. */
export const board = (pool: Pool): Board => {
  const byN = new Map(pool.items.map((t) => [t.n, t]));
  const real = pool.items.filter((t) => !t.tracking);
  const inRelease = new Set<number>();
  const releases = pool.items
    .filter(
      (t) =>
        t.tracking && !t.saga && !t.after && !t.hold && t.subItems.length > 0,
    )
    .map((release): Release => {
      const kids = childrenOf(release, byN);
      const sagas = kids
        .filter((k) => k.saga)
        .map((saga) => ({ saga, tickets: childrenOf(saga, byN) }));
      const steps = kids.filter((k) => !k.saga);
      for (const t of [release, ...sagas.map((s) => s.saga)]) {
        inRelease.add(t.n);
        for (const n of t.subs) {
          inRelease.add(n);
        }
      }
      const subs = [
        ...sagas.flatMap((s) => s.saga.subItems),
        ...release.subItems.filter((s) => byN.get(s.n)?.saga !== true),
      ];
      return {
        done: subs.filter((s) => !s.open).length,
        release,
        sagas,
        steps,
        total: subs.length,
      };
    });
  const inSaga = (t: Ticket) => {
    const parent = t.parent === null ? undefined : byN.get(t.parent);
    return parent !== undefined && (parent.saga || inRelease.has(parent.n));
  };
  const rest = real.filter((t) => !inFlight(t) && !inSaga(t));
  return {
    flight: real.filter((t) => inFlight(t) && !inRelease.has(t.n)),
    laterSagas: pool.items
      .filter((t) => t.saga && !inRelease.has(t.n))
      .map((saga) => ({ saga, tickets: childrenOf(saga, byN) })),
    next: nextPick(pool),
    queue: {
      after: rest.filter((t) => t.after && !t.hold),
      before: rest.filter((t) => !t.after && !t.hold),
      hold: rest.filter((t) => t.hold),
    },
    releases,
    waiting: real.filter((t) => t.status === "waiting on maintainer"),
  };
};

const RANK: Record<Status, number> = {
  blocked: 4,
  done: 5,
  "in progress": 1,
  ready: 3,
  "waiting on maintainer": 0,
  "waiting on others": 2,
};

export type SortKey = (t: Ticket) => readonly (number | string)[];

/** In-flight first, then ready, blocked and done; then priority, then oldest. */
export const flightKey: SortKey = (t) => [RANK[statusOf(t)], t.p, t.created];

/** Pullable first, then priority, then oldest: the queue's pull order. */
export const queueKey =
  (idle: boolean): SortKey =>
  (t) => [pullable(t, idle) ? 0 : 1, t.p, t.created];

const compare = (key: SortKey) => (a: Ticket, b: Ticket) => {
  const ka = key(a);
  const kb = key(b);
  for (const [i, va] of ka.entries()) {
    const vb = kb[i];
    if (vb !== undefined && va !== vb) {
      return va < vb ? -1 : 1;
    }
  }
  return 0;
};

export type Layout = {
  /** Dependency arrows, blocker first, between drawn tickets. */
  edges: [number, number][];
  /** A chain is columns by "blocked by" depth; a run is lone tickets. */
  groups: (
    | { kind: "chain"; columns: Ticket[][] }
    | { kind: "run"; tickets: Ticket[] }
  )[];
};

/**
 * Lays tickets out as a dependency graph. Connected tickets form a chain whose
 * columns follow "blocked by" depth; lone tickets flow into runs. Groups are
 * ordered by their best ticket, so the top-left is the first by `key`.
 */
export const layout = (tickets: readonly Ticket[], key: SortKey): Layout => {
  const drawn = new Set(tickets.map((t) => t.n));
  const ups = (t: Ticket) =>
    t.blockedBy.filter((b) => drawn.has(b.n)).map((b) => b.n);
  const edges = tickets.flatMap((t) =>
    ups(t).map((u): [number, number] => [u, t.n]),
  );
  const root = new Map(tickets.map((t) => [t.n, t.n]));
  const find = (n: number): number => {
    const r = root.get(n) ?? n;
    if (r === n) {
      return n;
    }
    const top = find(r);
    root.set(n, top);
    return top;
  };
  for (const [a, b] of edges) {
    root.set(find(a), find(b));
  }
  const byRoot = new Map<number, Ticket[]>();
  for (const t of tickets) {
    const r = find(t.n);
    byRoot.set(r, [...(byRoot.get(r) ?? []), t]);
  }
  const byN = new Map(tickets.map((t) => [t.n, t]));
  const depth = new Map<number, number>();
  const depthOf = (t: Ticket, seen: Set<number>): number => {
    const known = depth.get(t.n);
    if (known !== undefined) {
      return known;
    }
    if (seen.has(t.n)) {
      return 0;
    }
    seen.add(t.n);
    const above = ups(t).flatMap((u) => {
      const up = byN.get(u);
      return up ? [depthOf(up, seen)] : [];
    });
    const d = above.length > 0 ? Math.max(...above) + 1 : 0;
    depth.set(t.n, d);
    return d;
  };
  const cmp = compare(key);
  const sets = [...byRoot.values()]
    .map((g) => g.toSorted(cmp))
    .toSorted((a, b) => cmp(a[0] as Ticket, b[0] as Ticket));
  const groups: Layout["groups"] = [];
  for (const g of sets) {
    if (g.length === 1) {
      const last = groups.at(-1);
      if (last?.kind === "run") {
        last.tickets.push(g[0] as Ticket);
      } else {
        groups.push({ kind: "run", tickets: [g[0] as Ticket] });
      }
      continue;
    }
    const columns: Ticket[][] = [];
    for (const t of g) {
      const d = depthOf(t, new Set());
      columns[d] = [...(columns[d] ?? []), t];
    }
    groups.push({ columns: columns.map((c) => c ?? []), kind: "chain" });
  }
  return { edges, groups };
};

/** Every ticket a given ticket waits on, directly or not, among `edges`. */
export const upstream = (n: number, edges: readonly [number, number][]) => {
  const found = new Set<number>();
  const walk = (m: number) => {
    for (const [a, b] of edges) {
      if (b === m && !found.has(a)) {
        found.add(a);
        walk(a);
      }
    }
  };
  walk(n);
  return found;
};
