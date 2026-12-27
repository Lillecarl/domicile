import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { Field } from "@domicile-desktop/sdk-component-library/Field";
import { Textarea } from "@domicile-desktop/sdk-component-library/Textarea";
import { useId, useState } from "react";

import { css, cva } from "../../styled-system/css";
import type { CodeChange } from "./code-change";
import { Inline } from "./Inline";
import type { LogEdit } from "./save-edit";
import type { Testing } from "./TestingOn";
import type { Check, Status } from "./verify";
import { splitCheck, statusOf } from "./verify";

type Props = {
  /** Whether whoever is looking may log results here. */
  canLog: boolean;
  /** What changed in its code since it passed. */
  change: CodeChange | undefined;
  check: Check;
  issue: number;
  onEdit: (edit: LogEdit) => void;
  saving: boolean;
  /** What results are logged on; none may be logged while it's missing. */
  testing: Testing | undefined;
};

/** One check: what to try, buttons to log what happened, and its log. */
export const CheckRow = ({
  canLog,
  change,
  check,
  issue,
  onEdit,
  saving,
  testing,
}: Props) => {
  const [failing, setFailing] = useState(false);
  const title = useId();
  const { headline, rest } = splitCheck(check.text);
  const status = statusOf(check);
  const target = { issue, text: check.text };
  const add = (on: Testing, result: "failed" | "passed", note: string) => {
    onEdit({
      ...target,
      edit: "add",
      hardware: on.hardware,
      note,
      result,
      version: on.version,
    });
  };
  return (
    <li aria-labelledby={title} className={rootStyles}>
      <div className={headStyles}>
        <div className={textStyles}>
          <strong id={title}>
            <Inline text={headline} />
          </strong>{" "}
          <span className={statusStyles({ status })}>{STATUS[status]}</span>
          <p className={mutedStyles}>
            <Inline text={rest} />
          </p>
          {change === undefined ? undefined : (
            <p className={retestStyles}>
              <strong>Needs retest.</strong> Its code changed since:{" "}
              <a
                className={linkStyles}
                href={`https://github.com/cprussin/domicile/commit/${change.sha}`}
              >
                {change.change}
              </a>
            </p>
          )}
        </div>
        {canLog && testing !== undefined ? (
          <div className={buttonsStyles}>
            <Button
              loading={saving}
              onClick={() => {
                add(testing, "passed", "");
              }}
              size="sm"
              variant="outline"
            >
              Log pass
            </Button>
            <Button
              disabled={saving}
              onClick={() => {
                setFailing(true);
              }}
              size="sm"
              variant="outline"
            >
              Log failure
            </Button>
          </div>
        ) : undefined}
      </div>
      {failing && testing !== undefined ? (
        <NoteForm
          label="What went wrong?"
          note=""
          onCancel={() => {
            setFailing(false);
          }}
          onSave={(note) => {
            add(testing, "failed", note);
            setFailing(false);
          }}
          save="Save failure"
        />
      ) : undefined}
      {check.log.length > 0 ? (
        <Log
          canEdit={canLog && !saving}
          check={check}
          onNote={(line, note) => {
            onEdit({ ...target, edit: "note", line, note });
          }}
          onRemove={(line) => {
            onEdit({ ...target, edit: "remove", line });
          }}
        />
      ) : undefined}
    </li>
  );
};

const STATUS: Record<Status, string> = {
  agent: "Passed by an agent",
  failed: "Failed",
  passed: "Passed",
  tested: "Tested, no details",
  untested: "Not tested",
};

