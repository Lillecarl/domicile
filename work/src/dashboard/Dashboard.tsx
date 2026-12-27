"use client";

import { Input } from "@domicile-desktop/sdk-component-library/Input";
import { Select } from "@domicile-desktop/sdk-component-library/Select";
import { Switch } from "@domicile-desktop/sdk-component-library/Switch";
import { CopyCommand } from "@domicile-desktop/site-kit/CopyCommand";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { css, cx } from "../../styled-system/css";
import { ThemeSwitch } from "../theme/ThemeSwitch";
import { loadPool, loadVerify } from "./data";
import { Graph, ShowDone } from "./Graph";
import { Inline } from "./Inline";
import type { Board, Pool, SagaGroup, Ticket } from "./model";
import {
  board,
  flightKey,
  pullable,
  queueKey,
  STATUS_LABEL,
  statusOf,
} from "./model";
import { poll } from "./poll";
import type { Check, Ticks, VerifyList } from "./verify";
import { notYetIn, parseVerify, splitCheck, tickKey } from "./verify";

/**
 * The least time between an open page's reads of GitHub. Signed-out reads get
 * 60 an hour for the whole network, and each refresh takes three or more.
 */
const REFRESH_MS = 5 * 60 * 1000;

const ago = (iso: string, now: number) => {
  const m = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (m < 1) {
    return "just now";
  }
  if (m < 60) {
    return `${String(m)} min ago`;
  }
  return m < 1440
    ? `${String(Math.round(m / 60))} h ago`
    : `${String(Math.round(m / 1440))} d ago`;
};

/** Reads `load` now, then every few minutes while the tab shows. */
const useLive = <T,>(load: () => Promise<T>) => {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  useEffect(() => {
    let live = true;
    const stop = poll(() => {
      load()
        .then((data) => {
          if (live) {
            setState({ data });
          }
        })
        .catch((error: unknown) => {
          if (live) {
            setState((s) => ({
              ...s,
              error: error instanceof Error ? error.message : String(error),
            }));
          }
        });
    }, REFRESH_MS);
    return () => {
      live = false;
      stop();
    };
  }, [load]);
  return state;
};

/** The tabs, each linkable as `#<value>`; the first is the default. */
export const TABS = ["work", "everything", "verify"] as const;

