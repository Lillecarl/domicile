import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { RowGroup } from "@domicile-desktop/sdk-component-library/RowGroup";
import { Select } from "@domicile-desktop/sdk-component-library/Select";
import { Switch } from "@domicile-desktop/sdk-component-library/Switch";
import { PlusIcon } from "@phosphor-icons/react/dist/ssr/Plus";
import { TrashIcon } from "@phosphor-icons/react/dist/ssr/Trash";
import { XIcon } from "@phosphor-icons/react/dist/ssr/X";
import type { ReactNode } from "react";
import { useId } from "react";
import { z } from "zod";

import { css } from "../../styled-system/css";
import { flex, grid } from "../../styled-system/patterns";
import { AddRow } from "../AddRow";
import { ArrangementMap } from "../ArrangementMap";
import type { Point } from "../arrangement";
import { arranged, rejoined } from "../arrangement";
import type { ConfigDocument, ConfigPath } from "../config-document";
import { listWithout, valueAt, withValue } from "../config-document";
import type { ConfigEditor, OptionsPageProps, Report } from "../config-editor";
import type {
  Display,
  DisplayTransform,
  Placement,
  Profile,
} from "../config-schema";
import type { Monitor, SettingsHost } from "../host";
import { calledBy, profileName } from "../monitor-names";
import type { NumberRule } from "../number-text";
import { parseNumber } from "../number-text";
import { Page } from "../Page";
import { SettingRow } from "../SettingRow";
import { TextSetting } from "../TextSetting";
import { useMonitors } from "../useMonitors";

const ROTATIONS = [
  { label: "None", value: "normal" },
  { label: "90°", value: "rotate-90" },
  { label: "180°", value: "rotate-180" },
  { label: "270°", value: "rotate-270" },
] as const satisfies readonly {
  label: string;
  value: DisplayTransform;
}[];

const WHOLE = { integer: true, positive: false } as const;
const COUNT = { integer: true, positive: true } as const;
const SCALE = { integer: false, positive: true } as const;
/** An everyday white in cd/m², which PQ encodes up to 10000. */
const NITS = { integer: true, positive: true } as const;
/** The everyday white the desktop uses in HDR when a profile states none. */
const DEFAULT_SDR_WHITE = 203;
const ORIGIN = [0, 0] as const;

type DisplaysPageProps = OptionsPageProps & {
  host: SettingsHost;
  report: Report;
};

/** `output`: the profiles that place monitors, and described displays. */
export const DisplaysPage = ({
  editor,
  host,
  report,
  shellOptions,
  title,
}: DisplaysPageProps) => {
  const monitors = useMonitors(host, report);
  const { readOnly, settings } = editor;
  const { output } = settings;
  const disabled = readOnly !== undefined;
  return (
    <Page readOnly={readOnly} title={title}>
      {shellOptions}
      {output.profiles.map((profile, index) => (
        <ProfileCard
          editor={editor}
          index={index}
          key={index}
          monitors={monitors ?? []}
          profile={profile}
          profiles={output.profiles.length}
        />
      ))}
      {!disabled && (
        <RowGroup title="New profile">
          <p className={hintStyles}>
            It starts with the monitors that are plugged in now.
          </p>
          <AddRow
            button="Add profile"
            label="New profile name"
            onAdd={(name) => {
              editor.set(["output", "profiles", output.profiles.length], {
                displays: (monitors ?? []).map((monitor, _, all) => ({
                  display: profileName(monitor, all),
                })),
                name,
              });
            }}
            placeholder="desk"
          />
        </RowGroup>
      )}
      <RowGroup title="Described displays">
        <p className={hintStyles}>
          For a nested desktop, which has no monitors to find. Sizes and
          positions are in logical pixels.
        </p>
        {output.displays.length > 0 && (
          <div aria-hidden className={describedStyles}>
            {["Display", "Width", "Height", "X", "Y", "Scale"].map(
              (heading) => (
                <span className={headingStyles} key={heading}>
                  {heading}
                </span>
              ),
            )}
          </div>
        )}
        {output.displays.map((display, index) => (
          <DescribedDisplay
            display={display}
            editor={editor}
            index={index}
            key={`${index}-${display.name}`}
          />
        ))}
        {!disabled && (
          <AddRow
            button="Add display"
            label="New display name"
            onAdd={(name) => {
              const position = placeBeside(output.displays);
              editor.set(["output", "displays", output.displays.length], {
                name,
                ...(position === undefined ? {} : { position }),
                size: [1920, 1080],
              });
            }}
            placeholder="left"
          />
        )}
      </RowGroup>
      <RowGroup>
        <SettingRow
          hint="For Domicile's own window when no displays are described above. 1 turns scaling off."
          path={["output", "max_scale"]}
          title="Highest scale"
        >
          <NumberSetting
            editor={editor}
            fallback={2}
            label="Highest scale"
            path={["output", "max_scale"]}
            rule={COUNT}
            value={output.max_scale}
          />
        </SettingRow>
      </RowGroup>
    </Page>
  );
};

