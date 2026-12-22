import { onFrame } from "@domicile-desktop/manganese-portal-dialog/on-frame";
import { usePicking } from "@domicile-desktop/manganese-portal-dialog/picking";
import type { PortalDialogProps } from "@domicile-desktop/manganese-portal-dialog/portal-dialog-props";
import type { Region } from "@domicile-desktop/manganese-portal-dialog/RegionPicker";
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
import { useWindowPreview } from "@domicile-desktop/manganese-portal-dialog/useWindowPreview";
import { logger } from "@domicile-desktop/sdk/logger";
import type {
  FrozenDesk,
  PortalAnswer,
  PortalKind,
  ShotRect,
} from "@domicile-desktop/sdk/portal";
import {
  PortalAnswer as Answer,
  SHELL_APP_ID,
} from "@domicile-desktop/sdk/portal";
import { PreviewedWindow } from "@domicile-desktop/sdk/previewed-window";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { ModalDialog } from "@domicile-desktop/sdk-component-library/ModalDialog";
import { PanelNote } from "@domicile-desktop/sdk-component-library/PanelNote";
import { useEffect, useRef, useState } from "react";
import { css } from "../styled-system/css";
import { MarkupEditor } from "./markup/MarkupEditor";
import { MarkupLayer } from "./markup/MarkupLayer";
import { MarkupTools } from "./markup/MarkupTools";
import type { DrawMarkedUp } from "./markup/marked-up";
import { markedUp } from "./markup/marked-up";
import { Tool } from "./markup/marks";
import type { Pictured } from "./markup/pictured";
import { pngSize } from "./markup/png-size";
import type { Markup } from "./markup/useMarkup";
import { useMarkup } from "./markup/useMarkup";

const log = logger("screenshots");

/** {@link ScreenshotDialog}, drawn for a {@link PortalKind.Screenshot} request. */
export const ScreenshotPortalDialog = ({
  answer,
  apps,
  asker,
  browserWindows,
  domicile,
  pageIcon,
  presence,
  request,
  screen,
  shownWindows,
}: PortalDialogProps<PortalKind.Screenshot>) => (
  <ScreenshotDialog
    answer={answer}
    apps={apps}
    asker={request.appId === SHELL_APP_ID ? undefined : asker}
    body={request.body}
    browserWindows={browserWindows}
    pageIcon={pageIcon}
    presence={presence}
    previewWindow={domicile.capture.preview}
    screen={screen}
    shownWindows={shownWindows}
  />
);

type Props = SourceDialogProps & {
  /** Who asks, as the dialog names them; absent when the shell itself asks. */
  asker: string | undefined;
  body: FrozenDesk;
  drawMarkedUp?: DrawMarkedUp | undefined;
};

/** What saving a choice keeps. */
enum PickKind {
  Area,
  Window,
  BrowserWindow,
}

const Pick = {
  /** An area of the frozen desk. */
  Area: (area: ShotRect) => ({ area, kind: PickKind.Area as const }),
  /**
   * A browser window from the engine's capture of its page, without what is
   * over it. A hidden one draws while it is captured.
   */
  BrowserWindow: (id: string, part?: ShotRect | undefined) => ({
    id,
    kind: PickKind.BrowserWindow as const,
    part,
  }),
  /**
   * A window from its own last frame, without what is over it, or `part` of
   * it, in the frame's pixels.
   */
  Window: (id: string, part?: ShotRect | undefined) => ({
    id,
    kind: PickKind.Window as const,
    part,
  }),
};

type Pick = ReturnType<(typeof Pick)[keyof typeof Pick]>;

/** Something the dialog offers to save, and what saving it keeps. */
type Picked = Choice & { pick: Pick };

/**
 * Picks what to save of a frozen desk: all of it, a screen or a window from
 * a list beside the desk, or an area dragged over the desk or selected on
 * screen over the frozen desk. The desk outlines the pick, with its size. A
 * window is saved from its own frame, so what is over it, such as a
 * notification, is left out. Copy, or Ctrl+C, copies the pick to the
 * clipboard instead of saving it. Dismissing it cancels.
 *
 * Mark up shows the pick alone to draw on; an area selected on screen is
 * drawn on where it is. A pick with marks is saved as the dialog draws it,
 * also back to picking until another is picked.
 */
