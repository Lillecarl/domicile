"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { css, cx } from "../../styled-system/css";
import type { SortKey, Status, Ticket } from "./model";
import { isGroup, layout, STATUS_LABEL, statusOf, upstream } from "./model";

type Props = {
  tickets: readonly Ticket[];
  sortKey: SortKey;
  /** The ticket a thread picks up next, tagged wherever it's drawn. */
  next?: { n: number; idle: boolean } | undefined;
  /** Names each ticket's saga, for graphs that mix sagas. */
  sagaOf?: ((t: Ticket) => string | undefined) | undefined;
  /** Hides batch tags that the panel's saga already says. */
  inSaga?: boolean | undefined;
  empty?: string | undefined;
};

const nextLabel = (idle: boolean) => (idle ? "Next if idle" : "Next");

type Path = { a: number; b: number; d: string };

/**
 * Tickets as a dependency graph: chains read left to right, arrows run from a
 * ticket to what waits on it, and hovering a ticket lights what it waits on.
 */
/** Whether finished tickets and pieces are drawn; the counts include them either way. */
export const ShowDone = createContext(false);

export const Graph = ({
  tickets: all,
  sortKey,
  next,
  sagaOf,
  inSaga = false,
  empty,
}: Props) => {
  const showDone = useContext(ShowDone);
  const tickets = useMemo(
    () => (showDone ? all : all.filter((t) => statusOf(t) !== "done")),
    [all, showDone],
  );
  const { edges, groups } = useMemo(
    () => layout(tickets, sortKey),
    [tickets, sortKey],
  );
  const box = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<Path[]>([]);
  const [size, setSize] = useState({ h: 0, w: 0 });
  const [lit, setLit] = useState<number | undefined>();
  const drawn = useMemo(() => new Set(tickets.map((t) => t.n)), [tickets]);

  const draw = useCallback(() => {
    const el = box.current;
    if (!el) {
      return;
    }
    const at = el.getBoundingClientRect();
    const spot = (n: number) =>
      el
        .querySelector<HTMLElement>(`[data-ticket="${String(n)}"]`)
        ?.getBoundingClientRect();
    // The content's own extent: the svg's last size would keep the box from
    // ever shrinking (and scroll it for nothing).
    let w = 0;
    let h = 0;
    for (const child of el.children) {
      if (child instanceof SVGElement) {
        continue;
      }
      const r = child.getBoundingClientRect();
      w = Math.max(w, r.right - at.left + el.scrollLeft);
      h = Math.max(h, r.bottom - at.top + el.scrollTop);
    }
    setSize({ h, w });
    setPaths(
      edges.flatMap(([a, b]) => {
        const ra = spot(a);
        const rb = spot(b);
        if (!ra || !rb) {
          return [];
        }
        const x1 = ra.right - at.left + el.scrollLeft;
        const y1 = ra.top + Math.min(ra.height / 2, 40) - at.top + el.scrollTop;
        const x2 = rb.left - at.left + el.scrollLeft;
        const y2 = rb.top + Math.min(rb.height / 2, 40) - at.top + el.scrollTop;
        const bend = Math.max(24, (x2 - x1) / 2);
        return [
          {
            a,
            b,
            d: `M${String(x1)},${String(y1)} C${String(x1 + bend)},${String(y1)} ${String(x2 - bend)},${String(y2)} ${String(x2)},${String(y2)}`,
          },
        ];
      }),
    );
  }, [edges]);

  useEffect(() => {
    const el = box.current;
    if (!el) {
      return;
    }
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(el);
    // Hovering or focusing (its link) a ticket lights what it waits on.
    const over = (e: Event) => {
      const n = (e.target as Element | null)
        ?.closest("[data-ticket]")
        ?.getAttribute("data-ticket");
      setLit(n ? Number(n) : undefined);
    };
    const out = () => {
      setLit(undefined);
    };
    el.addEventListener("pointerover", over);
    el.addEventListener("focusin", over);
    el.addEventListener("pointerleave", out);
    el.addEventListener("focusout", out);
    return () => {
      observer.disconnect();
      el.removeEventListener("pointerover", over);
      el.removeEventListener("focusin", over);
      el.removeEventListener("pointerleave", out);
      el.removeEventListener("focusout", out);
    };
  }, [draw]);

  if (tickets.length === 0) {
    return <p className={emptyStyles}>{empty ?? "Nothing here."}</p>;
  }
  const up = lit === undefined ? new Set<number>() : upstream(lit, edges);
  const card = (t: Ticket) => (
    <TicketCard
      inSaga={inSaga}
      key={t.n}
      lit={up.has(t.n)}
      next={next?.n === t.n ? nextLabel(next.idle) : undefined}
      saga={sagaOf?.(t)}
      ticket={t}
      waits={t.blockedBy.filter((b) => b.open && !drawn.has(b.n))}
    />
  );
  return (
    <div className={graphStyles} ref={box}>
      <svg aria-hidden className={svgStyles} height={size.h} width={size.w}>
        {paths.map((p) => (
          <path
            className={cx(
              edgeStyles,
              lit !== undefined && up.has(p.a) && (up.has(p.b) || p.b === lit)
                ? litEdgeStyles
                : undefined,
            )}
            d={p.d}
            key={`${String(p.a)}-${String(p.b)}`}
          />
        ))}
      </svg>
      {groups.map((g) =>
        g.kind === "run" ? (
          <div className={runStyles} key={`run-${String(g.tickets[0]?.n)}`}>
            {g.tickets.map(card)}
          </div>
        ) : (
          <div
            className={chainStyles}
            key={`chain-${String(g.columns[0]?.[0]?.n)}`}
          >
            {g.columns.map((c, i) => (
              // A column is a depth; its index is its identity.
              <div className={columnStyles} key={i}>
                {c.map(card)}
              </div>
            ))}
          </div>
        ),
      )}
    </div>
  );
};