type ProfileCardProps = {
  editor: ConfigEditor;
  /** The lit monitors, which say whether each takes HDR. */
  monitors: readonly Monitor[];
  profile: Profile;
  index: number;
  profiles: number;
};

/** A profile: its name, and where it puts each monitor. */
const ProfileCard = ({
  editor,
  index,
  monitors,
  profile,
  profiles,
}: ProfileCardProps) => {
  const { document, readOnly, set } = editor;
  const disabled = readOnly !== undefined;
  const list = ["output", "profiles"] as const;
  const path = [...list, index] as const;
  const lit = profile.displays
    .map((placement, at) => ({ at, placement }))
    .filter(({ placement }) => placement.enabled);
  const left = monitors.filter(
    ({ names }) =>
      !profile.displays.some(({ display }) => names.includes(display)),
  );
  return (
    <RowGroup title={`Profile: ${profile.name}`}>
      <SettingRow
        hint="The first profile whose monitors are all plugged in applies."
        title="Name"
      >
        <TextSetting
          disabled={disabled}
          label={`Profile ${index + 1} name`}
          onCommit={(name) => {
            if (name.trim() === "") {
              return false;
            } else {
              set([...path, "name"], name.trim());
              return true;
            }
          }}
          value={profile.name}
        />
      </SettingRow>
      {lit.length > 1 && (
        <ArrangementMap
          boxes={arranged(
            lit.map(({ placement }) => placement),
            monitors,
          )}
          disabled={disabled}
          label={`${profile.name} arrangement`}
          names={lit.map(({ placement }) =>
            calledBy(placement.display, monitors),
          )}
          onArrange={(boxes) => {
            set(
              [...path, "displays"],
              positioned(
                valueAt(document, [...path, "displays"]),
                new Map(
                  lit.flatMap(({ at }, index) => {
                    const box = boxes[index];
                    return box === undefined ? [] : [[at, [box.x, box.y]]];
                  }),
                ),
              ),
            );
          }}
        />
      )}
      {profile.displays.length > 0 && (
        <div className={placementsStyles}>
          <div aria-hidden className={headingsStyles}>
            {PLACEMENT_HEADINGS.map((heading, at) => (
              <span className={headingStyles} key={`${at}-${heading}`}>
                {heading}
              </span>
            ))}
          </div>
          {profile.displays.map((placement, at) => (
            <PlacementRow
              called={calledBy(placement.display, monitors)}
              editor={editor}
              hdrUnsupported={monitors.some(
                ({ hdr, names }) =>
                  hdr === "unsupported" && names.includes(placement.display),
              )}
              index={at}
              key={`${at}-${placement.display}`}
              list={[...path, "displays"]}
              onReshape={(reshape) => {
                set(
                  [...path, "displays"],
                  reshaped(document, [...path, "displays"], profile.displays, {
                    ...reshape,
                    at,
                    monitors,
                  }),
                );
              }}
              placement={placement}
            />
          ))}
          <p className={hintStyles}>
            Monitors that can’t show HDR say so while they’re plugged in.
            Everyday brightness is how bright windows and the desktop look while
            HDR is on; raise it if they seem dim.
          </p>
        </div>
      )}
      {!disabled && (
        <div className={actionsStyles}>
          {left.map((monitor) => (
            <Button
              beforeIcon={<PlusIcon size={14} />}
              key={profileName(monitor, monitors)}
              onClick={() => {
                set([...path, "displays", profile.displays.length], {
                  display: profileName(monitor, monitors),
                });
              }}
              size="sm"
              variant="outline"
            >
              {`Add ${calledBy(profileName(monitor, monitors), monitors)}`}
            </Button>
          ))}
          <AddRow
            button="Add monitor"
            label={`Add a monitor to ${profile.name}`}
            onAdd={(display) => {
              set([...path, "displays", profile.displays.length], { display });
            }}
            placeholder="DEL DELL U3219Q 1234567"
          />
          <Button
            beforeIcon={<TrashIcon size={14} />}
            onClick={() => {
              set(
                list,
                profiles === 1 ? undefined : listWithout(document, list, index),
              );
            }}
            size="sm"
            variant="ghost"
          >
            {`Remove ${profile.name}`}
          </Button>
        </div>
      )}
    </RowGroup>
  );
};

