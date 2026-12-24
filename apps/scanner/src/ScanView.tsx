import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { Input } from "@domicile-desktop/sdk-component-library/Input";
import { Select } from "@domicile-desktop/sdk-component-library/Select";
import { useCallback, useMemo, useRef, useState } from "react";

import { css } from "../styled-system/css";
import { flex, grid } from "../styled-system/patterns";
import { AddFilm } from "./AddFilm";
import type { Point } from "./boxes";
import { spotIn } from "./boxes";
import { ColorCard } from "./ColorCard";
import { scanCommand } from "./command";
import { deviceTitle } from "./device";
import { pagesOf } from "./documents";
import { glassOf, sourcesOf } from "./driver";
import { ExactArea } from "./ExactArea";
import { FailureNotice } from "./FailureNotice";
import { FeederBed } from "./FeederBed";
import type { Film } from "./films";
import { Glass } from "./Glass";
import { Inspector } from "./Inspector";
import type { Picking } from "./LevelsControl";
import { LevelsControl } from "./LevelsControl";
import { bytesText, scanBytes, sizeText } from "./measure";
import { Section } from "./option-row";
import type { ScanButtonSetting } from "./options";
import { optionRows } from "./options";
import { PresetList } from "./PresetList";
import type { PageFiles } from "./page-files";
import { plural } from "./plural";
import type { Preset } from "./presets";
import { DOCUMENT_PRESET, PRESETS } from "./presets";
import { ScannedStrip } from "./ScannedStrip";
import type { KeepUnsaved } from "./save-options";
import { saveRows } from "./save-options";
import type { Device, ScannerOption, ScannerService } from "./scanner-service";
import { spotColor } from "./spot-color";
import type { Color } from "./tone-picker";
import { pickedLevels } from "./tone-picker";
import { AddingFilm, useAddFilm } from "./useAddFilm";
import type { Arrange } from "./useArrange";
import { useColorCard } from "./useColorCard";
import { findHeading, useKeptFocus } from "./useKeptFocus";
import { usePreviewPictures } from "./usePreviewPictures";
import { useProfiles } from "./useProfiles";
import type { Busy, ScanSession } from "./useScanSession";
import { BusyKind } from "./useScanSession";

/** A paper-sized glass, drawn for a scanner that does not say its size. */
const SOME_GLASS = { height: 297, width: 216 };

type Props = {
  device: Device;
  session: ScanSession;
  service: ScannerService;
  files: PageFiles;
  /** Reads a spot's color, from a picture's bytes. */
  readColor: (bytes: Uint8Array, spot: Point) => Promise<Color>;
  /** Asks for a color profile: its path, or `undefined` if canceled. */
  chooseProfile: () => Promise<string | undefined>;
  /** Asks for a color card's data file, likewise. */
  chooseCardData: () => Promise<string | undefined>;
  copy: (text: string) => Promise<void>;
  /** The film stocks the user saved. */
  films: readonly Film[];
  onFilms: (films: Film[]) => void;
  ownPresets: readonly Preset[];
  onOwnPresets: (presets: Preset[]) => void;
  /** The pages scanned so far. */
  arrange: Arrange;
  /** What the scanner's own button scans. */
  button: ScanButtonSetting;
  keepUnsaved: KeepUnsaved;
  /** Leaves for the pages scanned. */
  onArrange: () => void;
  onOtherScanner: () => void;
  onScan: () => void;
};

