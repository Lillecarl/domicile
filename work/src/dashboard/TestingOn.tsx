import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { Field } from "@domicile-desktop/sdk-component-library/Field";
import { Input } from "@domicile-desktop/sdk-component-library/Input";
import { Select } from "@domicile-desktop/sdk-component-library/Select";
import { useEffect, useState } from "react";

import { css } from "../../styled-system/css";
import type { loadHardware } from "./data";
import type { Hardware } from "./hardware";
import { parseHardware } from "./hardware";
import type { saveHardware } from "./save-edit";
import type { VerifyList } from "./verify";
import { latestStable } from "./verify";

/** What the next results logged were tested on. */
export type Testing = {
  hardware: string;
  /** Whether both values are known. */
  ready: boolean;
  /** Whether the version was typed, rather than picked from the stables. */
  typed: boolean;
  version: string;
};

/** What's being tested on: the default hardware and the newest stable, until changed. */
export const useTestingOn = (
  lists: VerifyList[],
  /** Reads the hardware list; missing while nobody may log results. */
  load: typeof loadHardware | undefined,
) => {
  const [computers, setComputers] = useState<Hardware[]>([]);
  const [problem, setProblem] = useState<string>();
  const [pickedHardware, pickHardware] = useState<string>();
  const [pickedVersion, pickVersion] = useState<string>();
  const [typedVersion, typeVersion] = useState("");
  useEffect(() => {
    load?.()
      .then(setComputers)
      .catch((error: unknown) => {
        setProblem(`Couldn't load the hardware list: ${String(error)}`);
      });
  }, [load]);
  const newest = latestStable(lists)?.sha;
  const typed = pickedVersion === ANOTHER;
  const hardware = pickedHardware ?? computers[0]?.name ?? "";
  const picked =
    pickedVersion ?? (newest === undefined ? "" : `stable ${newest}`);
  const version = typed ? typedVersion.trim() : picked;
  return {
    computers,
    hardware,
    picked,
    pickHardware,
    pickVersion,
    problem,
    ready: hardware !== "" && version !== "",
    setComputers,
    stables: lists
      .filter(({ kind }) => kind === "stable")
      .toSorted((a, b) => b.n - a.n)
      .flatMap(({ sha }) => sha ?? []),
    typed,
    typedVersion,
    typeVersion,
    version,
  };
};

/** The option for a version that isn't one of the stables. */
const ANOTHER = "another";

type Props = {
  login: string;
  onAdd: typeof saveHardware;
  testing: ReturnType<typeof useTestingOn>;
};

/** Picks the hardware and version for the results logged below it. */
export const TestingOn = ({ login, onAdd, testing }: Props) => {
  const [adding, setAdding] = useState(false);
  return (
    <section aria-label="What you're testing on" className={rootStyles}>
      <div className={fieldsStyles}>
        <Field label="Hardware">
          <Select
            aria-label="Hardware"
            onValueChange={(name) => {
              testing.pickHardware(name ?? undefined);
            }}
            options={testing.computers.map(({ name }) => ({
              label: name,
              value: name,
            }))}
            value={testing.hardware}
          />
        </Field>
        <Field label="Version">
          <Select
            aria-label="Version"
            onValueChange={(version) => {
              testing.pickVersion(version ?? undefined);
            }}
            options={[
              ...testing.stables.map((sha, i) => ({
                label: `Stable ${sha}${i === 0 ? " (newest)" : ""}`,
                value: `stable ${sha}`,
              })),
              { label: "Another version", value: ANOTHER },
            ]}
            value={testing.picked}
          />
        </Field>
        {testing.typed ? (
          <Field label="Commit or release">
            <Input
              aria-label="Commit or release"
              onChange={(e) => {
                testing.typeVersion(e.target.value);
              }}
              placeholder="commit 829da5b"
              value={testing.typedVersion}
            />
          </Field>
        ) : undefined}
        <Button
          aria-expanded={adding}
          onClick={() => {
            setAdding(!adding);
          }}
          variant="outline"
        >
          Add hardware
        </Button>
      </div>
      {testing.ready ? (
        <p className={mutedStyles}>
          Results you log are signed <strong>{login}</strong>, by hand, on{" "}
          {testing.hardware}, {testing.version}.
        </p>
      ) : undefined}
      {testing.problem === undefined ? undefined : (
        <p className={errorStyles} role="alert">
          {testing.problem}
        </p>
      )}
      {adding ? (
        <AddHardware
          computers={testing.computers}
          onAdd={onAdd}
          onAdded={(computers, name) => {
            testing.setComputers(computers);
            testing.pickHardware(name);
            setAdding(false);
          }}
        />
      ) : undefined}
    </section>
  );
};

/** Names another computer. */
const AddHardware = ({
  computers,
  onAdd,
  onAdded,
}: {
  computers: Hardware[];
  onAdd: typeof saveHardware;
  onAdded: (computers: Hardware[], name: string) => void;
}) => {
  const [name, setName] = useState("");
  const [spec, setSpec] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const taken = computers.some((c) => c.name === name.trim());
  return (
    <form
      className={fieldsStyles}
      onSubmit={(e) => {
        e.preventDefault();
        setSaving(true);
        onAdd({ name, spec })
          .then((answer) => {
            if (answer.error === undefined) {
              const listed = parseHardware(answer.issue.body ?? "");
              onAdded(listed, listed.at(-1)?.name ?? name);
            } else {
              setProblem(answer.error);
              setSaving(false);
            }
          })
          .catch((error: unknown) => {
            setProblem(`Couldn't save: ${String(error)}`);
            setSaving(false);
          });
      }}
    >
      <Field error={taken ? "Already listed" : undefined} label="Name">
        <Input
          aria-label="Name"
          onChange={(e) => {
            setName(e.target.value);
          }}
          value={name}
        />
      </Field>
      <Field label="Computer, graphics and monitors">
        <Input
          aria-label="Computer, graphics and monitors"
          onChange={(e) => {
            setSpec(e.target.value);
          }}
          value={spec}
        />
      </Field>
      <Button
        disabled={taken || name.trim() === "" || spec.trim() === ""}
        loading={saving}
        type="submit"
      >
        Save hardware
      </Button>
      {problem === undefined ? undefined : (
        <p className={errorStyles} role="alert">
          {problem}
        </p>
      )}
    </form>
  );
};

const rootStyles = css({
  backgroundColor: "card",
  border: "1px solid {colors.border}",
  borderRadius: "xl",
  display: "grid",
  gap: 4,
  paddingBlock: 4,
  paddingInline: 5,
});
const fieldsStyles = css({
  "& > div": { flex: "1 1 12rem" },
  alignItems: "end",
  display: "flex",
  flexWrap: "wrap",
  gap: 4,
});
const mutedStyles = css({ color: "muted", fontSize: "sm", margin: 0 });
const errorStyles = css({ color: "danger", fontSize: "sm", margin: 0 });