/** A change to how much of the desktop a monitor takes. */
type Reshape = {
  key: "enabled" | "scale" | "transform";
  /** The monitor with the change. */
  placement: Placement;
  /** The value to write at `key`, or `undefined` for its default. */
  written: unknown;
};

/**
 * The profile's list as written at `path`, with one monitor reshaped and those
 * it would leave a gap to, or cover, moved to touch it.
 */
const reshaped = (
  document: ConfigDocument,
  path: ConfigPath,
  before: readonly Placement[],
  {
    at,
    key,
    monitors,
    placement,
    written,
  }: Reshape & { at: number; monitors: readonly Monitor[] },
): unknown => {
  const list = valueAt(withValue(document, [...path, at, key], written), path);
  const points = rejoined(before, before.with(at, placement), at, monitors);
  return points === undefined
    ? list
    : positioned(
        list,
        new Map(
          points.flatMap((point, index) =>
            point === undefined ? [] : [[index, point]],
          ),
        ),
      );
};

/** The profile's list as written, `list`, with each position `at` its index. */
const positioned = (list: unknown, at: ReadonlyMap<number, Point>): unknown =>
  z
    .array(z.looseObject({}))
    .parse(list)
    .map((placement, index) => {
      const position = at.get(index);
      return position === undefined ? placement : { ...placement, position };
    });

type PlacementRowProps = {
  /** What to call the monitor. */
  called: string;
  editor: ConfigEditor;
  /** Plugged in, and its panel or connector can't show HDR. */
  hdrUnsupported: boolean;
  index: number;
  /** The profile's list of monitors. */
  list: ConfigPath;
  onReshape: (reshape: Reshape) => void;
  placement: Placement;
};

/** The grid's column headings; a narrow card labels each setting instead. */
const PLACEMENT_HEADINGS = [
  "Monitor",
  "",
  "Scale",
  "X",
  "Y",
  "Rotation",
  "HDR",
  "Everyday brightness",
] as const;

/**
 * One monitor in a profile: on or off, its scale, position, rotation and
 * HDR. A row of the grid, or on a narrow card a stack of labeled settings.
 */
const PlacementRow = ({
  called,
  editor,
  hdrUnsupported,
  index,
  list,
  onReshape,
  placement,
}: PlacementRowProps) => {
  const { document, readOnly, set } = editor;
  const path = [...list, index];
  const disabled = readOnly !== undefined;
  const name = placement.display;
  const nameId = useId();
  return (
    <div className={placementStyles}>
      <span className={monitorStyles} id={nameId}>
        {called}
        {called !== name && <code className={nameStyles}>{name}</code>}
      </span>
      <Field label="On">
        <Switch
          aria-labelledby={nameId}
          checked={placement.enabled}
          disabled={disabled}
          hideLabel
          label={placement.enabled ? "On" : "Off"}
          onCheckedChange={(enabled) => {
            onReshape({
              key: "enabled",
              placement: { ...placement, enabled },
              written: enabled ? undefined : false,
            });
          }}
        />
      </Field>
      <Field label="Scale">
        <NumberInput
          editor={editor}
          label={`${name} scale`}
          onNumber={(scale) => {
            onReshape({
              key: "scale",
              placement: { ...placement, scale },
              written: scale === 1 ? undefined : scale,
            });
          }}
          rule={SCALE}
          value={placement.scale}
        />
      </Field>
      <Field label="Position">
        <PositionSetting
          editor={editor}
          fallback={undefined}
          name={name}
          path={[...path, "position"]}
          position={placement.position}
        />
      </Field>
      <Field label="Rotation">
        <Select
          aria-label={`${name} rotation`}
          disabled={disabled}
          onValueChange={(transform) => {
            if (transform !== null) {
              onReshape({
                key: "transform",
                placement: { ...placement, transform },
                written: transform === "normal" ? undefined : transform,
              });
            }
          }}
          options={ROTATIONS}
          size="sm"
          value={placement.transform}
        />
      </Field>
      <Field label="HDR">
        {hdrUnsupported ? (
          <span className={unsupportedStyles}>Not supported</span>
        ) : (
          <Switch
            checked={placement.hdr === true}
            disabled={disabled}
            hideLabel
            label={`${name} HDR`}
            onCheckedChange={(hdr) => {
              set([...path, "hdr"], hdr ? true : undefined);
            }}
          />
        )}
      </Field>
      {placement.hdr === true && !hdrUnsupported ? (
        <Field label="Everyday brightness">
          <span className={nitsStyles}>
            <NumberSetting
              editor={editor}
              fallback={DEFAULT_SDR_WHITE}
              label={`${name} everyday brightness`}
              path={[...path, "sdr_white"]}
              rule={NITS}
              value={placement.sdr_white ?? DEFAULT_SDR_WHITE}
            />
            nits
          </span>
        </Field>
      ) : (
        <span className={emptyCellStyles} />
      )}
      {!disabled && (
        <span className={removeStyles}>
          <Button
            label={`Remove ${name}`}
            onClick={() => {
              set(list, listWithout(document, list, index));
            }}
            size="sm"
            variant="ghost"
          >
            <XIcon size={14} />
          </Button>
        </span>
      )}
    </div>
  );
};