type CardProps = {
  ticket: Ticket;
  next: string | undefined;
  saga: string | undefined;
  inSaga: boolean;
  lit: boolean;
  waits: Ticket["blockedBy"];
};

const ICON: Record<Status, string> = {
  blocked: "⛔",
  done: "✓",
  "in progress": "▶",
  ready: "●",
  "waiting on maintainer": "!",
  "waiting on others": "⏸",
};

/** One ticket: a status bar that says where it stands, its title and tags. */
/** A group's pieces, done and not, with how many are done. */
const Pieces = ({ ticket: t }: { ticket: Ticket }) => {
  const showDone = useContext(ShowDone);
  const done = t.subItems.filter((s) => !s.open).length;
  return (
    <div className={contentsStyles}>
      <span className={contentsHeadStyles}>
        {done} of {t.subItems.length} done
      </span>
      <span aria-hidden className={piecesBarStyles}>
        <span
          className={piecesFillStyles}
          style={{ inlineSize: `${String((100 * done) / t.subItems.length)}%` }}
        />
      </span>
      {t.subItems
        .filter((s) => showDone || s.open)
        .map((s) => (
          <a
            className={cx(contentStyles, s.open ? undefined : pieceDoneStyles)}
            href={`https://github.com/cprussin/domicile/issues/${String(s.n)}`}
            key={s.n}
            title={s.title}
          >
            <span aria-hidden className={pieceMarkStyles}>
              {s.open ? (s.status === "in progress" ? "▶" : "○") : "✓"}
            </span>
            <span>{s.title}</span>
          </a>
        ))}
    </div>
  );
};