/** Ready to scan: what to scan, the glass, and how to scan it. */
export const ScanView = ({
  arrange,
  button,
  chooseCardData,
  chooseProfile,
  copy,
  device,
  files,
  keepUnsaved,
  films,
  onArrange,
  onFilms,
  onOtherScanner,
  onOwnPresets,
  onScan,
  ownPresets,
  readColor,
  service,
  session,
}: Props) => {
  const { boxes, busy, fail, options, preview, selected, settings } = session;
  useKeptFocus([session.changed], findHeading);
  const [zoomed, setZoomed] = useState(false);
  const [picking, setPicking] = useState<Picking>();
  const [copied, setCopied] = useState(false);
  const pictures = usePreviewPictures({
    boxes,
    onFailure: useCallback(
      (error: unknown) => {
        fail(error, "Can't show the preview");
      },
      [fail],
    ),
    preview,
    service,
    settings,
  });
  const glass = glassOf(options) ?? preview?.glass ?? SOME_GLASS;
  const idle = busy.kind === BusyKind.Idle;
  const turning = busy.kind === BusyKind.Turning;
  const underWay =
    busy.kind === BusyKind.Previewing || busy.kind === BusyKind.Scanning;
  const fed = settings.source === "feeder";
  const presets = useMemo(
    () => [...presetsFor(options), ...ownPresets],
    [options, ownPresets],
  );
  const reader =
    preview === undefined
      ? undefined
      : { files, preview, readColor, service, settings };
  const film = useAddFilm({
    change: session.change,
    onFilm: (added) => {
      onFilms([...films, added]);
    },
    reader,
    selected,
    settings,
  });
  const profiles = useProfiles(service, fail);
  const [matching, setMatching] = useState(false);
  const card = useColorCard({
    chooseCardData,
    onFailure: fail,
    onMade: (profile) => {
      profiles.look();
      setMatching(false);
      session.change({ profile });
    },
    scanCard: session.scanCard,
    service,
  });
  const rows = [
    ...optionRows({
      addFilm: film.start,
      button,
      change: session.change,
      chooseProfile: () => {
        chooseProfile().then(
          (profile) => {
            if (profile !== undefined) {
              session.change({ profile });
            }
          },
          (error: unknown) => {
            fail(error, "Can't open the color profile");
          },
        );
      },
      films,
      matchCard: () => {
        session.dismiss();
        setMatching(true);
      },
      options,
      press: session.press,
      profiles: profiles.paths,
      removeFilm: ({ id }) => {
        onFilms(films.filter((other) => other.id !== id));
      },
      setDriver: session.setDriver,
      setDriverAutomatic: session.setDriverAutomatic,
      settings,
    }),
    ...saveRows(
      settings.save,
      (save) => {
        session.change({ save: { ...settings.save, ...save } });
      },
      keepUnsaved,
    ),
  ];

  /** Sets the levels by the point clicked, if it is on the selected box. */
  const pick = async ({ channel, tone }: Picking, point: Point) => {
    const spot = selected === undefined ? undefined : spotIn(selected, point);
    if (reader !== undefined && selected !== undefined && spot !== undefined) {
      setPicking(undefined);
      session.change({
        levels: pickedLevels(
          settings.levels,
          channel,
          tone,
          await spotColor(reader, selected, spot),
        ),
      });
    }
  };

  /** What a click on the glass does, or `undefined` to draw boxes. */
  const clicked = (): ((point: Point) => Promise<void>) | undefined => {
    if (
      film.adding === AddingFilm.Clicking &&
      settings.source === "film" &&
      reader !== undefined
    ) {
      return film.click;
    } else if (picking === undefined) {
      return undefined;
    } else {
      return (point) => pick(picking, point);
    }
  };
  const click = clicked();

  return (
    <div className={layoutStyles}>
      <nav aria-label="Presets" className={sideStyles}>
        <Select
          aria-label="Scanner"
          disabled={!idle}
          onValueChange={(value) => {
            if (value === OTHER) {
              onOtherScanner();
            }
          }}
          options={[
            { label: deviceTitle(device), value: device.name },
            { label: "Other scanner…", value: OTHER },
          ]}
          value={device.name}
        />
        <PresetList
          chosen={session.preset}
          onChoose={session.choose}
          onRemove={(preset) => {
            onOwnPresets(ownPresets.filter(({ id }) => id !== preset.id));
            if (preset.id === session.preset.id) {
              session.choose(DOCUMENT_PRESET);
            }
          }}
          presets={presets}
        />
      </nav>
      <main className={mainStyles}>
        <header className={headStyles}>
          <h1 className={titleStyles} tabIndex={-1}>
            {session.preset.name}
          </h1>
          {session.changed && (
            <SavePreset
              onReset={() => {
                session.choose(session.preset);
              }}
              onSave={(name) => {
                onOwnPresets([...ownPresets, session.makePreset(name)]);
              }}
            />
          )}
        </header>
        {session.failure !== undefined && !matching && (
          <FailureNotice
            failure={session.failure}
            onDismiss={session.dismiss}
          />
        )}
        {film.adding !== undefined && settings.source === "film" && (
          <AddFilm
            adding={film.adding}
            onCancel={film.stop}
            onSave={film.save}
            previewed={preview !== undefined}
          />
        )}
        {fed ? (
          <FeederBed turning={turning} />
        ) : (
          <Glass
            boxes={boxes}
            files={files}
            glass={glass}
            lamp={underWay ? (busy.percent ?? 0) : undefined}
            onDraw={session.draw}
            onPick={
              click === undefined
                ? undefined
                : (point) => {
                    click(point).catch((error: unknown) => {
                      fail(error, "Can't read that spot");
                    });
                  }
            }
            onSelect={session.select}
            pictures={pictures}
            preview={preview}
            selected={selected}
            zoom={zoomed ? 2 : 1}
          />
        )}
        <div className={footStyles}>
          <span className={statusStyles} role="status">
            {statusText(session)}
          </span>
          {!fed && (
            <>
              <Button
                disabled={!idle || preview === undefined}
                onClick={session.findAgain}
                size="sm"
                variant="ghost"
              >
                Find edges
              </Button>
              <Button
                onClick={() => {
                  setZoomed(!zoomed);
                }}
                size="sm"
                variant="ghost"
              >
                {zoomed ? "Zoom out" : "Zoom in"}
              </Button>
            </>
          )}
        </div>
        <ScannedStrip
          arrange={arrange}
          disabled={!idle}
          onArrange={onArrange}
        />
      </main>
      <aside aria-label="Scan settings" className={asideStyles} inert={!idle}>
        <Inspector
          advanced={{
            copied,
            onCopyCommand: () => {
              copy(scanCommand(device.name, options)).then(
                () => {
                  setCopied(true);
                },
                (error: unknown) => {
                  fail(error, "Can't copy the command");
                },
              );
            },
          }}
          area={
            <ExactArea
              box={selected}
              dpi={settings.dpi}
              glass={glass}
              onChange={(box) => {
                session.draw(
                  boxes.map((other) => (other.id === box.id ? box : other)),
                );
              }}
              units={settings.units}
            />
          }
          levels={
            <LevelsControl
              histogram={
                selected === undefined
                  ? undefined
                  : pictures.get(selected.id)?.histogram
              }
              levels={settings.levels}
              onChange={(levels) => {
                session.change({ levels });
              }}
              onPicking={setPicking}
              picking={picking}
            />
          }
          rows={rows}
          sections={[Section.Scan, Section.Look]}
        />
      </aside>
      <footer className={actionsStyles}>
        {idle ? (
          <Button
            disabled={fed}
            onClick={session.takePreview}
            size="lg"
            variant="outline"
          >
            Preview
          </Button>
        ) : (
          <Button onClick={session.cancel} size="lg" variant="outline">
            Stop
          </Button>
        )}
        <Button
          disabled={!idle && !turning}
          focusableWhenDisabled
          onClick={turning ? session.resume : onScan}
          size="lg"
          variant="accent"
        >
          {scanLabel(busy, {
            boxes: boxes.length,
            fed,
            pageCount: pagesOf(arrange.documents).length,
          })}
        </Button>
      </footer>
      <ColorCard
        card={card}
        failure={session.failure}
        files={files}
        onClose={() => {
          session.cancel();
          card.leave();
          setMatching(false);
        }}
        onDismiss={session.dismiss}
        open={matching}
        suggestedName={`${deviceTitle(device)}, color card`}
      />
    </div>
  );
};