type FieldProps = {
  children: ReactNode;
  label: string;
};

/**
 * One setting in a monitor's row: its grid cell, or on a narrow card a line
 * with its label, which the grid's headings otherwise give.
 */
const Field = ({ children, label }: FieldProps) => (
  <div className={fieldStyles}>
    <span aria-hidden className={fieldLabelStyles}>
      {label}
    </span>
    <div className={fieldControlStyles}>{children}</div>
  </div>
);

/**
 * Where a new display goes: right of `displays`, level with their top, since
 * the config refuses two that overlap. The first one takes the default.
 */
const placeBeside = (displays: readonly Display[]): Point | undefined =>
  displays.length === 0
    ? undefined
    : [
        Math.max(
          ...displays.map(({ position, size }) => position[0] + size[0]),
        ),
        Math.min(...displays.map(({ position }) => position[1])),
      ];

type DescribedDisplayProps = {
  editor: ConfigEditor;
  display: Display;
  index: number;
};

/** A display described outright: its size, position and scale. */
const DescribedDisplay = ({
  display,
  editor,
  index,
}: DescribedDisplayProps) => {
  const { document, readOnly, set } = editor;
  const list = ["output", "displays"] as const;
  const path = [...list, index] as const;
  const name = display.name;
  return (
    <div className={describedStyles}>
      <code className={nameStyles}>{name}</code>
      <NumberSetting
        editor={editor}
        label={`${name} width`}
        path={[...path, "size", 0]}
        rule={COUNT}
        value={display.size[0]}
      />
      <NumberSetting
        editor={editor}
        label={`${name} height`}
        path={[...path, "size", 1]}
        rule={COUNT}
        value={display.size[1]}
      />
      <PositionSetting
        editor={editor}
        fallback={ORIGIN}
        name={name}
        path={[...path, "position"]}
        position={display.position}
      />
      <NumberSetting
        editor={editor}
        fallback={1}
        label={`${name} scale`}
        path={[...path, "scale"]}
        rule={COUNT}
        value={display.scale}
      />
      {readOnly === undefined && (
        <Button
          label={`Remove ${name}`}
          onClick={() => {
            set(list, listWithout(document, list, index));
          }}
          size="sm"
          variant="ghost"
        >
          <XIcon size={14} />
        </Button>
      )}
    </div>
  );
};

type PositionSettingProps = {
  editor: ConfigEditor;
  name: string;
  path: ConfigPath;
  position: Point | undefined;
  /**
   * The default, which is written as no value. Without one, a cleared field
   * writes no position, and the desktop places the display.
   */
  fallback: Point | undefined;
};

/** A position's x and y, written together. */
const PositionSetting = ({
  editor,
  fallback,
  name,
  path,
  position,
}: PositionSettingProps) => {
  const [x, y] = position ?? [undefined, undefined];
  const commit = (next: Point | undefined) => {
    editor.set(
      path,
      next === undefined ||
        (fallback !== undefined &&
          next[0] === fallback[0] &&
          next[1] === fallback[1])
        ? undefined
        : next,
    );
  };
  const onEmpty =
    fallback === undefined
      ? () => {
          commit(undefined);
        }
      : undefined;
  return (
    <>
      <NumberInput
        editor={editor}
        label={`${name} x`}
        onEmpty={onEmpty}
        onNumber={(value) => {
          commit([value, y ?? 0]);
        }}
        rule={WHOLE}
        value={x}
      />
      <NumberInput
        editor={editor}
        label={`${name} y`}
        onEmpty={onEmpty}
        onNumber={(value) => {
          commit([x ?? 0, value]);
        }}
        rule={WHOLE}
        value={y}
      />
    </>
  );
};

