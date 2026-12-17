import { onDesk } from "@domicile-desktop/manganese-portal-dialog/on-frame";
import { usePicking } from "@domicile-desktop/manganese-portal-dialog/picking";
import type {
  Microphone,
  PortalDialogProps,
} from "@domicile-desktop/manganese-portal-dialog/portal-dialog-props";
import { RegionPicker } from "@domicile-desktop/manganese-portal-dialog/RegionPicker";
import type { Choice } from "@domicile-desktop/manganese-portal-dialog/SourcePicker";
import { SourcePicker } from "@domicile-desktop/manganese-portal-dialog/SourcePicker";
import {
  ShownWindowKind,
  shownArea,
} from "@domicile-desktop/manganese-portal-dialog/shown-windows";
import type { SourceDialogProps } from "@domicile-desktop/manganese-portal-dialog/source-choices";
import {
  browserChoice,
  screenChoice,
  wholeDeskChoice,
  windowChoice,
} from "@domicile-desktop/manganese-portal-dialog/source-choices";
import { CastClaimKind } from "@domicile-desktop/sdk/cast";
import type {
  CastSource,
  PortalKind,
  RecordMicrophone,
  ScreenCastBody,
  ShotRect,
} from "@domicile-desktop/sdk/portal";
import {
  PortalAnswer as Answer,
  CastSourceKind,
  SHELL_APP_ID,
  CastSource as Source,
} from "@domicile-desktop/sdk/portal";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { Field } from "@domicile-desktop/sdk-component-library/Field";
import { ModalDialog } from "@domicile-desktop/sdk-component-library/ModalDialog";
import { Select } from "@domicile-desktop/sdk-component-library/Select";
import { Switch } from "@domicile-desktop/sdk-component-library/Switch";
import { MicrophoneIcon } from "@phosphor-icons/react/dist/ssr/Microphone";
import { TimerIcon } from "@phosphor-icons/react/dist/ssr/Timer";
import { useState } from "react";
import { css } from "../styled-system/css";
import { flex } from "../styled-system/patterns";
import type { StoredMicrophone } from "./stored-microphone";
import { storedMicrophone, storeMicrophone } from "./stored-microphone";

/** The picker's value for no microphone; node names are the others. */
const NO_MICROPHONE = "domicile:no-microphone";

/** The picker's value for the default microphone. */
const DEFAULT_MICROPHONE = "domicile:default-microphone";

/** The picker's value for a recording that runs until it is stopped. */
const UNTIL_STOPPED = "domicile:until-stopped";

/** The times a recording may stop itself after, in seconds. */
const STOPS_AFTER = [
  { label: "After 30 seconds", seconds: 30 },
  { label: "After 1 minute", seconds: 60 },
  { label: "After 5 minutes", seconds: 300 },
  { label: "After 15 minutes", seconds: 900 },
  { label: "After 1 hour", seconds: 3600 },
] as const;

/** {@link ScreenCastDialog}, drawn for a {@link PortalKind.ScreenCast} request. */
export const ScreenCastPortalDialog = ({
  answer,
  apps,
  asker,
  browserWindows,
  claim,
  domicile,
  microphones,
  pageIcon,
  presence,
  request,
  screen,
  shownWindows,
}: PortalDialogProps<PortalKind.ScreenCast>) => (
  <ScreenCastDialog
    answer={answer}
    apps={apps}
    asker={asker}
    body={request.body}
    browserWindows={browserWindows}
    castTo={claim?.kind === CastClaimKind.Pick ? claim.to : undefined}
    castSilent={claim?.kind === CastClaimKind.Pick && claim.silent}
    microphones={microphones}
    pageIcon={pageIcon}
    presence={presence}
    previewWindow={domicile.capture.preview}
    record={request.appId === SHELL_APP_ID}
    screen={screen}
    shownWindows={shownWindows}
  />
);

type Props = SourceDialogProps & {
  /** Who asks, as the dialog names them. */
  asker: string;
  body: ScreenCastBody;
  /** The TV a cast that asked shows the pick on, titling the dialog for it. */
  castTo?: string | undefined;
  /** Whether that cast carries no sound. */
  castSilent?: boolean | undefined;
  /**
   * Whether the shell asks, for its own screen recording: the dialog then
   * records rather than shares, and names nobody.
   */
  record?: boolean | undefined;
  /**
   * The microphones a recording offers, the one picked last first. None, it
   * offers no microphone.
   */
  microphones?: readonly Microphone[] | undefined;
};