/** A check's results, newest first. */
const Log = ({
  canEdit,
  check,
  onNote,
  onRemove,
}: {
  canEdit: boolean;
  check: Check;
  onNote: (line: string, note: string) => void;
  onRemove: (line: string) => void;
}) => {
  const [noting, setNoting] = useState<string>();
  return (
    <div className={logStyles}>
      <table className={tableStyles}>
        <thead>
          <tr>
            {[
              "Result",
              "Who and how",
              "Version",
              "Hardware",
              "When",
              "Note",
            ].map((name) => (
              <th className={headerStyles} key={name} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {check.log.map(({ entry, line }, i) =>
            entry === undefined ? (
              <tr key={i}>
                <td className={cellStyles}>Tested</td>
                <td className={cellStyles} colSpan={5}>
                  <span className={mutedStyles}>No details kept</span>
                </td>
              </tr>
            ) : (
              <tr key={i}>
                <td className={cellStyles}>
                  <strong
                    className={statusStyles({
                      status: entry.result,
                    })}
                  >
                    {entry.result === "passed" ? "Passed" : "Failed"}
                  </strong>
                </td>
                <td className={cellStyles}>
                  {entry.how === "agent"
                    ? `Claude, for ${entry.who}`
                    : entry.who}
                  <div className={mutedStyles}>
                    {entry.how === "agent"
                      ? "Agent, driving the desktop"
                      : "By hand"}
                  </div>
                </td>
                <td className={cellStyles}>{entry.version}</td>
                <td className={cellStyles}>{entry.hardware}</td>
                <td className={cellStyles}>
                  {new Date(entry.at).toLocaleString(undefined, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </td>
                <td className={cellStyles}>
                  {noting === line ? (
                    <NoteForm
                      label="Note"
                      note={entry.note}
                      onCancel={() => {
                        setNoting(undefined);
                      }}
                      onSave={(note) => {
                        onNote(line, note);
                        setNoting(undefined);
                      }}
                      save="Save note"
                    />
                  ) : (
                    <Inline text={entry.note} />
                  )}
                  {canEdit && entry.how === "hand" && noting !== line ? (
                    <div className={buttonsStyles}>
                      <Button
                        onClick={() => {
                          setNoting(line);
                        }}
                        size="xs"
                        variant="ghost"
                      >
                        {entry.note === "" ? "Add note" : "Edit note"}
                      </Button>
                      <Button
                        onClick={() => {
                          onRemove(line);
                        }}
                        size="xs"
                        variant="dangerGhost"
                      >
                        Remove
                      </Button>
                    </div>
                  ) : undefined}
                </td>
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
};

const NoteForm = ({
  label,
  note,
  onCancel,
  onSave,
  save,
}: {
  label: string;
  note: string;
  onCancel: () => void;
  onSave: (note: string) => void;
  save: string;
}) => {
  const [draft, setDraft] = useState(note);
  return (
    <form
      className={formStyles}
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft);
      }}
    >
      <Field label={label}>
        <Textarea
          aria-label={label}
          autoFocus
          autoSize
          onChange={(e) => {
            setDraft(e.target.value);
          }}
          value={draft}
        />
      </Field>
      <div className={buttonsStyles}>
        <Button size="sm" type="submit">
          {save}
        </Button>
        <Button onClick={onCancel} size="sm" variant="ghost">
          Cancel
        </Button>
      </div>
    </form>
  );
};

const rootStyles = css({
  "&:not(:first-child)": { borderBlockStart: "1px solid {colors.border}" },
  display: "grid",
  gap: 3,
  paddingBlock: 4,
});
const headStyles = css({
  alignItems: "start",
  display: "flex",
  flexWrap: "wrap",
  gap: 4,
});
const textStyles = css({ flex: "1 1 20rem", minInlineSize: 0 });
const mutedStyles = css({ color: "muted", fontSize: "sm", margin: 0 });
const retestStyles = css({ color: "warning", fontSize: "sm", margin: 0 });
const linkStyles = css({ textDecoration: "underline" });
const buttonsStyles = css({ display: "flex", flexWrap: "wrap", gap: 2 });
const formStyles = css({ display: "grid", gap: 2 });
const statusStyles = cva({
  base: { fontSize: "sm", fontWeight: "semibold" },
  variants: {
    status: {
      agent: { color: "success" },
      failed: { color: "danger" },
      passed: { color: "success" },
      tested: { color: "muted" },
      untested: { color: "muted" },
    },
  },
});
const logStyles = css({
  backgroundColor: "raised",
  border: "1px solid {colors.border}",
  borderRadius: "lg",
  overflowX: "auto",
});
const tableStyles = css({
  borderCollapse: "collapse",
  fontSize: "sm",
  inlineSize: "100%",
  minInlineSize: "42rem",
});
const headerStyles = css({
  color: "muted",
  fontWeight: "medium",
  paddingBlock: 2,
  paddingInline: 3,
  textAlign: "start",
});
const cellStyles = css({
  borderBlockStart: "1px solid {colors.border}",
  paddingBlock: 2.5,
  paddingInline: 3,
  verticalAlign: "top",
});
