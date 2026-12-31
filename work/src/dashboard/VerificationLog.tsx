import { ToggleGroup } from "@domicile-desktop/sdk-component-library/ToggleGroup";
import { useEffect, useMemo, useRef, useState } from "react";

import { css } from "../../styled-system/css";
import { CheckRow } from "./CheckRow";
import type { CodeChange } from "./code-change";
import { changeSince } from "./code-change";
import { loadCodeChanges, loadHardware } from "./data";
import { Inline } from "./Inline";
import { Fold, Panel } from "./Panel";
import type { LogEdit } from "./save-edit";
import { saveEdit, saveHardware } from "./save-edit";
import type { Testing } from "./TestingOn";
import { TestingOn, useTestingOn } from "./TestingOn";
import type { Check, Issue, Status, VerifyList } from "./verify";
import { newerOf, parseVerify, statusOf } from "./verify";

/** `login` is set only when the maintainer is signed in, who alone may log results. */
export type Me = { available: boolean; login: string | null };

type Props = {
  /** Test seam: reads which checks' code changed. */
  changes?: typeof loadCodeChanges | undefined;
  /** Test seam: reads the hardware list. */
  hardware?: typeof loadHardware | undefined;
  issues: Issue[];
  me: Me;
  /** Test seam: saves a change to a log. */
  save?: typeof saveEdit | undefined;
};

/** Every stable's checks, and who tested each, how, where and what happened. */
export const VerificationLog = ({
  changes: loadChanges = loadCodeChanges,
  hardware = loadHardware,
  issues,
  me,
  save = saveEdit,
}: Props) => {
  // Issues as last saved here, for as long as GitHub's answer is older.
  const [saved, setSaved] = useState<ReadonlyMap<number, Issue>>(new Map());
  const [saving, setSaving] = useState<readonly LogEdit[]>([]);
  const [problem, setProblem] = useState<string>();
  const [filter, setFilter] = useState<Filter>("all");
  const [changes, setChanges] = useState<readonly CodeChange[]>([]);
  useEffect(() => {
    loadChanges()
      .then(setChanges)
      .catch((error: unknown) => {
        setProblem(`Couldn't load which checks to retest: ${String(error)}`);
      });
  }, [loadChanges]);
  // One save at a time: each rewrites a whole issue body.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const lists = useMemo(
    () =>
      issues
        .flatMap((i) => parseVerify(newerOf(i, saved.get(i.number))) ?? [])
        .toSorted(byShipping)
        .map((list) => ({
          ...list,
          checks: list.checks.map((check) => ({
            ...check,
            change: changeSince(changes, list.n, check),
          })),
        })),
    [changes, issues, saved],
  );
  const canLog = me.login !== null;
  const testing = useTestingOn(lists, canLog ? hardware : undefined);
  const onEdit = (edit: LogEdit) => {
    setSaving((edits) => [...edits, edit]);
    setProblem(undefined);
    queue.current = queue.current
      .then(() => save(edit))
      .then((answer) => {
        if (answer.error === undefined) {
          const { issue, warning } = answer;
          setSaved((before) => new Map(before).set(issue.number, issue));
          setProblem(warning);
        } else {
          setProblem(answer.error);
        }
      })
      .catch((error: unknown) => {
        setProblem(`Couldn't save: ${String(error)}`);
      })
      .finally(() => {
        setSaving((edits) => edits.filter((e) => e !== edit));
      });
  };
  return lists.length === 0 ? (
    <p className={mutedStyles}>No checks yet.</p>
  ) : (
    <div className={stackStyles}>
      {me.login === null ? (
        <p className={mutedStyles}>
          What was tested on each stable, by whom and how.{" "}
          {me.available ? (
            <>
              <a className={linkStyles} href="/api/auth/login">
                Sign in
              </a>{" "}
              to log results.
            </>
          ) : undefined}
        </p>
      ) : (
        <TestingOn login={me.login} onAdd={saveHardware} testing={testing} />
      )}
      {problem === undefined ? undefined : (
        <p className={errorStyles} role="alert">
          {problem}
        </p>
      )}
      <div className={filtersStyles}>
        <div className={filterRowStyles}>
          <ToggleGroup
            label="Show"
            onValueChange={(picked) => {
              setFilter(picked ?? "all");
            }}
            options={FILTERS.map(({ label, value }) => ({
              label: `${label} ${String(countOf(value, lists))}`,
              value,
            }))}
            value={filter}
          />
        </div>
      </div>
      {lists
        .filter((l) => l.checks.some((c) => shows(filter, c)))
        .map((l) => (
          <ListCard
            canLog={canLog}
            folded={!l.open && filter !== "retest"}
            key={l.n}
            list={l}
            onEdit={onEdit}
            saving={saving.filter((e) => e.issue === l.n)}
            shown={l.checks.filter((c) => shows(filter, c))}
            testing={testing}
          />
        ))}
    </div>
  );
};