/** Something the dialog offers to share. */
type Offered = Choice & { source: CastSource };

/**
 * A source picker laid out as the screenshot picker is: the screens,
 * windows and browser windows an application may record in a list beside
 * the desk shot as it opened, which outlines each pick. A browser window is
 * its page alone, from the engine. Picks one, or several when the
 * application asks for more, or, when it may have a region, an area dragged
 * over the desk shot as the screenshot picker's is, or selected on the live
 * screen. Dismissing it cancels. For a cast to a TV, it is titled for the TV
 * rather than for who asks. For the shell's own screen recording, it offers
 * to record instead, with a microphone under the list.
 */
export const ScreenCastDialog = ({
  answer,
  apps,
  asker,
  body,
  browserWindows,
  castSilent = false,
  castTo,
  microphones = [],
  pageIcon,
  previewWindow,
  record = false,
  presence,
  screen,
  shownWindows,
}: Props) => {
  // Read once, as the desk was shot; a later move would not match it.
  const [shown] = useState(shownWindows);
  const { desk } = body;
  // All of the desk, as a region, when the application may have one.
  const whole: Offered[] =
    body.region && desk !== undefined
      ? [
          {
            ...wholeDeskChoice(desk),
            source: Source.Region({
              position: desk.desk.position,
              size: desk.desk.size,
            }),
          },
        ]
      : [];
  // The whole desk, first in the list, is picked as the dialog opens.
  const [picked, setPicked] = useState<readonly number[]>(
    whole.length > 0 ? [0] : [],
  );
  // An area of the desk shot dragged in place of the picks.
  const [dragged, setDragged] = useState<ShotRect | undefined>(undefined);
  // A part dragged over the window picked last, drawn alone as it is not on
  // screen, by the window's index.
  const [part, setPart] = useState<
    { index: number; area: ShotRect } | undefined
  >(undefined);
  const { dialog, picker, setPicking } = usePicking(presence);
  // The shell's own recording offers a microphone, the one picked last.
  const offersMicrophone = record && microphones.length > 0;
  // Kept as picked, and found among the microphones at each render: they
  // can be listed after the dialog opens.
  const [chosen, setMicrophone] = useState(storedMicrophone);
  const microphone = pickOf(chosen, microphones);
  // Not remembered, so a recording never stops early by surprise.
  const [seconds, setSeconds] = useState<number | undefined>(undefined);
  /** Answer `sources`, with what was picked for a recording. */
  const answerWith = (sources: readonly CastSource[]) => {
    if (offersMicrophone) {
      storeMicrophone(microphone);
    }
    answer(
      Answer.ScreenCast(
        sources,
        {
          microphone: offersMicrophone ? recorded(microphone) : undefined,
          seconds: record ? seconds : undefined,
        },
        castSilent,
      ),
    );
  };
  const screens: Offered[] = body.sources.flatMap((source) =>
    source.kind === CastSourceKind.Monitor
      ? [
          {
            ...screenChoice(
              source.name,
              source.description,
              body.desk?.monitors.find(({ name }) => name === source.name)
                ?.area,
            ),
            source,
          },
        ]
      : [],
  );
  const windows: Offered[] = [
    ...body.sources.flatMap((source) =>
      source.kind === CastSourceKind.Window
        ? [
            {
              ...windowChoice(
                source.id,
                source.title,
                source.appId === "" ? undefined : apps(source.appId),
                shownArea(body.desk, shown, ShownWindowKind.App, source.id),
              ),
              source,
            },
          ]
        : [],
    ),
    ...(body.browserWindows
      ? browserWindows.map(({ appId, id, title }) => ({
          ...browserChoice(
            id,
            title,
            pageIcon(id),
            shownArea(body.desk, shown, ShownWindowKind.Browser, id),
            appId === "" ? undefined : apps(appId),
          ),
          source: Source.BrowserWindow({ id, title }),
        }))
      : []),
  ];
  const offered = [...whole, ...screens, ...windows];
  return (
    <>
      {picker !== undefined && (
        <RegionPicker
          actions={[
            {
              label: action(castTo, record),
              pick: (region) => {
                answerWith([Source.Region(region)]);
              },
            },
          ]}
          back={() => {
            setPicking(false);
          }}
          cancel={() => {
            answer(Answer.Canceled());
          }}
          {...picker}
        />
      )}
      <ModalDialog
        closeButton={false}
        footer={
          <>
            {body.region ? (
              <Button
                onClick={() => {
                  setPicking(true);
                }}
                variant="ghost"
              >
                Select on screen
              </Button>
            ) : undefined}
            <Button
              onClick={() => {
                answer(Answer.Canceled());
              }}
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              disabled={picked.length === 0 && dragged === undefined}
              onClick={() => {
                answerWith(
                  desk !== undefined && dragged !== undefined
                    ? [Source.Region(onDesk(desk, dragged))]
                    : offered.flatMap(({ source }, index) =>
                        picked.includes(index)
                          ? [
                              part?.index === index
                                ? partOf(source, part.area)
                                : source,
                            ]
                          : [],
                      ),
                );
              }}
            >
              {action(castTo, record)}
            </Button>
          </>
        }
        onOpenChange={(open) => {
          if (!open) {
            answer(Answer.Canceled());
          }
        }}
        {...dialog}
        screen={screen}
        size="xl"
        title={
          heading(castTo, record) ??
          title(body.multiple, windows.length > 0, screens.length > 0)
        }
      >
        {castTo === undefined && !record && (
          <p className={askerStyles}>{`${asker} wants to record`}</p>
        )}
        <SourcePicker
          below={
            record ? (
              <div className={recordingStyles}>
                {offersMicrophone && (
                  <MicrophonePicker
                    microphones={microphones}
                    onChange={setMicrophone}
                    picked={microphone}
                  />
                )}
                <StopPicker onChange={setSeconds} picked={seconds} />
              </div>
            ) : undefined
          }
          caption={caption(offered, picked, dragged, part, body.region, record)}
          desk={desk}
          dragged={dragged}
          draggedPart={part?.area}
          label={record ? "What to record" : "What to share"}
          multiple={body.multiple}
          onDrag={
            body.region
              ? (area) => {
                  setDragged(area);
                  setPicked([]);
                  setPart(undefined);
                }
              : undefined
          }
          onDragPart={(area) => {
            const index = picked.at(-1);
            if (index !== undefined) {
              setPart({ area, index });
            }
          }}
          onPick={(indices) => {
            setPicked(indices);
            setDragged(undefined);
            setPart(undefined);
          }}
          picked={picked}
          previewWindow={previewWindow}
          sections={[
            { choices: whole, label: undefined },
            { choices: screens, label: "Screens" },
            { choices: windows, label: "Windows" },
          ]}
        />
      </ModalDialog>
    </>
  );
};

