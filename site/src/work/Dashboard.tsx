"use client";

import { Input } from "@domicile-desktop/sdk-component-library/Input";
import { Select } from "@domicile-desktop/sdk-component-library/Select";
import { Tabs } from "@domicile-desktop/sdk-component-library/Tabs";
import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";

import { css, cx } from "../../styled-system/css";
import { CopyCommand } from "../manganese/CopyCommand";
import { loadPool, loadVerify } from "./data";
import { Graph } from "./Graph";
import { Inline } from "./Inline";
import type { Pool, Ticket } from "./model";
import {
  board,
  flightKey,
  pullable,
  queueKey,
  STATUS_LABEL,
  statusOf,
} from "./model";
import type { VerifyList } from "./verify";
import { parseVerify, splitCheck } from "./verify";

/** How often an open page reads GitHub again. Unauthenticated reads get 60 an hour. */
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

/** Reads `load` now, every few minutes while shown, and when the tab comes back. */
const useLive = <T,>(load: () => Promise<T>) => {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  useEffect(() => {
    let live = true;
    const read = () => {
      if (document.hidden) {
        return;
      }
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
    };
    read();
    const timer = setInterval(read, REFRESH_MS);
    document.addEventListener("visibilitychange", read);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [load]);
  return state;
};

/** The work pool and the stable checklist, read live from GitHub. */
export const Dashboard = () => {
  const pool = useLive(loadPool);
  const verify = useLive(loadVerify);
  const lists = useMemo(
    () => (verify.data ?? []).flatMap((i) => parseVerify(i) ?? []),
    [verify.data],
  );
  return (
    <Tabs
      defaultValue="work"
      tabs={[
        {
          content: <Loaded state={pool}>{(p) => <Work pool={p} />}</Loaded>,
          label: "Work",
          value: "work",
        },
        {
          content: (
            <Loaded state={pool}>{(p) => <Everything pool={p} />}</Loaded>
          ),
          label: "Everything",
          value: "all",
        },
        {
          content: (
            <Loaded state={{ ...verify, data: verify.data && lists }}>
              {(l) => <Verify lists={l} />}
            </Loaded>
          ),
          label: "Verify stable",
          value: "verify",
        },
      ]}
    />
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

const Work = ({ pool }: { pool: Pool }) => {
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
  const sign = (pool.sign ?? []).filter((s) => s.ready);
  const notYet = (pool.sign ?? []).filter((s) => !s.ready);
  const now = Date.now();
  return (
    <div className={stackStyles}>
      <p className={mutedStyles}>
        Synced {ago(pool.synced, now)}. Tickets are GitHub issues labeled{" "}
        <code>pool</code>; see{" "}
        <a
          className={linkStyles}
          href="https://github.com/cprussin/domicile/issues/3408"
        >
          how the pool works
        </a>
        .
      </p>
      {b.waiting.length + sign.length > 0 ? (
        <section className={waitingStyles}>
          <h2 className={waitingHeadStyles}>
            Waiting on the maintainer · {b.waiting.length + sign.length}
          </h2>
          {sign.map((s) => (
            <div className={signStyles} key={s.n}>
              <span>
                Sign{" "}
                <a className={linkStyles} href={s.url}>
                  #{s.n}
                </a>{" "}
                {s.title}{" "}
                <span className={mutedStyles}>
                  ({s.why}, {ago(s.since, now)})
                </span>
              </span>
              <CopyCommand command={s.cmd} />
            </div>
          ))}
          {b.waiting.map((t) => (
            <div className={signStyles} key={t.n}>
              <span>
                <a className={linkStyles} href={t.url}>
                  #{t.n}
                </a>{" "}
                {t.title}
              </span>
              <span className={askStyles}>
                {t.ask ? (
                  <Inline text={`Needs: ${t.ask}`} />
                ) : (
                  "What it needs isn't written down; ask in its thread."
                )}
              </span>
            </div>
          ))}
        </section>
      ) : (
        <p className={mutedStyles}>Nothing is waiting on the maintainer.</p>
      )}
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
              <a href={r.release.url}>{r.release.title}</a>
            </h2>
            <p className={mutedStyles}>
              {r.done} of {r.total} tickets done. The major projects that finish
              before it ships, then the release steps. Arrows run from a ticket
              to what waits on it; hover one to light what it waits on.
            </p>
          </div>
          {r.sagas.map(({ saga, tickets }) => (
            <Panel
              done={saga.subDone}
              key={saga.n}
              title={saga.title}
              total={saga.subTotal}
              url={saga.url}
            >
              <Graph
                inSaga
                next={b.next}
                sortKey={flightKey}
                tickets={tickets}
              />
            </Panel>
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
      <section className={stackStyles}>
        <h2 className={h2Styles}>Other work in flight</h2>
        <Panel>
          <Graph
            empty="Nothing else is in flight."
            next={b.next}
            sagaOf={sagaOf}
            sortKey={flightKey}
            tickets={b.flight}
          />
        </Panel>
      </section>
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
        {b.laterSagas.map(({ saga, tickets }) => (
          <Fold
            count={tickets.length}
            key={saga.n}
            title={`${saga.title} (later saga)`}
          >
            <Graph
              inSaga
              next={b.next}
              sortKey={queueKey(true)}
              tickets={tickets}
            />
          </Fold>
        ))}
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

const Verify = ({ lists }: { lists: VerifyList[] }) => {
  const shown = lists.toSorted((a, b) => b.n - a.n);
  if (shown.length === 0) {
    return <p className={mutedStyles}>No checklist yet.</p>;
  }
  return (
    <div className={stackStyles}>
      <p className={mutedStyles}>
        Checks to try by hand on each stable. Tick them in each GitHub issue; a
        tick means tested, not that it worked.
      </p>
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
            <CheckList checks={l.checks} />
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

const CheckList = ({ checks }: { checks: VerifyList["checks"] }) => (
  <ul className={checksStyles}>
    {checks.map((c) => {
      const { headline, rest } = splitCheck(c.text);
      return (
        <li className={checkStyles} key={c.text}>
          <span
            aria-label={c.done ? "Tested" : "Not tested yet"}
            className={cx(boxStyles, c.done ? boxDoneStyles : undefined)}
            role="img"
          >
            {c.done ? "✓" : ""}
          </span>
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
  backgroundColor: "color-mix(in srgb, {colors.danger} 12%, transparent)",
  border: "1px solid {colors.danger}",
  borderRadius: "xl",
  display: "grid",
  gap: 3,
  padding: 5,
});
const waitingHeadStyles = css({
  color: "danger",
  fontSize: "lg",
  fontWeight: "bold",
  margin: 0,
});
const signStyles = css({ display: "grid", gap: 2 });
const askStyles = css({ fontSize: "sm", fontWeight: "bold" });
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