/** One stable's checks. */
const ListCard = ({
  canLog,
  folded,
  list,
  onEdit,
  saving,
  shown,
  testing,
}: {
  canLog: boolean;
  folded: boolean;
  list: VerifyList;
  onEdit: (edit: LogEdit) => void;
  saving: readonly LogEdit[];
  shown: Dated[];
  testing: Testing;
}) => {
  // No stable has the next one's checks, so logging one takes a typed version.
  const unpinned = list.kind === "next" && !testing.typed;
  const rows = (
    <ul className={checksStyles}>
      {shown.map((c) => (
        <CheckRow
          canLog={canLog && !folded}
          change={c.change}
          check={c}
          issue={list.n}
          key={c.text}
          onEdit={onEdit}
          saving={saving.some(({ text }) => text === c.text)}
          testing={testing.ready && !unpinned ? testing : undefined}
        />
      ))}
    </ul>
  );
  return folded ? (
    <Fold
      count={list.checks.length}
      title={`${titleOf(list)}: all done`}
      unit="checks"
    >
      {rows}
    </Fold>
  ) : (
    <Panel
      done={list.checks.filter((c) => c.done).length}
      title={titleOf(list)}
      total={list.checks.length}
      url={list.url}
    >
      <p className={mutedStyles}>
        <Inline text={list.intro} />
      </p>
      {canLog && unpinned ? (
        <p className={mutedStyles}>
          No stable has these yet. To log one, pick “Another version” above and
          type the commit you're running.
        </p>
      ) : undefined}
      {rows}
    </Panel>
  );
};

/** A check, with what changed in its code since it passed. */
type Dated = Check & { change: CodeChange | undefined };

type Filter =
  "all" | "failed" | "passed" | "retest" | "skipped" | "tested" | "untested";

const FILTERS = [
  { label: "All", value: "all" },
  { label: "Not tested", value: "untested" },
  { label: "Needs retest", value: "retest" },
  { label: "Failed", value: "failed" },
  { label: "Passed", value: "passed" },
  { label: "Skipped", value: "skipped" },
  { label: "No details", value: "tested" },
] as const satisfies { label: string; value: Filter }[];

const shows = (filter: Filter, check: Dated) => {
  switch (filter) {
    case "all":
      return true;
    case "retest":
      return check.change !== undefined;
    case "failed":
    case "passed":
    case "skipped":
    case "tested":
    case "untested":
      return FILTER_OF[statusOf(check)] === filter;
  }
};

/** Finished lists count only toward retests: their checks are out of the way otherwise. */
const countOf = (
  filter: Filter,
  lists: readonly { checks: Dated[]; open: boolean }[],
) =>
  lists
    .filter(({ open }) => open || filter === "retest")
    .flatMap(({ checks }) => checks)
    .filter((check) => shows(filter, check)).length;

const FILTER_OF: Record<Status, Filter> = {
  agent: "passed",
  failed: "failed",
  passed: "passed",
  skipped: "skipped",
  tested: "tested",
  untested: "untested",
};

/**
 * Open lists in the order they ship (oldest stable first, the next stable
 * last), then finished ones, newest first.
 */
const byShipping = (a: VerifyList, b: VerifyList) =>
  Number(b.open) - Number(a.open) ||
  Number(a.kind === "next") - Number(b.kind === "next") ||
  (a.open ? a.n - b.n : b.n - a.n);

const titleOf = ({ after, kind, title }: VerifyList) =>
  kind === "next"
    ? `Next stable (after ${after ?? "?"})`
    : title.replace(/^Verify stable /, "Stable ");

const stackStyles = css({
  display: "grid",
  gap: 6,
  gridTemplateColumns: "minmax(0, 1fr)",
});
const mutedStyles = css({ color: "muted", fontSize: "sm", margin: 0 });
const linkStyles = css({
  _hover: { textDecoration: "underline" },
  color: "accent",
});
const errorStyles = css({ color: "danger", fontSize: "sm", margin: 0 });
// Too narrow for every filter, it scrolls rather than squeeze them.
const filtersStyles = css({ minInlineSize: 0, overflowX: "auto" });
const filterRowStyles = css({ inlineSize: "max-content" });
const checksStyles = css({
  display: "grid",
  listStyle: "none",
  margin: 0,
  padding: 0,
});