/**
 * Picks the microphone a recording records, if any, and whether it gets a
 * track of its own.
 */
const MicrophonePicker = ({
  microphones,
  onChange,
  picked,
}: {
  microphones: readonly Microphone[];
  onChange: (picked: StoredMicrophone | undefined) => void;
  picked: StoredMicrophone | undefined;
}) => {
  const fallback = microphones.find((listed) => listed.default);
  return (
    <div className={microphoneStyles}>
      <Field label="Microphone">
        <Select<string>
          onValueChange={(value) => {
            if (value === null) {
              throw new Error("the microphone picker unpicked its value");
            } else {
              onChange(
                value === NO_MICROPHONE
                  ? undefined
                  : {
                      node: value === DEFAULT_MICROPHONE ? undefined : value,
                      ownTrack: picked?.ownTrack ?? false,
                    },
              );
            }
          }}
          options={[
            { label: "No microphone", value: NO_MICROPHONE },
            {
              label: (
                <span>
                  Default microphone
                  {fallback === undefined ? undefined : (
                    <span className={mutedStyles}>
                      {` · ${fallback.description}`}
                    </span>
                  )}
                </span>
              ),
              textLabel: "Default microphone",
              value: DEFAULT_MICROPHONE,
            },
            ...microphones.map((listed) => ({
              label: listed.description,
              value: listed.node,
            })),
          ]}
          prefixIcon={<MicrophoneIcon />}
          value={pickerValue(picked)}
        />
      </Field>
      {picked === undefined ? undefined : (
        <div>
          <Switch
            checked={picked.ownTrack}
            label="Keep my voice on its own track"
            onCheckedChange={(ownTrack) => {
              onChange({ ...picked, ownTrack });
            }}
          />
          <p className={hintStyles}>
            For editing. Most players play only the first track.
          </p>
        </div>
      )}
    </div>
  );
};