export const TicketCard = ({
  ticket: t,
  next,
  saga,
  inSaga,
  lit,
  waits,
}: CardProps) => {
  const status = statusOf(t);
  const contents = t.contents.filter((c) => c.pr || !t.subs.includes(c.n));
  const batches = t.batches.filter(
    (b) => b === "engine" || (!inSaga && saga === undefined),
  );
  return (
    <div
      className={cx(
        cardStyles,
        cardStatus[status],
        next ? nextStyles : undefined,
        lit ? litStyles : undefined,
      )}
      data-ticket={t.n}
    >
      <div className={cx(barStyles, barStatus[status])}>
        <span aria-hidden>{ICON[status]}</span>
        {STATUS_LABEL[status]}
        {next ? <span className={nextTagStyles}>{next}</span> : undefined}
      </div>
      <a
        className={cx(
          titleStyles,
          status === "done" ? doneTitleStyles : undefined,
        )}
        href={t.url}
      >
        {t.title}
      </a>
      <div className={tagsStyles}>
        <span className={numStyles}>#{t.n}</span>
        {(t.prs ?? []).map((n) => (
          <a
            className={cx(tagStyles, prLinkStyles)}
            href={`https://github.com/cprussin/domicile/pull/${String(n)}`}
            key={`pr${String(n)}`}
          >
            PR #{n}
          </a>
        ))}
        {t.done ? undefined : (
          <>
            {t.p < 9 ? (
              <span className={cx(tagStyles, prioStyles[t.p] ?? undefined)}>
                p{t.p}
              </span>
            ) : undefined}
            {t.pr ? <span className={tagStyles}>PR</span> : undefined}
            {t.hold ? <span className={tagStyles}>hold</span> : undefined}
            {t.needs.map((n) => (
              <span className={cx(tagStyles, outlineStyles)} key={n}>
                needs {n}
              </span>
            ))}
            {batches.map((b) => (
              <span className={cx(tagStyles, batchStyles)} key={b}>
                {b}
              </span>
            ))}
            {saga === undefined ? undefined : (
              <span className={cx(tagStyles, sagaStyles)}>{saga}</span>
            )}
            {waits.map((b) => (
              <a
                className={cx(tagStyles, outlineStyles)}
                href={`https://github.com/cprussin/domicile/issues/${String(b.n)}`}
                key={b.n}
                title={b.title}
              >
                after #{b.n}
              </a>
            ))}
          </>
        )}
      </div>
      {isGroup(t) ? <Pieces ticket={t} /> : undefined}
      {contents.length > 0 ? (
        <div className={contentsStyles}>
          <span className={contentsHeadStyles}>
            {t.batches.includes("engine") ? "In this engine batch" : "Contains"}{" "}
            · {contents.length}
          </span>
          {contents.map((c) => (
            <a className={contentStyles} href={c.url} key={c.n} title={c.title}>
              <span className={cx(dotStyles, dotState[c.state])} />
              <span className={numStyles}>#{c.n}</span>
              <span className={ellipsisStyles}>{c.title}</span>
            </a>
          ))}
        </div>
      ) : undefined}
    </div>
  );
};

export const soft = (token: string) =>
  `color-mix(in srgb, {colors.${token}} 16%, transparent)`;

/** Text on `soft`: the plain color is too faint there in the light theme. */
const onSoft = (token: string) =>
  `color-mix(in oklab, {colors.${token}} 75%, {colors.foreground})`;

const graphStyles = css({
  display: "grid",
  gap: 7,
  gridTemplateColumns: "minmax(0, 1fr)",
  overflowX: "auto",
  // Scroll only sideways, for a chain wider than the panel; the scrollbar
  // sits thin along the panel's bottom edge.
  overflowY: "hidden",
  paddingBlockEnd: 1,
  position: "relative",
  scrollbarColor: "{colors.border} transparent",
  scrollbarWidth: "thin",
});
const svgStyles = css({
  insetBlockStart: 0,
  insetInlineStart: 0,
  overflow: "visible",
  pointerEvents: "none",
  position: "absolute",
});
const edgeStyles = css({
  fill: "none",
  stroke: "textFaint",
  strokeWidth: "1.6px",
});
const litEdgeStyles = css({ stroke: "accent", strokeWidth: "2.6px" });
const chainStyles = css({
  alignItems: "center",
  columnGap: 14,
  display: "grid",
  gridAutoColumns: "15.25rem",
  gridAutoFlow: "column",
  inlineSize: "max-content",
});
const columnStyles = css({ display: "grid", gap: 4 });
const runStyles = css({
  columnGap: 14,
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, 15.25rem)",
  rowGap: 4,
});
const piecesBarStyles = css({
  backgroundColor: "fillSubtle",
  blockSize: 1,
  borderRadius: "full",
  display: "block",
  overflow: "hidden",
});
const piecesFillStyles = css({
  backgroundColor: "success",
  blockSize: "100%",
  display: "block",
});
const pieceMarkStyles = css({
  color: "muted",
  flexShrink: 0,
  inlineSize: 3,
  textAlign: "center",
});
const pieceDoneStyles = css({ color: "muted", textDecoration: "line-through" });
const prLinkStyles = css({
  _hover: { textDecoration: "underline" },
  backgroundColor: soft("accent"),
  color: onSoft("accent"),
});
const emptyStyles = css({ color: "muted", fontSize: "sm", margin: 0 });