export const ScreenshotDialog = ({
  answer,
  apps,
  asker,
  body,
  browserWindows,
  drawMarkedUp = markedUp,
  pageIcon,
  presence,
  previewWindow,
  screen,
  shownWindows,
}: Props) => {
  // Read once, as the desk froze; a later move would not match the frame.
  const [shown] = useState(shownWindows);
  // Answered already: a marked-up shot still drawing when the user cancels
  // must not answer again.
  const answered = useRef(false);
  const reply = (given: PortalAnswer) => {
    if (!answered.current) {
      answered.current = true;
      answer(given);
    }
  };
  const whole: Picked = {
    ...wholeDeskChoice(body),
    pick: Pick.Area({ height: body.height, width: body.width, x: 0, y: 0 }),
  };
  const screens: Picked[] = body.monitors.map(
    ({ area, description, name }) => ({
      ...screenChoice(name, description, area),
      pick: Pick.Area(area),
    }),
  );
  const windows: Picked[] = [
    ...body.windows.map(({ appId, id, title }) => ({
      ...windowChoice(
        id,
        title,
        appId === "" ? undefined : apps(appId),
        shownArea(body, shown, ShownWindowKind.App, id),
      ),
      pick: Pick.Window(id),
    })),
    ...browserWindows.map(({ appId, id, title }) => ({
      ...browserChoice(
        id,
        title,
        pageIcon(id),
        shownArea(body, shown, ShownWindowKind.Browser, id),
        appId === "" ? undefined : apps(appId),
      ),
      pick: Pick.BrowserWindow(id),
    })),
  ];
  const choices = [whole, ...screens, ...windows];
  // The id of the choice picked, or the area dragged.
  const [picked, setPicked] = useState<string | ShotRect>(whole.id);
  // Nothing once a window picked closes.
  const choice = choices.find(({ id }) => id === picked);
  // A part dragged over the window picked, drawn alone as it is not on
  // screen.
  const [part, setPart] = useState<ShotRect | undefined>(undefined);
  const pick =
    typeof picked === "string" ? partOf(choice?.pick, part) : Pick.Area(picked);
  // Whether the area is being selected on screen, over the frozen desk.
  const { dialog, picker, setPicking } = usePicking(presence);
  // The pick being marked up in the dialog, and the marks on it. A window
  // that closes goes back to picking.
  const [markedUpPick, setMarking] = useState<Pick | undefined>(undefined);
  const marking = samePick(pick, markedUpPick) ? markedUpPick : undefined;
  // The pick last marked up, whose marks stay until another is.
  const [lastMarked, setLastMarked] = useState<Pick | undefined>(undefined);
  const inDialog = useMarkup(Tool.Arrow, dialog.open && marking !== undefined);
  // The marks on the frozen desk, drawn over areas selected on screen.
  const onScreen = useMarkup(undefined, picker !== undefined);
  // What the dialog's marks are on: the pick marked up, or, back to picking,
  // the same pick still.
  const drawnOn =
    marking ?? (samePick(pick, lastMarked) ? lastMarked : undefined);
  // The width a window picked shows at on the desk, in frame pixels, or
  // `undefined` off screen.
  const shownWidthOf = (on: Pick): number | undefined =>
    on.kind === PickKind.Area
      ? undefined
      : shownArea(
          body,
          shown,
          on.kind === PickKind.Window
            ? ShownWindowKind.App
            : ShownWindowKind.Browser,
          on.id,
        )?.width;
  const [failed, setFailed] = useState(false);
  // A marked-up shot is drawing; nothing else is taken meanwhile.
  const [drawing, setDrawing] = useState(false);
  const preview = useWindowPreview(
    drawnOn === undefined ? undefined : previewedOf(drawnOn),
    previewWindow,
  );
  const pictured =
    drawnOn === undefined
      ? undefined
      : picturedOf(drawnOn, body, preview, shownWidthOf(drawnOn));
  // Saves `kept` of `pictured`, copying it when `copy` is set: as it is
  // without marks, else drawn with them.
  const take = (
    kept: PortalAnswer,
    drawn: { markup: Markup; pictured: Pictured | undefined },
    copy: boolean,
  ) => {
    const { marks } = drawn.markup.marking;
    if (drawing) {
      // The shot drawing answers.
    } else if (marks.length === 0 || drawn.pictured === undefined) {
      reply(kept);
    } else {
      setFailed(false);
      setDrawing(true);
      drawMarkedUp(drawn.pictured.picture, drawn.pictured.crop, marks)
        .then((png) => {
          reply(Answer.ScreenshotMarkedUp(png, copy));
        })
        .catch((error: unknown) => {
          log.error("a marked-up screenshot could not be drawn", error);
          setPicking(false);
          setDrawing(false);
          setFailed(true);
        });
    }
  };
  const takePick = (copy: boolean) => {
    if (pick !== undefined) {
      take(answerOf(pick, copy), { markup: inDialog, pictured }, copy);
    }
  };
  useEffect(() => {
    const copy = (event: KeyboardEvent) => {
      if (dialog.open && isCopy(event)) {
        event.preventDefault();
        takePick(true);
      }
    };
    document.addEventListener("keydown", copy);
    return () => {
      document.removeEventListener("keydown", copy);
    };
  });
  return (
    <>
      {picker !== undefined && (
        <RegionPicker
          actions={[
            {
              label: "Copy",
              pick: (region) => {
                const area = onFrameOf(body, region);
                take(
                  Answer.Screenshot(area, true),
                  { markup: onScreen, pictured: onDesk(body, area) },
                  true,
                );
              },
              shortcut: isCopy,
            },
            {
              label: "Save",
              pick: (region) => {
                const area = onFrameOf(body, region);
                take(
                  Answer.Screenshot(area, false),
                  { markup: onScreen, pictured: onDesk(body, area) },
                  false,
                );
              },
            },
          ]}
          back={() => {
            setPicking(false);
          }}
          cancel={() => {
            reply(Answer.Canceled());
          }}
          frozen={body}
          markup={{
            layer: (region) => {
              // All of the area, as it fills the layer, though only what is
              // on the desk is kept.
              const { crop, density, picture, size } = onDesk(
                body,
                frameBoxOf(body, region),
              );
              return (
                <MarkupLayer
                  color={onScreen.color}
                  crop={crop}
                  density={density}
                  marks={onScreen.marking.marks}
                  onMark={onScreen.mark}
                  picture={picture}
                  size={size}
                  tool={onScreen.tool}
                />
              );
            },
            tools: <MarkupTools {...onScreen} />,
          }}
          {...picker}
        />
      )}
      <ModalDialog
        closeButton={false}
        footer={
          <>
            {marking === undefined ? (
              <>
                <Button
                  onClick={() => {
                    setPicking(true);
                  }}
                  variant="ghost"
                >
                  Select on screen
                </Button>
                <Button
                  onClick={() => {
                    reply(Answer.Canceled());
                  }}
                  variant="outline"
                >
                  Cancel
                </Button>
                <Button
                  disabled={pick === undefined}
                  onClick={() => {
                    if (marking === undefined && !samePick(pick, lastMarked)) {
                      inDialog.clear();
                    }
                    setLastMarked(pick);
                    setMarking(pick);
                  }}
                  variant="outline"
                >
                  Mark up
                </Button>
              </>
            ) : (
              <>
                <Button
                  onClick={() => {
                    setMarking(undefined);
                  }}
                  variant="ghost"
                >
                  Back to picking
                </Button>
                <Button
                  onClick={() => {
                    reply(Answer.Canceled());
                  }}
                  variant="outline"
                >
                  Cancel
                </Button>
              </>
            )}
            <Button
              disabled={pick === undefined}
              onClick={() => {
                takePick(true);
              }}
              variant="outline"
            >
              Copy
            </Button>
            <Button
              disabled={pick === undefined}
              onClick={() => {
                takePick(false);
              }}
            >
              Save
            </Button>
          </>
        }
        onOpenChange={(open) => {
          if (!open) {
            reply(Answer.Canceled());
          }
        }}
        {...dialog}
        screen={screen}
        size="xl"
        title={marking === undefined ? "Take a screenshot" : "Mark up"}
        // What to save could be on any screen.
        wide
      >
        {asker !== undefined && (
          <p className={askerStyles}>{`${asker} asks`}</p>
        )}
        {failed && (
          <PanelNote tone="warning">
            The marked-up screenshot could not be made. Try again, or save it
            without marks.
          </PanelNote>
        )}
        {marking === undefined ? (
          <SourcePicker
            caption={caption(
              choice !== undefined && choice.area === undefined,
              choice === undefined ? undefined : part,
            )}
            desk={body}
            dragged={typeof picked === "string" ? undefined : picked}
            draggedPart={part}
            label="What to save"
            multiple={false}
            onDrag={(area) => {
              setPicked(area);
              setPart(undefined);
            }}
            onDragPart={setPart}
            onPick={([id]) => {
              if (id === undefined) {
                throw new Error("a screenshot pick of nothing");
              } else {
                setPicked(id);
                setPart(undefined);
              }
            }}
            picked={choice === undefined ? [] : [choice.id]}
            previewWindow={previewWindow}
            sections={[
              { choices: [whole], label: undefined },
              { choices: screens, label: "Screens" },
              { choices: windows, label: "Windows" },
            ]}
          />
        ) : (
          <MarkupEditor
            markup={inDialog}
            pictured={pictured}
            undrawn={preview?.isErr() === true}
          />
        )}
      </ModalDialog>
    </>
  );
};