/** Picks how long a recording records before it stops itself, if at all. */
const StopPicker = ({
  onChange,
  picked,
}: {
  onChange: (seconds: number | undefined) => void;
  picked: number | undefined;
}) => (
  <Field label="Stop recording">
    <Select<string>
      onValueChange={(value) => {
        if (value === null) {
          throw new Error("the stop picker unpicked its value");
        } else {
          onChange(value === UNTIL_STOPPED ? undefined : Number(value));
        }
      }}
      options={[
        { label: "When I stop it", value: UNTIL_STOPPED },
        ...STOPS_AFTER.map((stop) => ({
          label: stop.label,
          value: String(stop.seconds),
        })),
      ]}
      prefixIcon={<TimerIcon />}
      value={picked === undefined ? UNTIL_STOPPED : String(picked)}
    />
  </Field>
);

/** `picked` as the picker's value. */
const pickerValue = (picked: StoredMicrophone | undefined): string =>
  picked === undefined ? NO_MICROPHONE : (picked.node ?? DEFAULT_MICROPHONE);

/**
 * The microphone `stored` names, among `microphones`. One no longer listed,
 * such as a headset since unplugged, is the default microphone.
 */
const pickOf = (
  stored: StoredMicrophone | undefined,
  microphones: readonly Microphone[],
): StoredMicrophone | undefined => {
  if (stored === undefined) {
    return undefined;
  } else {
    return microphones.some((listed) => listed.node === stored.node)
      ? stored
      : { ownTrack: stored.ownTrack };
  }
};

/** `picked` as a recording records it, or `undefined` for none. */
const recorded = (
  picked: StoredMicrophone | undefined,
): RecordMicrophone | undefined =>
  picked === undefined
    ? undefined
    : { node: picked.node, ownTrack: picked.ownTrack };

const recordingStyles = flex({
  borderTop: "1px solid {colors.border}",
  direction: "column",
  gap: 3,
  paddingBlockStart: 3,
});

const microphoneStyles = flex({ direction: "column", gap: 3 });

const mutedStyles = css({ color: "muted" });

const hintStyles = css({
  color: "muted",
  fontSize: "xs",
  margin: 0,
  paddingInlineStart: 11,
});

const askerStyles = css({ color: "muted", fontSize: "sm", margin: 0 });

/** The confirm button's label: a cast to a TV, a recording or a share. */
const action = (castTo: string | undefined, record: boolean): string => {
  if (castTo !== undefined) {
    return "Cast";
  }
  return record ? "Record" : "Share";
};

/** The title of a cast to a TV or a recording; others are titled by asker. */
const heading = (
  castTo: string | undefined,
  record: boolean,
): string | undefined => {
  if (castTo !== undefined) {
    return `Cast to ${castTo}`;
  }
  return record ? "Record your screen" : undefined;
};

/** The dialog's title for what it offers. */
const title = (
  multiple: boolean,
  windows: boolean,
  monitors: boolean,
): string => {
  if (windows && monitors) {
    return "Share your screen";
  } else if (monitors) {
    return multiple ? "Share screens" : "Share a screen";
  } else {
    return multiple ? "Share windows" : "Share a window";
  }
};

/** `source`, or `area` of it when it is a window. */
const partOf = (source: CastSource, area: ShotRect): CastSource => {
  switch (source.kind) {
    case CastSourceKind.Window:
    case CastSourceKind.BrowserWindow:
      return { ...source, area };
    case CastSourceKind.Monitor:
    case CastSourceKind.Region:
      return source;
  }
};

/**
 * What the desk says of the sources `picked` from `offered`, of the area
 * `dragged` or of a window's `part`, and whether a `region` may be dragged.
 * Said of a recording when `record` is set.
 */
const caption = (
  offered: readonly Offered[],
  picked: readonly number[],
  dragged: ShotRect | undefined,
  part: { index: number; area: ShotRect } | undefined,
  region: boolean,
  record: boolean,
): string => {
  const [verb, done] = record ? ["record", "Recorded"] : ["share", "Shared"];
  if (dragged !== undefined) {
    return `${done} live, as it changes.`;
  } else if (picked.length === 0) {
    return region
      ? `Pick what to ${verb}, or drag over the desk for an area.`
      : `Pick what to ${verb}.`;
  } else if (part !== undefined) {
    return `A part of the window, ${done.toLowerCase()} as it draws itself.`;
  } else if (picked.some((index) => offered[index]?.area === undefined)) {
    return `Not on screen: ${done.toLowerCase()} as it draws itself. Drag over it to pick a part.`;
  } else {
    return `${done} live, as it changes.`;
  }
};