/** The presets this scanner can use: film needs its light. */
const presetsFor = (options: readonly ScannerOption[]): Preset[] => {
  const film = sourcesOf(options).some(({ source }) => source === "film");
  return PRESETS.filter(({ settings }) => film || settings.source !== "film");
};

const statusText = ({
  boxes,
  busy,
  selected,
  settings,
}: ScanSession): string => {
  switch (busy.kind) {
    case BusyKind.Previewing: {
      return "Taking a preview…";
    }
    case BusyKind.Scanning: {
      const page =
        settings.source === "feeder" ? ` page ${String(busy.pages + 1)}` : "";
      return `Scanning${page} at ${String(settings.dpi)} dpi…`;
    }
    case BusyKind.Waiting: {
      return `Next page in ${plural(busy.seconds, "second")}. Change it now, or press Stop.`;
    }
    case BusyKind.Turning: {
      return "The fronts are done";
    }
    case BusyKind.Idle: {
      if (settings.source === "feeder") {
        return "Every page in the feeder";
      } else if (selected === undefined) {
        return "Pages and photos are found by themselves";
      } else {
        const size =
          boxes.length > 1
            ? plural(boxes.length, "box", "boxes")
            : sizeText(selected, settings.units, settings.dpi);
        return `${size}, ${bytesText(scanBytes(boxes, settings))} before saving`;
      }
    }
  }
};