const askerStyles = css({ color: "muted", fontSize: "sm", margin: 0 });

/** `pick`, or `part` of it when it is a window and a part is dragged. */
const partOf = (
  pick: Pick | undefined,
  part: ShotRect | undefined,
): Pick | undefined => {
  switch (pick?.kind) {
    case undefined:
      return undefined;
    case PickKind.Area:
      return pick;
    case PickKind.Window:
      return Pick.Window(pick.id, part);
    case PickKind.BrowserWindow:
      return Pick.BrowserWindow(pick.id, part);
  }
};

/** Under the desk, for a window `hidden` from it, with a `part` of it. */
const caption = (hidden: boolean, part: ShotRect | undefined): string => {
  if (part !== undefined) {
    return "A part of the window, as it last drew itself.";
  } else if (hidden) {
    return "Not on screen: saved as it last drew itself. Drag over it to pick a part.";
  } else {
    return "Drag over the desk to pick an area.";
  }
};

/** The answer that saves `pick`, and copies it too when `copy` is set. */
const answerOf = (pick: Pick, copy: boolean): PortalAnswer => {
  switch (pick.kind) {
    case PickKind.Area:
      return Answer.Screenshot(pick.area, copy);
    case PickKind.Window:
      return Answer.ScreenshotWindow(pick.id, copy, pick.part);
    case PickKind.BrowserWindow:
      return Answer.ScreenshotBrowserWindow(pick.id, copy, pick.part);
  }
};