const cardStyles = css({
  alignContent: "start",
  backgroundColor: "raised",
  border: "1px solid {colors.border}",
  borderRadius: "lg",
  display: "grid",
  fontSize: "sm",
  gridTemplateColumns: "minmax(0, 1fr)",
  inlineSize: "15.25rem",
  lineHeight: "1.4",
  overflow: "hidden",
  position: "relative",
  zIndex: 1,
});
const cardStatus: Record<Status, string> = {
  blocked: css({ backgroundColor: "background" }),
  done: css({ opacity: 0.65 }),
  "in progress": css({ borderColor: "accent", borderWidth: "2px" }),
  ready: "",
  "waiting on maintainer": css({ borderColor: "danger", borderWidth: "2px" }),
  "waiting on others": css({ borderColor: "warning", borderWidth: "2px" }),
};
const nextStyles = css({
  borderColor: "success",
  borderWidth: "2px",
  boxShadow: `0 0 0 4px ${soft("success")}`,
});
const litStyles = css({ boxShadow: "0 0 0 3px {colors.accent}" });
const barStyles = css({
  alignItems: "center",
  display: "flex",
  fontSize: "xs",
  fontWeight: "semibold",
  gap: 2,
  paddingBlock: 1.5,
  paddingInline: 3,
});
const barStatus: Record<Status, string> = {
  blocked: css({ backgroundColor: "fillSubtle", color: "muted" }),
  done: css({ backgroundColor: soft("success"), color: onSoft("success") }),
  "in progress": css({
    backgroundColor: soft("accent"),
    color: onSoft("accent"),
  }),
  ready: css({ backgroundColor: soft("success"), color: onSoft("success") }),
  "waiting on maintainer": css({
    backgroundColor: soft("danger"),
    color: onSoft("danger"),
  }),
  "waiting on others": css({
    backgroundColor: soft("warning"),
    color: onSoft("warning"),
  }),
};
const nextTagStyles = css({
  backgroundColor: "success",
  borderRadius: "full",
  color: "background",
  fontWeight: "bold",
  marginInlineStart: "auto",
  paddingInline: 2,
});
const titleStyles = css({
  _hover: { textDecoration: "underline" },
  color: "foreground",
  fontWeight: "semibold",
  paddingBlockStart: 2.5,
  paddingInline: 3,
});
const doneTitleStyles = css({
  color: "muted",
  fontWeight: "normal",
  textDecoration: "line-through",
});
const tagsStyles = css({
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  gap: 1.5,
  paddingBlock: 2.5,
  paddingInline: 3,
});
const numStyles = css({
  color: "muted",
  flex: "none",
  fontFamily: "code",
  fontSize: "xs",
});
const tagStyles = css({
  backgroundColor: "fillSubtle",
  borderRadius: "sm",
  color: "muted",
  fontSize: "xs",
  paddingInline: 1.5,
  whiteSpace: "nowrap",
});
const prioStyles: Record<number, string> = {
  1: css({
    backgroundColor: soft("danger"),
    color: onSoft("danger"),
    fontWeight: "bold",
  }),
  2: css({
    backgroundColor: soft("warning"),
    color: onSoft("warning"),
    fontWeight: "bold",
  }),
  3: css({ fontWeight: "bold" }),
};
const outlineStyles = css({
  backgroundColor: "transparent",
  border: "1px solid {colors.border}",
});
const batchStyles = css({
  backgroundColor: soft("accent"),
  color: onSoft("accent"),
});
const sagaStyles = css({
  backgroundColor: "transparent",
  border: `1px solid ${soft("accent")}`,
  color: "accent",
});
const contentsStyles = css({
  backgroundColor: "fillSubtle",
  borderRadius: "md",
  display: "grid",
  fontSize: "xs",
  gap: 1,
  gridTemplateColumns: "minmax(0, 1fr)",
  marginBlockEnd: 2.5,
  marginInline: 3,
  padding: 2,
});
const contentsHeadStyles = css({ color: "muted", fontWeight: "semibold" });
const contentStyles = css({
  alignItems: "center",
  color: "foreground",
  display: "flex",
  gap: 1.5,
});
const ellipsisStyles = css({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});
const dotStyles = css({
  backgroundColor: "accent",
  blockSize: 2,
  borderRadius: "full",
  flex: "none",
  inlineSize: 2,
});
const dotState: Record<string, string> = {
  closed: css({ backgroundColor: "textFaint" }),
  merged: css({ backgroundColor: "success" }),
  open: "",
};