/** The tab named by the address's hash, kept in step with it. */
const useHashTab = () => {
  const [tab, setTab] = useState<string>(TABS[0]);
  useEffect(() => {
    const read = () => setTab(tabOf(location.hash));
    read();
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  const choose = (next: string) => {
    setTab(next);
    history.replaceState(
      null,
      "",
      next === TABS[0] ? location.pathname : `#${next}`,
    );
  };
  return [tab, choose] as const;
};

/** The tab a hash names, or the first for anything else. */
export const tabOf = (hash: string): string =>
  TABS.find((t) => `#${t}` === hash) ?? TABS[0];

/** The work pool and the stable checklist, read live from GitHub. */
export const Dashboard = () => {
  const pool = useLive(loadPool);
  const verify = useLive(loadVerify);
  const me = useMe();
  const lists = useMemo(
    () => (verify.data ?? []).flatMap((i) => parseVerify(i) ?? []),
    [verify.data],
  );
  const [tab, setTab] = useHashTab();
  const [showDone, setShowDone] = useShowDone();
  return (
    <ShowDone.Provider value={showDone}>
      <Header me={me} onTab={setTab} pool={pool.data} tab={tab} />
      <div className={bodyStyles} id="tab-panel" role="tabpanel">
        {tab === "everything" ? (
          <Loaded state={pool}>{(p) => <Everything pool={p} />}</Loaded>
        ) : tab === "verify" ? (
          <Loaded state={{ ...verify, data: verify.data && lists }}>
            {(l) => <Verify lists={l} me={me} />}
          </Loaded>
        ) : (
          <Loaded state={pool}>
            {(p) => (
              <Work onShowDone={setShowDone} pool={p} showDone={showDone} />
            )}
          </Loaded>
        )}
      </div>
    </ShowDone.Provider>
  );
};

const SHOW_DONE_KEY = "work.show-done";

/** Whether finished tickets are drawn: off by default, remembered in this browser. */
const useShowDone = () => {
  const [show, setShow] = useState(false);
  useEffect(() => {
    setShow(localStorage.getItem(SHOW_DONE_KEY) === "1");
  }, []);
  const choose = (next: boolean) => {
    setShow(next);
    localStorage.setItem(SHOW_DONE_KEY, next ? "1" : "0");
  };
  return [show, choose] as const;
};

const TAB_LABEL: Record<(typeof TABS)[number], string> = {
  everything: "Everything",
  verify: "Verify stable",
  work: "Work",
};

/** The sticky bar: home, tabs, when the pool last synced, theme, sign-in. */
const Header = ({
  me,
  onTab,
  pool,
  tab,
}: {
  me: Me;
  onTab: (tab: string) => void;
  pool: Pool | undefined;
  tab: string;
}) => {
  const release = useMemo(
    () => (pool ? board(pool).releases[0] : undefined),
    [pool],
  );
  return (
    <header className={headerStyles}>
      <h1 className={brandStyles}>
        <a className={brandLinkStyles} href="https://domicile-desktop.com">
          Domicile
        </a>{" "}
        <span className={brandSubStyles}>/ work in progress</span>
      </h1>
      <div aria-label="Views" className={tabsStyles} role="tablist">
        {TABS.map((t) => (
          <button
            aria-controls="tab-panel"
            aria-selected={tab === t}
            className={tabButtonStyles}
            key={t}
            onClick={() => onTab(t)}
            role="tab"
            type="button"
          >
            {TAB_LABEL[t]}
          </button>
        ))}
      </div>
      <div className={headerEndStyles}>
        {pool ? (
          <span className={syncedStyles}>
            <span aria-hidden className={syncDotStyles} />
            Synced {ago(pool.synced, Date.now())}
          </span>
        ) : undefined}
        {release ? (
          <a className={headerLinkStyles} href={release.release.url}>
            {release.release.title.replace(/^Release /, "")} · {release.done} of{" "}
            {release.total} done
          </a>
        ) : undefined}
        <ThemeSwitch />
        {me.login === null ? (
          me.available ? (
            <a className={signInStyles} href="/api/auth/login">
              Sign in
            </a>
          ) : undefined
        ) : (
          <button
            className={signInStyles}
            onClick={() => {
              void fetch("/api/auth/logout", { method: "POST" }).then(() => {
                location.reload();
              });
            }}
            title={`Signed in as ${me.login}`}
            type="button"
          >
            Sign out
          </button>
        )}
      </div>
    </header>
  );
};

const Loaded = <T,>(props: LoadedProps<T>) => (
  <div className={tabStyles}>
    <LoadedBody {...props} />
  </div>
);

type LoadedProps<T> = {
  state: { data?: T | undefined; error?: string | undefined };
  children: (data: T) => ReactNode;
};

const LoadedBody = <T,>({ state, children }: LoadedProps<T>) => {
  if (state.data !== undefined) {
    return (
      <>
        {state.error ? (
          <p className={mutedStyles}>Couldn't refresh: {state.error}.</p>
        ) : undefined}
        {children(state.data)}
      </>
    );
  }
  return (
    <p className={mutedStyles}>
      {state.error
        ? `Couldn't load from GitHub: ${state.error}.`
        : "Loading from GitHub…"}
    </p>
  );
};

const Work = ({
  onShowDone,
  pool,
  showDone,
}: {
  onShowDone: (show: boolean) => void;
  pool: Pool;
  showDone: boolean;
}) => {
  const b = useMemo(() => board(pool), [pool]);
  const byN = useMemo(() => new Map(pool.items.map((t) => [t.n, t])), [pool]);
  const sagaOf = (t: Ticket) => {
    const parent = t.parent === null ? undefined : byN.get(t.parent);
    if (!parent) {
      return undefined;
    }
    return parent.saga
      ? (parent.title.split(/[:,]/)[0] ?? parent.title)
      : parent.title.replace(/^Release /, "") + " step";
  };
  const sign = (pool.signs ?? pool.sign ?? []).filter((s) => s.ready);
  const notYet = (pool.signs ?? pool.sign ?? []).filter((s) => !s.ready);
  const now = Date.now();
  return (
    <div className={stackStyles}>
      {b.waiting.length + sign.length > 0 ? (
        <section aria-labelledby="waiting" className={waitingStyles}>
          <div className={waitingHeadStyles}>
            <h2 className={waitingTitleStyles} id="waiting">
              Waiting on you
            </h2>
            <span className={countStyles}>
              {b.waiting.length + sign.length}
            </span>
          </div>
          <ul className={waitListStyles}>
            {sign.length > 0 ? (
              <li className={waitItemStyles}>
                <span
                  aria-hidden
                  className={cx(waitIconStyles, signIconStyles)}
                >
                  ✎
                </span>
                <div className={waitBodyStyles}>
                  <span className={waitTitleStyles}>
                    Sign{" "}
                    {sign.length === 1
                      ? "this pull request"
                      : `these ${String(sign.length)} pull requests`}
                  </span>
                  <CopyCommand
                    command={
                      pool.signCmd ??
                      `nix run --refresh github:cprussin/domicile#approve -- ${sign.map((s) => String(s.n)).join(" ")}`
                    }
                  />
                  <ul className={signListStyles}>
                    {sign.map((s) => (
                      <li key={s.n}>
                        <a className={linkStyles} href={s.url}>
                          #{s.n}
                        </a>{" "}
                        {s.title}{" "}
                        <span className={waitMetaStyles}>
                          {s.why}, {ago(s.since, now)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
                <span />
              </li>
            ) : undefined}
            {b.waiting.map((t) => (
              <li className={waitItemStyles} key={t.n}>
                <span aria-hidden className={cx(waitIconStyles, askIconStyles)}>
                  ?
                </span>
                <div className={waitBodyStyles}>
                  <span className={waitTitleStyles}>
                    {t.title} <span className={waitMetaStyles}>#{t.n}</span>
                  </span>
                  <span className={askStyles}>
                    {t.ask ? (
                      <Inline text={t.ask} />
                    ) : (
                      "What it needs isn't written down; ask in its thread."
                    )}
                  </span>
                </div>
                <span className={waitLinksStyles}>
                  <a className={linkStyles} href={t.url}>
                    Issue
                  </a>
                  {(t.prs ?? []).map((n) => (
                    <a
                      className={linkStyles}
                      href={`https://github.com/cprussin/domicile/pull/${String(n)}`}
                      key={n}
                    >
                      PR #{n}
                    </a>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className={mutedStyles}>Nothing is waiting on you.</p>
      )}
      <div className={toolbarStyles}>
        <p className={mutedStyles}>
          Tickets are GitHub issues labeled <code>pool</code>; see{" "}
          <a
            className={linkStyles}
            href="https://github.com/cprussin/domicile/issues/3408"
          >
            how the pool works
          </a>
          .
        </p>
        <Switch
          checked={showDone}
          label="Show completed tickets"
          onCheckedChange={onShowDone}
        />
      </div>
      {notYet.length > 0 ? (
        <p className={mutedStyles}>
          The security gate also holds{" "}
          {notYet.map((s) => `#${String(s.n)}`).join(", ")}, not ready to sign
          yet.
        </p>
      ) : undefined}
      {b.releases.map((r) => (
        <section className={stackStyles} key={r.release.n}>
          <div>
            <h2 className={h2Styles}>
              <a href={r.release.url}>
                {r.release.title.replace(/^Release /, "In ")}
              </a>
            </h2>
            <p className={mutedStyles}>
              {r.done} of {r.total} tickets done. The major projects that must
              finish before it ships, then the release steps. Arrows run from a
              ticket to what waits on it; hover one to light what it waits on.
            </p>
          </div>
          {r.sagas.map(({ saga, tickets }) => (
            <Saga key={saga.n} saga={saga}>
              <Graph
                inSaga
                next={b.next}
                sortKey={flightKey}
                tickets={tickets}
              />
            </Saga>
          ))}
          {r.steps.length > 0 ? (
            <Panel title="Release steps">
              <Graph
                inSaga
                next={b.next}
                sortKey={flightKey}
                tickets={r.steps}
              />
            </Panel>
          ) : undefined}
        </section>
      ))}
      <SagaSection
        blurb="Major projects that ship in 1.4.0 if they're finished in time, and wait for the next release if not."
        groups={b.ifReady}
        next={b.next}
        title="In 1.4.0 if ready"
      />
      <SagaSection
        blurb="Major projects that start or land after 1.4.0 ships."
        groups={b.afterRelease}
        next={b.next}
        title="After 1.4.0"
      />
      {b.flight.length > 0 ? (
        <section className={stackStyles}>
          <h2 className={h2Styles}>Other work in flight</h2>
          <Panel>
            <Graph
              next={b.next}
              sagaOf={sagaOf}
              sortKey={flightKey}
              tickets={b.flight}
            />
          </Panel>
        </section>
      ) : undefined}
      <section className={stackStyles}>
        <div>
          <h2 className={h2Styles}>Up next</h2>
          <p className={mutedStyles}>
            Not started and outside the sagas above, in pull order (top-left
            first).
          </p>
        </div>
        <Panel title="Before release" total={b.queue.before.length}>
          <Graph
            empty="Nothing waiting."
            next={b.next}
            sagaOf={sagaOf}
            sortKey={queueKey(false)}
            tickets={b.queue.before}
          />
        </Panel>
        <Fold
          count={b.queue.after.length}
          title="After release: promote when idle"
        >
          <Graph
            next={b.next}
            sagaOf={sagaOf}
            sortKey={queueKey(true)}
            tickets={b.queue.after}
          />
        </Fold>
        <Fold count={b.queue.hold.length} title="On hold">
          <Graph
            next={b.next}
            sagaOf={sagaOf}
            sortKey={queueKey(true)}
            tickets={b.queue.hold}
          />
        </Fold>
      </section>
    </div>
  );
};

const Panel = ({
  title,
  url,
  done,
  total,
  children,
}: {
  title?: string;
  url?: string;
  done?: number;
  total?: number;
  children: ReactNode;
}) => (
  <div className={panelStyles}>
    {title === undefined ? undefined : (
      <div className={panelHeadStyles}>
        <h3 className={h3Styles}>{url ? <a href={url}>{title}</a> : title}</h3>
        {done !== undefined && total ? (
          <>
            <span aria-hidden className={barStyles}>
              <span
                className={barFillStyles}
                style={{ inlineSize: `${String((100 * done) / total)}%` }}
              />
            </span>
            <span className={mutedStyles}>
              {done} of {total} done
            </span>
          </>
        ) : undefined}
        {done === undefined && total !== undefined ? (
          <span className={mutedStyles}>{total} tickets</span>
        ) : undefined}
      </div>
    )}
    <div className={panelBodyStyles}>{children}</div>
  </div>
);

/** Sagas folded shut, remembered in this browser. */
const CLOSED_KEY = "work.closed-sagas";

/** A saga's panel, which folds shut; its title links to its issue. */
/** A group of sagas outside the releases, each folding like a release's. */
const SagaSection = ({
  title,
  blurb,
  groups,
  next,
}: {
  title: string;
  blurb: string;
  groups: SagaGroup[];
  next: Board["next"];
}) =>
  groups.length > 0 ? (
    <section className={stackStyles}>
      <div>
        <h2 className={h2Styles}>{title}</h2>
        <p className={mutedStyles}>{blurb}</p>
      </div>
      {groups.map(({ saga, tickets }) => (
        <Saga key={saga.n} saga={saga}>
          <Graph inSaga next={next} sortKey={flightKey} tickets={tickets} />
        </Saga>
      ))}
    </section>
  ) : undefined;

const Saga = ({ saga, children }: { saga: Ticket; children: ReactNode }) => {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    const closed = JSON.parse(
      localStorage.getItem(CLOSED_KEY) ?? "[]",
    ) as number[];
    setOpen(!closed.includes(saga.n));
  }, [saga.n]);
  const total = saga.subTotal;
  return (
    <details
      className={panelStyles}
      onToggle={(e) => {
        const now = e.currentTarget.open;
        setOpen(now);
        const closed = new Set(
          JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]") as number[],
        );
        if (now) {
          closed.delete(saga.n);
        } else {
          closed.add(saga.n);
        }
        localStorage.setItem(CLOSED_KEY, JSON.stringify([...closed]));
      }}
      open={open}
    >
      <summary className={cx(panelHeadStyles, sagaHeadStyles)}>
        <h3 className={h3Styles}>
          <a href={saga.url}>{saga.title}</a>
        </h3>
        {total ? (
          <>
            <span aria-hidden className={barStyles}>
              <span
                className={barFillStyles}
                style={{
                  inlineSize: `${String((100 * saga.subDone) / total)}%`,
                }}
              />
            </span>
            <span className={mutedStyles}>
              {saga.subDone} of {total} done
            </span>
          </>
        ) : undefined}
      </summary>
      {open ? <div className={panelBodyStyles}>{children}</div> : undefined}
    </details>
  );
};

const Fold = ({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: ReactNode;
}) => {
  const [open, setOpen] = useState(false);
  return count === 0 ? undefined : (
    <details
      className={panelStyles}
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
      }}
    >
      <summary className={foldHeadStyles}>
        {title} <span className={mutedStyles}>{count} tickets</span>
      </summary>
      {/* Drawn once open, so its arrows measure laid-out cards. */}
      {open ? <div className={panelBodyStyles}>{children}</div> : undefined}
    </details>
  );
};

const FILTERS = [
  "any",
  "pull",
  ...([
    "ready",
    "in progress",
    "waiting on maintainer",
    "waiting on others",
    "blocked",
  ] as const),
] as const;
type Filter = (typeof FILTERS)[number];

const filterLabel = (f: Filter) => {
  if (f === "any") {
    return "Any status";
  }
  return f === "pull" ? "Pullable now" : STATUS_LABEL[f];
};

const kindLabel = (t: Ticket) => {
  if (t.tracking) {
    return t.saga ? "saga" : "release";
  }
  return STATUS_LABEL[statusOf(t)];
};

const Everything = ({ pool }: { pool: Pool }) => {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("any");
  const rank = new Map(pool.order.map((n, i) => [n, i + 1]));
  const q = query.trim().toLowerCase().replace(/^#/, "");
  const rows = pool.items
    .filter(
      (t) =>
        q === "" ||
        t.title.toLowerCase().includes(q) ||
        String(t.n).includes(q),
    )
    .filter(
      (t) =>
        filter === "any" ||
        (filter === "pull" ? pullable(t, false) : statusOf(t) === filter),
    )
    .toSorted(
      (a, b) =>
        (rank.get(a.n) ?? 999) - (rank.get(b.n) ?? 999) ||
        a.p - b.p ||
        a.n - b.n,
    );
  return (
    <div className={stackStyles}>
      <div className={filtersStyles}>
        <Input
          aria-label="Search"
          onChange={(e) => {
            setQuery(e.target.value);
          }}
          placeholder="Search titles or #number"
          value={query}
        />
        <Select<Filter>
          aria-label="Status"
          onValueChange={(v) => {
            setFilter(v ?? "any");
          }}
          options={FILTERS.map((f) => ({
            label: filterLabel(f),
            value: f,
          }))}
          value={filter}
        />
      </div>
      <ul className={rowsStyles}>
        {rows.map((t) => (
          <li className={rowStyles} key={t.n}>
            <span className={rankStyles}>{rank.get(t.n) ?? ""}</span>
            <span>
              <a className={rowTitleStyles} href={t.url}>
                {t.title}
              </a>
              <span className={mutedStyles}>
                {" "}
                #{t.n}
                {t.p < 9 ? ` · p${String(t.p)}` : ""}
                {t.after ? " · after release" : ""}
                {t.batches.length > 0 ? ` · ${t.batches.join(", ")}` : ""}
                {t.blockedBy.some((x) => x.open)
                  ? ` · after ${t.blockedBy
                      .filter((x) => x.open)
                      .map((x) => `#${String(x.n)}`)
                      .join(", ")}`
                  : ""}
              </span>
            </span>
            <span className={mutedStyles}>{kindLabel(t)}</span>
          </li>
        ))}
        {rows.length === 0 ? (
          <li className={rowStyles}>Nothing matches.</li>
        ) : undefined}
      </ul>
    </div>
  );
};

/** `login` is set only when the maintainer is signed in, who alone may tick. */
type Me = { available: boolean; login: string | null };

/** The signed-in user, from the work host's sign-in API (absent elsewhere). */
const useMe = () => {
  const [me, setMe] = useState<Me>({ available: false, login: null });
  useEffect(() => {
    fetch("/api/auth/me")
      .then(async (r) => (r.ok ? ((await r.json()) as Me) : undefined))
      .then((m) => {
        if (m) {
          setMe(m);
        }
      })
      .catch(() => undefined);
  }, []);
  return me;
};

/** Ticks a check through the sign-in API: an `error` when it didn't save, a `warning` when it did but needs a look. */
const tick = async (
  issue: number,
  text: string,
  done: boolean,
): Promise<{ error?: string; warning?: string }> => {
  const r = await fetch("/api/verify/tick", {
    body: JSON.stringify({ done, issue, text }),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  }).catch(() => undefined);
  const j = ((await r?.json().catch(() => ({}))) ?? {}) as {
    error?: string;
    warning?: string;
  };
  return r?.ok
    ? j
    : { error: j.error ?? `Couldn't save (${String(r?.status ?? "offline")})` };
};

const Verify = ({ lists, me }: { lists: VerifyList[]; me: Me }) => {
  // Ticks saved here but not yet in GitHub's (cached) answer.
  const [saved, setSaved] = useState<Ticks>({});
  const waiting = notYetIn(saved, lists);
  if (waiting !== saved) {
    setSaved(waiting);
  }
  const [error, setError] = useState<string>();
  // One tick at a time: each rewrites the whole issue body.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const canTick = me.login !== null;
  const shown = lists
    // Open lists in the order they ship (oldest stable first, the next stable
    // last), then finished ones, newest first.
    .toSorted(
      (a, b) =>
        Number(b.open) - Number(a.open) ||
        Number(a.kind === "next") - Number(b.kind === "next") ||
        (a.open ? a.n - b.n : b.n - a.n),
    )
    .map((l) => ({
      ...l,
      checks: l.checks.map((c) => ({
        ...c,
        done: waiting[tickKey(l.n, c.text)] ?? c.done,
      })),
    }));
  if (shown.length === 0) {
    return <p className={mutedStyles}>No checklist yet.</p>;
  }
  const onTick = (n: number) => (c: Check) => {
    const key = tickKey(n, c.text);
    setSaved((s) => ({ ...s, [key]: !c.done }));
    setError(undefined);
    queue.current = queue.current
      .then(() => tick(n, c.text, !c.done))
      .then(({ error: e, warning }) => {
        if (e) {
          setSaved((s) => ({ ...s, [key]: c.done }));
        }
        setError(e ?? warning);
      });
  };
  return (
    <div className={stackStyles}>
      <p className={mutedStyles}>
        Checks to try by hand on each stable. A tick means tested, not that it
        worked.{" "}
        {canTick
          ? "Tick them here."
          : me.available
            ? "Sign in to tick them here, or tick them in each list's GitHub issue."
            : "Tick them in each list's GitHub issue."}
      </p>
      {error ? (
        <p className={errorStyles} role="alert">
          {error}
        </p>
      ) : undefined}
      {shown.map((l) => {
        const done = l.checks.filter((c) => c.done).length;
        const title =
          l.kind === "next"
            ? `Next stable (after ${l.after ?? "?"})`
            : l.title.replace(/^Verify stable /, "Stable ");
        return l.open ? (
          <Panel
            done={done}
            key={l.n}
            title={title}
            total={l.checks.length}
            url={l.url}
          >
            <p className={mutedStyles}>
              <Inline text={l.intro} />
            </p>
            {canTick ? undefined : (
              <a className={linkStyles} href={l.url}>
                Tick these on GitHub (#{l.n})
              </a>
            )}
            <CheckList
              checks={l.checks}
              onTick={canTick ? onTick(l.n) : undefined}
            />
          </Panel>
        ) : (
          <Fold
            count={l.checks.length}
            key={l.n}
            title={`${title}: all tested`}
          >
            <CheckList checks={l.checks} />
          </Fold>
        );
      })}
    </div>
  );
};

const CheckList = ({
  checks,
  onTick,
}: {
  checks: VerifyList["checks"];
  /** Set when the signed-in maintainer may tick here. */
  onTick?: ((c: Check) => void) | undefined;
}) => (
  <ul className={checksStyles}>
    {checks.map((c) => {
      const { headline, rest } = splitCheck(c.text);
      return (
        <li className={checkStyles} key={c.text}>
          {onTick ? (
            <button
              aria-label={c.done ? "Tested: untick" : "Not tested yet: tick"}
              aria-pressed={c.done}
              className={cx(
                boxStyles,
                boxButtonStyles,
                c.done ? boxDoneStyles : boxEmptyStyles,
              )}
              onClick={() => {
                onTick(c);
              }}
              type="button"
            >
              {c.done ? "✓" : ""}
            </button>
          ) : (
            <span
              aria-label={c.done ? "Tested" : "Not tested yet"}
              className={cx(boxStyles, c.done ? boxDoneStyles : undefined)}
              role="img"
            >
              {c.done ? "✓" : ""}
            </span>
          )}
          <span className={c.done ? checkDoneStyles : undefined}>
            <strong>
              <Inline text={headline} />
            </strong>{" "}
            <span className={mutedStyles}>
              <Inline text={rest} />
            </span>
          </span>
        </li>
      );
    })}
  </ul>
);

const stackStyles = css({ display: "grid", gap: 6 });
const tabStyles = css({ paddingBlockStart: 4 });
const mutedStyles = css({ color: "muted", fontSize: "sm", margin: 0 });
const linkStyles = css({
  _hover: { textDecoration: "underline" },
  color: "accent",
});
const h2Styles = css({
  fontFamily: "display",
  fontSize: "2xl",
  fontWeight: "bold",
  margin: 0,
});
const h3Styles = css({ fontSize: "md", fontWeight: "bold", margin: 0 });
const waitingStyles = css({
  backgroundColor: "card",
  border: "1px solid {colors.border}",
  borderRadius: "2xl",
  display: "grid",
  gap: 3.5,
  paddingBlock: 5.5,
  paddingInline: 6,
});
const waitingHeadStyles = css({
  alignItems: "baseline",
  display: "flex",
  gap: 3,
});
const waitingTitleStyles = css({
  fontFamily: "display",
  fontSize: "xl",
  fontWeight: "bold",
  margin: 0,
});
const countStyles = css({
  backgroundColor: "color-mix(in srgb, {colors.warning} 18%, transparent)",
  borderRadius: "full",
  color: "warning",
  fontSize: "sm",
  fontWeight: "semibold",
  paddingBlock: 0.5,
  paddingInline: 2.5,
});
const waitListStyles = css({
  display: "grid",
  listStyle: "none",
  margin: 0,
  padding: 0,
});
const waitItemStyles = css({
  alignItems: "start",
  borderBlockStart: "1px solid {colors.border}",
  display: "grid",
  gap: 3.5,
  gridTemplateColumns: "1.75rem minmax(0, 1fr) auto",
  paddingBlock: 3.5,
});
const waitIconStyles = css({
  alignItems: "center",
  blockSize: 5.5,
  borderRadius: "md",
  display: "flex",
  fontSize: "sm",
  fontWeight: "bold",
  inlineSize: 5.5,
  justifyContent: "center",
  marginBlockStart: 0.5,
});
const signIconStyles = css({
  backgroundColor: "color-mix(in srgb, {colors.accent} 20%, transparent)",
  color: "accent",
});
const askIconStyles = css({
  backgroundColor: "color-mix(in srgb, {colors.warning} 18%, transparent)",
  color: "warning",
});
const signListStyles = css({
  display: "grid",
  fontSize: "sm",
  gap: 1,
  margin: 0,
  paddingInlineStart: 4,
});
const waitBodyStyles = css({ display: "grid", gap: 1.5, minInlineSize: 0 });
const waitTitleStyles = css({ fontWeight: "semibold" });
const waitMetaStyles = css({ color: "muted", fontWeight: "normal" });
const waitLinksStyles = css({
  display: "flex",
  flexWrap: "wrap",
  fontSize: "sm",
  gap: 2,
  justifyContent: "end",
});
const askStyles = css({ color: "muted", fontSize: "sm" });
const headerStyles = css({
  alignItems: "center",
  backdropFilter: "blur(8px)",
  backgroundColor: "color-mix(in srgb, {colors.card} 92%, transparent)",
  borderBlockEnd: "1px solid {colors.border}",
  display: "flex",
  flexWrap: "wrap",
  gap: 6,
  insetBlockStart: 0,
  paddingBlock: 3.5,
  paddingInline: { base: 4, md: 10 },
  position: "sticky",
  zIndex: 10,
});
const brandStyles = css({
  fontFamily: "display",
  fontSize: "lg",
  fontWeight: "bold",
  margin: 0,
});
const brandLinkStyles = css({
  _hover: { color: "accent" },
  color: "foreground",
});
const brandSubStyles = css({ color: "muted", fontWeight: "semibold" });
const tabsStyles = css({ display: "flex", gap: 1 });
const tabButtonStyles = css({
  _hover: { color: "foreground" },
  _selected: {
    backgroundColor: "color-mix(in srgb, {colors.accent} 18%, transparent)",
    color: "foreground",
    fontWeight: "semibold",
  },
  background: "none",
  border: "none",
  borderRadius: "lg",
  color: "muted",
  cursor: "pointer",
  font: "inherit",
  fontSize: "sm",
  paddingBlock: 2,
  paddingInline: 3.5,
});
const headerEndStyles = css({
  alignItems: "center",
  color: "muted",
  display: "flex",
  flexWrap: "wrap",
  fontSize: "sm",
  gap: 4,
  marginInlineStart: "auto",
});
const toolbarStyles = css({
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  fontSize: "sm",
  gap: 4,
  justifyContent: "space-between",
});
const syncedStyles = css({ alignItems: "center", display: "flex", gap: 1.5 });
const syncDotStyles = css({
  backgroundColor: "success",
  blockSize: 2,
  borderRadius: "full",
  inlineSize: 2,
});
const headerLinkStyles = css({
  _hover: { color: "foreground" },
  color: "muted",
});
const signInStyles = css({
  _hover: { borderColor: "accent" },
  background: "none",
  border: "1px solid {colors.border}",
  borderRadius: "lg",
  color: "foreground",
  cursor: "pointer",
  font: "inherit",
  paddingBlock: 1.5,
  paddingInline: 3,
});
const bodyStyles = css({
  display: "grid",
  gap: 6,
  marginInline: "auto",
  maxInlineSize: "6xl",
  paddingBlock: 8,
  paddingInline: { base: 4, md: 6 },
});
const panelStyles = css({
  backgroundColor: "card",
  border: "1px solid {colors.border}",
  borderRadius: "xl",
  overflow: "hidden",
});
const panelHeadStyles = css({
  alignItems: "center",
  backgroundColor: "fillSubtle",
  borderBlockEnd: "1px solid {colors.border}",
  display: "flex",
  flexWrap: "wrap",
  gap: 4,
  paddingBlock: 3.5,
  paddingInline: 5,
});
const sagaHeadStyles = css({
  cursor: "pointer",
  "details:not([open]) > &": { borderBlockEnd: "none" },
});
const panelBodyStyles = css({ display: "grid", gap: 4, padding: 5 });
const foldHeadStyles = css({
  alignItems: "center",
  cursor: "pointer",
  display: "flex",
  fontWeight: "semibold",
  gap: 2,
  paddingBlock: 3.5,
  paddingInline: 5,
});
const barStyles = css({
  backgroundColor: "fill",
  blockSize: 2,
  borderRadius: "full",
  flex: "1 1 8rem",
  maxInlineSize: "16rem",
  overflow: "hidden",
});
const barFillStyles = css({
  backgroundColor: "success",
  blockSize: "100%",
  display: "block",
});
const filtersStyles = css({ display: "flex", flexWrap: "wrap", gap: 3 });
const rowsStyles = css({
  backgroundColor: "card",
  border: "1px solid {colors.border}",
  borderRadius: "xl",
  listStyle: "none",
  margin: 0,
  padding: 0,
});
const rowStyles = css({
  "&:not(:first-child)": { borderBlockStart: "1px solid {colors.border}" },
  alignItems: "baseline",
  display: "grid",
  gap: 3,
  gridTemplateColumns: "2.5rem minmax(0, 1fr) auto",
  paddingBlock: 2.5,
  paddingInline: 4,
});
const rankStyles = css({
  color: "textFaint",
  fontFamily: "code",
  fontSize: "xs",
});
const rowTitleStyles = css({
  _hover: { textDecoration: "underline" },
  color: "foreground",
  fontWeight: "semibold",
});
const checksStyles = css({
  display: "grid",
  gap: 3,
  listStyle: "none",
  margin: 0,
  padding: 0,
});
const checkStyles = css({
  alignItems: "start",
  display: "grid",
  gap: 3,
  gridTemplateColumns: "1.25rem minmax(0, 1fr)",
});
const boxStyles = css({
  alignItems: "center",
  blockSize: 5,
  border: "1.5px solid {colors.textFaint}",
  borderRadius: "sm",
  display: "flex",
  fontSize: "xs",
  inlineSize: 5,
  justifyContent: "center",
});
const boxDoneStyles = css({
  backgroundColor: "success",
  borderColor: "success",
  color: "background",
});
const checkDoneStyles = css({ opacity: 0.7 });
const boxButtonStyles = css({
  _focusVisible: { outline: "2px solid {colors.accent}", outlineOffset: "2px" },
  _hover: { borderColor: "accent" },
  cursor: "pointer",
  padding: 0,
});
const boxEmptyStyles = css({ backgroundColor: "transparent" });
const errorStyles = css({ color: "danger", fontSize: "sm", margin: 0 });