type NumberSettingProps = {
  editor: ConfigEditor;
  label: string;
  path: ConfigPath;
  rule: NumberRule;
  value: number;
  /** The default, which is written as no value. */
  fallback?: number | undefined;
};

/** A number at `path`. */
const NumberSetting = ({
  editor,
  fallback,
  label,
  path,
  rule,
  value,
}: NumberSettingProps) => (
  <NumberInput
    editor={editor}
    label={label}
    onNumber={(number) => {
      editor.set(path, number === fallback ? undefined : number);
    }}
    rule={rule}
    value={value}
  />
);

type NumberInputProps = {
  editor: ConfigEditor;
  label: string;
  rule: NumberRule;
  /** `undefined` shows an empty field. */
  value: number | undefined;
  onNumber: (value: number) => void;
  /** Takes a cleared field. Without it, an empty field is refused. */
  onEmpty?: (() => void) | undefined;
};

/** A narrow text field that takes a number, reporting one it refuses. */
const NumberInput = ({
  editor,
  label,
  onEmpty,
  onNumber,
  rule,
  value,
}: NumberInputProps) => (
  <TextSetting
    disabled={editor.readOnly !== undefined}
    label={label}
    onCommit={(text) => {
      if (onEmpty !== undefined && text.trim() === "") {
        onEmpty();
        return true;
      } else {
        return parseNumber(text, rule).match({
          Err: (why) => {
            editor.report(`Not a value for ${label}`)(why);
            return false;
          },
          Ok: (number) => {
            onNumber(number);
            return true;
          },
        });
      }
    }}
    placeholder={onEmpty === undefined ? undefined : "Auto"}
    value={value?.toString() ?? ""}
    width={16}
  />
);

const hintStyles = css({ color: "muted", fontSize: "xs", margin: 0 });

/** Below this width, each monitor's settings stack into labeled lines. */
const NARROW = "@container (max-width: 44rem)";

const PLACEMENT_COLUMNS =
  "minmax(0, 1fr) auto {spacing.16} {spacing.16} {spacing.16} {spacing.28} auto {spacing.28} {spacing.8}";

const placementsStyles = flex({
  containerType: "inline-size",
  direction: "column",
  gap: 3,
});

const headingsStyles = grid({
  [NARROW]: { display: "none" },
  alignItems: "center",
  columnGap: 2,
  gridTemplateColumns: PLACEMENT_COLUMNS,
});

const placementStyles = grid({
  [NARROW]: {
    borderBlockEnd: "1px solid {colors.border}",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    paddingBlockEnd: 3,
    rowGap: 2.5,
  },
  alignItems: "center",
  columnGap: 2,
  gridTemplateColumns: PLACEMENT_COLUMNS,
});

const monitorStyles = flex({
  direction: "column",
  fontSize: "sm",
  fontWeight: "medium",
  gap: 0.5,
  minInlineSize: 0,
});

// On a narrow card it sits beside the monitor's name.
const removeStyles = css({ [NARROW]: { gridColumn: 2, gridRow: 1 } });

const fieldStyles = css({
  [NARROW]: {
    alignItems: "center",
    display: "flex",
    gap: 2,
    gridColumn: "1 / -1",
    gridRow: "auto",
    justifyContent: "space-between",
  },
  display: "contents",
});

const fieldLabelStyles = css({
  [NARROW]: { display: "inline" },
  color: "muted",
  display: "none",
  fontSize: "sm",
});

const fieldControlStyles = css({
  [NARROW]: { display: "flex", gap: 2 },
  display: "contents",
});

const nitsStyles = flex({
  align: "center",
  color: "muted",
  fontSize: "xs",
  gap: 1.5,
});

const emptyCellStyles = css({ [NARROW]: { display: "none" } });

const unsupportedStyles = css({
  color: "muted",
  fontSize: "xs",
  whiteSpace: "nowrap",
});

const describedStyles = grid({
  alignItems: "center",
  columnGap: 2,
  gridTemplateColumns:
    "minmax(0, 1fr) {spacing.16} {spacing.16} {spacing.16} {spacing.16} {spacing.16} {spacing.8}",
});

const headingStyles = css({ color: "muted", fontSize: "xs" });

const nameStyles = css({
  color: "muted",
  fontFamily: "mono",
  fontSize: "xs",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const actionsStyles = flex({
  align: "center",
  gap: 2,
  justify: "space-between",
  wrap: "wrap",
});