const scanLabel = (
  busy: Busy,
  { boxes, fed, pageCount }: { boxes: number; fed: boolean; pageCount: number },
): string => {
  if (busy.kind === BusyKind.Scanning) {
    return "Scanning…";
  } else if (busy.kind === BusyKind.Turning) {
    return "Scan backs";
  } else if (fed) {
    return "Scan all";
  } else if (boxes > 1) {
    return `Scan ${String(boxes)}`;
  } else {
    return pageCount > 0 ? "Scan next" : "Scan";
  }
};

type SaveProps = { onReset: () => void; onSave: (name: string) => void };

/** Keeps changed settings as a preset, or puts them back. */
const SavePreset = ({ onReset, onSave }: SaveProps) => {
  const [name, setName] = useState<string>();
  const save = useRef<HTMLButtonElement>(null);
  useKeptFocus([name === undefined], () => save.current);
  return name === undefined ? (
    <div className={saveStyles}>
      <Button onClick={onReset} size="sm" variant="ghost">
        Reset
      </Button>
      <Button
        onClick={() => {
          setName("");
        }}
        ref={save}
        size="sm"
        variant="outline"
      >
        Save as preset
      </Button>
    </div>
  ) : (
    <form
      className={saveStyles}
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() !== "") {
          onSave(name.trim());
        }
      }}
    >
      <Input
        aria-label="Preset name"
        autoFocus
        onChange={(event) => {
          setName(event.target.value);
        }}
        placeholder="Preset name"
        size="sm"
        value={name}
        width={36}
      />
      <Button size="sm" type="submit" variant="outline">
        Save
      </Button>
      <Button
        onClick={() => {
          setName(undefined);
        }}
        size="sm"
        variant="ghost"
      >
        Cancel
      </Button>
    </form>
  );
};

/** The scanner list's last choice. No SANE name is empty. */
const OTHER = "";

/** Too narrow for the settings beside the glass. */
const NARROW = "@media (max-width: 54rem)";

const layoutStyles = grid({
  [NARROW]: {
    blockSize: "auto",
    gridTemplateAreas: '"side" "main" "aside" "actions"',
    gridTemplateColumns: "minmax(0, 1fr)",
    gridTemplateRows: "auto",
    minBlockSize: "100%",
  },
  backgroundColor: "page",
  blockSize: "100%",
  color: "foreground",
  gap: 0,
  gridTemplateAreas: '"side main aside" "side main actions"',
  gridTemplateColumns: "{spacing.60} minmax(0, 1fr) {spacing.80}",
  gridTemplateRows: "minmax(0, 1fr) auto",
});

const sideStyles = flex({
  [NARROW]: { borderInlineEnd: "none" },
  borderInlineEnd: "1px solid {colors.divider}",
  direction: "column",
  gap: 4,
  gridArea: "side",
  overflowY: "auto",
  padding: 3,
});

const mainStyles = flex({
  [NARROW]: { blockSize: 150 },
  direction: "column",
  gap: 3,
  gridArea: "main",
  minBlockSize: 0,
  minInlineSize: 0,
  padding: 5,
});

const headStyles = flex({
  align: "center",
  gap: 2,
  justify: "space-between",
  minBlockSize: 9,
});

const titleStyles = css({
  fontSize: "2xl",
  fontWeight: "semibold",
  letterSpacing: "tight",
  margin: 0,
  minInlineSize: 0,
  outline: "none",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const saveStyles = flex({ align: "center", flexShrink: 0, gap: 1 });

const footStyles = flex({
  align: "center",
  gap: 2,
  minBlockSize: 7,
  wrap: "wrap",
});

const statusStyles = css({
  color: "muted",
  // Beside the buttons, in two lines if it must.
  flex: "1 1 0",
  fontSize: "ui",
  fontVariantNumeric: "tabular-nums",
  minInlineSize: 40,
});

const asideStyles = flex({
  [NARROW]: { borderInlineStart: "none" },
  _inert: { opacity: "disabled" },
  borderInlineStart: "1px solid {colors.divider}",
  direction: "column",
  gridArea: "aside",
  minBlockSize: 0,
});

const actionsStyles = grid({
  [NARROW]: {
    backgroundColor: "page",
    borderInlineStart: "none",
    insetBlockEnd: 0,
    position: "sticky",
  },
  borderBlockStart: "1px solid {colors.divider}",
  borderInlineStart: "1px solid {colors.divider}",
  columns: 2,
  gap: 2,
  gridArea: "actions",
  padding: 4,
});