/** `region` of the page in `desk`'s frame pixels; it must be on the desk. */
const onFrameOf = (desk: FrozenDesk, region: Region): ShotRect => {
  const area = onFrame(desk, {
    height: region.size[1],
    width: region.size[0],
    x: region.position[0],
    y: region.position[1],
  });
  if (area === undefined) {
    throw new Error("an area selected off the desk");
  } else {
    return area;
  }
};

/** `region` of the page in `desk`'s frame pixels, though it runs off it. */
const frameBoxOf = (desk: FrozenDesk, region: Region): ShotRect => {
  const scale = densityOf(desk);
  return {
    height: region.size[1] * scale,
    width: region.size[0] * scale,
    x: (region.position[0] - desk.desk.position[0]) * scale,
    y: (region.position[1] - desk.desk.position[1]) * scale,
  };
};

/** Whether `event` is Ctrl+C, with no other modifier. */
const isCopy = (event: KeyboardEvent): boolean =>
  event.ctrlKey &&
  !event.altKey &&
  !event.metaKey &&
  !event.shiftKey &&
  event.key.toLowerCase() === "c";

/** The window `pick` is, to draw alone, or `undefined` for an area. */
const previewedOf = (pick: Pick): PreviewedWindow | undefined => {
  switch (pick.kind) {
    case PickKind.Area:
      return undefined;
    case PickKind.Window:
      return PreviewedWindow.App(pick.id);
    case PickKind.BrowserWindow:
      return PreviewedWindow.Browser(pick.id);
  }
};

/**
 * What marking `pick` up draws on: an area of the frozen desk, or a window's
 * own frame once `preview` has drawn it. `undefined` while it draws or when
 * it could not.
 */
const picturedOf = (
  pick: Pick,
  desk: FrozenDesk,
  preview: ReturnType<typeof useWindowPreview>,
  shownWidth: number | undefined,
): Pictured | undefined => {
  switch (pick.kind) {
    case PickKind.Area:
      return onDesk(desk, pick.area);
    case PickKind.Window:
    case PickKind.BrowserWindow:
      return preview?.match({
        Err: () => undefined,
        Ok: (frame) => {
          const size = pngSize(frame);
          return {
            crop: pick.part ?? { ...size, x: 0, y: 0 },
            // The window's own frame pixels to its logical pixel, as it shows
            // on the desk; the desk's off screen.
            density:
              shownWidth === undefined || shownWidth === 0
                ? densityOf(desk)
                : (size.width * densityOf(desk)) / shownWidth,
            picture: frame,
            size,
          };
        },
      });
  }
};

/** `area` of `desk`'s frame. */
const onDesk = (desk: FrozenDesk, area: ShotRect): Pictured => ({
  crop: area,
  density: densityOf(desk),
  picture: desk.frame,
  size: { height: desk.height, width: desk.width },
});

/** `desk`'s frame pixels to its logical pixel. */
const densityOf = (desk: FrozenDesk): number => desk.width / desk.desk.size[0];

/** Whether `a` and `b` keep the same thing, so marks on one fit the other. */
const samePick = (a: Pick | undefined, b: Pick | undefined): boolean =>
  JSON.stringify(a) === JSON.stringify(b);
