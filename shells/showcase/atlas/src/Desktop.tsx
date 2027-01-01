import type { Box } from "@domicile-desktop/sdk/desktop/windows";
import { ownedChords } from "@domicile-desktop/sdk/own-keybindings";
import type { ResizeEdge } from "@domicile-desktop/sdk/window-state";
import { useDomicile } from "@domicile-desktop/sdk-react/domicile-provider";
import { usePointerLock } from "@domicile-desktop/sdk-react/pointer-lock";
import { useShellOptions } from "@domicile-desktop/sdk-react/use-shell-options";
import { useWatch } from "@domicile-desktop/sdk-react/use-watch";
import type { Desk } from "@domicile-desktop/showcase-kit/desk";
import {
  DeskProvider,
  useDeskState,
  useKeyboardWhile,
} from "@domicile-desktop/showcase-kit/desk";
import type { Press } from "@domicile-desktop/showcase-kit/drag";
import { dragFrom, pressOf } from "@domicile-desktop/showcase-kit/drag";
import type { Screen } from "@domicile-desktop/showcase-kit/floating";
import { NO_LIMITS, resized } from "@domicile-desktop/showcase-kit/floating";
import { useLaunch } from "@domicile-desktop/showcase-kit/launch";
import { useNotices } from "@domicile-desktop/showcase-kit/notices";
import type { OpenWindow } from "@domicile-desktop/showcase-kit/open-window";
import { WindowKind } from "@domicile-desktop/showcase-kit/open-window";
import type { ShownMenu } from "@domicile-desktop/showcase-kit/page-commands";
import { useReadouts } from "@domicile-desktop/showcase-kit/readouts";
import { ShellDialogs } from "@domicile-desktop/showcase-kit/ShellDialogs";
import { ShownMenuList } from "@domicile-desktop/showcase-kit/ShownMenuList";
import { useScreens } from "@domicile-desktop/showcase-kit/screens";
import { useShellCommands } from "@domicile-desktop/showcase-kit/shell-commands";
import { useVolume } from "@domicile-desktop/showcase-kit/sound";
import { useEscape } from "@domicile-desktop/showcase-kit/useEscape";
import {
  useBells,
  useWindowRequests,
} from "@domicile-desktop/showcase-kit/window-requests";
import type { CSSProperties, Dispatch, SetStateAction } from "react";
import { useCallback, useEffect, useRef, useState } from "react";

import { BAND, Band } from "./Band";
import type { Camera } from "./camera";
import {
  clamped,
  drawnFor,
  filling,
  layOf,
  onMap,
  panned,
  READABLE,
  ROUGH_ONLY,
  roughAt,
  showing,
  shownIn,
  wholeOf,
} from "./camera";
import type { Command } from "./command";
import { ATLAS_KEYS, CommandKind, commandOf, HELP } from "./command";
import { GoBox } from "./GoBox";
import type { KeptSheet } from "./kept-sheet";
import { keptCamera, keptSheet } from "./kept-sheet";
import { RoughLand, readyLand, SquareLand, SquareLines } from "./Land";
import { Locator } from "./Locator";
import { LockScreen } from "./LockScreen";
import { NoticeCard } from "./NoticeCard";
import { options } from "./options";
import { nextThatWay, Way } from "./placing";
import type { Point } from "./sheet";
import { centerOf, SHEET, squareAt, squareNamed, squaresOver } from "./sheet";
import { Trailhead } from "./Trailhead";
import { trailBetween } from "./trail";
import { useGlide } from "./useGlide";
import { WindowSpot } from "./WindowSpot";
import { PlaceName, StickyNote } from "./Written";
import type { Spots } from "./windows";
import { keeping, shareIn, withWindows } from "./windows";

/** What is up over the map, one at a time. */
enum PanelKind {
  Go,
  Messages,
  Menu,
}

const Panel = {
  Go: () => ({ kind: PanelKind.Go as const }),
  /** The menu of the bare map at `at` of the page. */
  Menu: (at: Point) => ({ at, kind: PanelKind.Menu as const }),
  Messages: () => ({ kind: PanelKind.Messages as const }),
};

type Panel = ReturnType<(typeof Panel)[keyof typeof Panel]>;

const CHORDS = ownedChords(ATLAS_KEYS);

/** How far a key moves a window. */
const STEP = 80;

/** How long a flight to another part of the map takes, as in the stylesheet. */
const FLIGHT_MS = 420;

/** A place no further than this names where the user is. */
const NEAR = 1200;

/** A window with less than this in view is gone to when it is used. */
const IN_VIEW = 0.6;

export const Desktop = () => {
  const screens = useScreens();
  const [first] = screens;
  const [camera, setCamera] = useCamera();
  const [sheet, change] = useSheet();
  const [asked, setAsked] = useState<string | undefined>(undefined);
  const [spots, setSpots] = useState<Spots>(new Map());
  const desk = useDeskState({
    // Closing a window leaves the user where they are.
    next: (recent) =>
      first === undefined
        ? undefined
        : recent.find(({ id }) => {
            const box = spots.get(id);
            const view = viewOf(first);
            return (
              box !== undefined &&
              shareIn(shownIn(camera, view, view), box) >= IN_VIEW
            );
          }),
    onAsked: setAsked,
  });
  return (
    <DeskProvider value={desk}>
      {first === undefined ? undefined : (
        <MappedDesk
          asked={asked}
          camera={camera}
          change={change}
          desk={desk}
          first={first}
          held={spots}
          screens={screens}
          setAsked={setAsked}
          setCamera={setCamera}
          setSpots={setSpots}
          sheet={sheet}
        />
      )}
    </DeskProvider>
  );
};

/** The part of the first screen under its band, which the camera is of. */
const viewOf = ({ height, width, x, y }: Screen): Box => ({
  height: height - BAND,
  width,
  x,
  y: y + BAND,
});

const useCamera = () => {
  const [camera, setCamera] = useState(keptCamera.read);
  useEffect(() => {
    // Not on every step of a drag.
    const later = setTimeout(() => {
      keptCamera.write(camera);
    }, 300);
    return () => {
      clearTimeout(later);
    };
  }, [camera]);
  return [camera, setCamera] as const;
};

/** Changes what is on the map, from what is there now. */
type Change = (next: (was: KeptSheet) => Partial<KeptSheet>) => void;

const useSheet = (): readonly [KeptSheet, Change] => {
  const [sheet, setSheet] = useState(keptSheet.read);
  useEffect(() => {
    keptSheet.write(sheet);
  }, [sheet]);
  const change: Change = useCallback((next) => {
    setSheet((was) => ({ ...was, ...next(was) }));
  }, []);
  return [sheet, change];
};

type MappedDeskProps = {
  desk: Desk;
  first: Screen;
  screens: readonly Screen[];
  camera: Camera;
  setCamera: Dispatch<SetStateAction<Camera>>;
  sheet: KeptSheet;
  change: Change;
  held: Spots;
  setSpots: Dispatch<SetStateAction<Spots>>;
  /** The window that asked to be gone to. */
  asked: string | undefined;
  setAsked: (id: string | undefined) => void;
};

const MappedDesk = ({
  asked,
  camera,
  change,
  desk,
  first,
  held,
  screens,
  setAsked,
  setCamera,
  setSpots,
  sheet,
}: MappedDeskProps) => {
  const domicile = useDomicile();
  const { activate, active, close, recent, windows } = desk;
  const { clock, startPage } = useShellOptions(domicile, options);
  const night =
    useWatch(domicile.theme, "change", () => domicile.theme.current) !==
    "light";
  const launch = useLaunch();
  const notices = useNotices();
  const readouts = useReadouts();
  const { changeVolume, toggleMuted } = useVolume();
  const [panel, setPanel] = useState<Panel | undefined>(undefined);
  const [ringing, setRinging] = useState<string | undefined>(undefined);
  const [resizing, setResizing] = useState<string | undefined>(undefined);
  const [fullscreens, setFullscreens] = useState<ReadonlySet<string>>(
    new Set(),
  );
  // Where the next window opens, and the note or name just put on the map.
  const [aim, setAim] = useState<Point | undefined>(undefined);
  const [fresh, setFresh] = useState<string | undefined>(undefined);
  usePointerLock(domicile.windows);

  const view = viewOf(first);
  const shown = shownIn(camera, view, view);
  // Where windows were before a reload.
  const [kept] = useState(() => new Map(sheet.windows));
  const spots = withWindows(
    held,
    windows,
    kept,
    aim ?? centerOf(shown),
    { height: view.height - 120, width: view.width - 80 },
    [...sheet.notes, ...sheet.places].map(({ x, y }) => ({ ...WRITTEN, x, y })),
  );
  useEffect(() => {
    if (spots !== held) {
      setAim(undefined);
      setSpots(spots);
    }
  });
  useEffect(() => {
    change((was) => ({ windows: keeping(was.windows, windows, held) }));
  }, [change, held, windows]);
  const boxOf = (id: string): Box | undefined => {
    const box = spots.get(id);
    return box !== undefined && fullscreens.has(id)
      ? { ...box, height: first.height, width: first.width }
      : box;
  };

  const glide = useGlide(camera, setCamera, view);
  const { flight, ...flights } = useFlight(camera, setCamera);
  const fly = (to: Camera) => {
    glide.stop();
    flights.fly(to);
  };
  const stay = () => {
    glide.stop();
    flights.stay();
  };
  useEffect(readyLand, []);
  const across = flight !== undefined && flight.zoom === camera.zoom;
  const lookAt = (id: string) => {
    const box = boxOf(id);
    if (box !== undefined) {
      fly(
        fullscreens.has(id)
          ? filling(view, first, box)
          : showing(camera, view, box),
      );
    }
  };
  const goTo = (id: string) => {
    activate(id);
    lookAt(id);
  };
  const goToPoint = (point: Point) => {
    fly(clamped({ ...point, zoom: Math.max(READABLE, camera.zoom, 1) }, view));
  };

  // A window that opens is gone to, and one used while mostly out of view.
  const activeId = active?.id;
  // Those from before a reload stay out of view, as the user left them.
  const wasRunning =
    active?.toplevelId !== undefined && kept.has(active.toplevelId);
  const visited = useRef<ReadonlySet<string>>(new Set());
  const last = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (activeId !== last.current) {
      const reloaded = last.current === undefined && wasRunning;
      last.current = activeId;
      const box = activeId === undefined ? undefined : boxOf(activeId);
      if (activeId !== undefined && box !== undefined && !reloaded) {
        if (
          !(wasRunning || visited.current.has(activeId)) ||
          shareIn(shown, box) < IN_VIEW ||
          fullscreens.has(activeId)
        ) {
          lookAt(activeId);
        }
        visited.current = new Set([...visited.current, activeId]);
      }
    }
  });
  useEffect(() => {
    if (asked !== undefined) {
      setAsked(undefined);
      goTo(asked);
    }
  });

  const [before, setBefore] = useState<Camera | undefined>(undefined);
  const far = camera.zoom < READABLE;
  const toWhole = () => {
    if (far) {
      const box = activeId === undefined ? undefined : boxOf(activeId);
      fly(
        before ??
          (box === undefined
            ? { ...camera, zoom: 1 }
            : showing(camera, view, box)),
      );
    } else {
      setBefore(camera);
      fly(wholeOf(view));
    }
  };

  const setSpot = (id: string, box: Box) => {
    setSpots((was) => new Map([...was, [id, box]]));
  };
  const setFullscreen = (id: string, now?: boolean) => {
    const box = spots.get(id);
    const next = now ?? !fullscreens.has(id);
    if (box !== undefined && next !== fullscreens.has(id)) {
      const others = [...fullscreens].filter((each) => each !== id);
      setFullscreens(new Set(next ? [...others, id] : others));
      fly(next ? filling(view, first, box) : showing({ ...camera }, view, box));
    }
  };

  const write = (kind: "notes" | "places", { x, y }: Point) => {
    const id = crypto.randomUUID();
    const at = { id, x: Math.round(x), y: Math.round(y) };
    setFresh(id);
    change((was) =>
      kind === "notes"
        ? { notes: [...was.notes, { ...at, text: "" }] }
        : { places: [...was.places, { ...at, name: "" }] },
    );
  };

  const run = (command: Command, window: OpenWindow | undefined = active) => {
    const id = window?.id;
    setPanel(undefined);
    switch (command.kind) {
      case CommandKind.Terminal: {
        launch.terminal();
        break;
      }
      case CommandKind.Find: {
        setPanel(panel?.kind === PanelKind.Go ? undefined : Panel.Go());
        break;
      }
      case CommandKind.Go: {
        const square = squareNamed(command.to);
        const named = sheet.places.find(
          ({ name }) => name.toLowerCase() === command.to.toLowerCase(),
        );
        const point = square === undefined ? named : centerOf(square);
        if (point !== undefined) {
          goToPoint(point);
        }
        break;
      }
      case CommandKind.Web: {
        launch.web(command.typed ?? startPage);
        break;
      }
      case CommandKind.Close: {
        if (id !== undefined) {
          close(id);
        }
        break;
      }
      case CommandKind.Fullscreen: {
        if (id !== undefined) {
          setFullscreen(id);
        }
        break;
      }
      case CommandKind.Focus: {
        const from = activeId === undefined ? undefined : spots.get(activeId);
        const next = nextThatWay(
          new Map(
            windows.flatMap((each): [string, Box][] => {
              const box = spots.get(each.id);
              return box === undefined || each.id === activeId
                ? []
                : [[each.id, box]];
            }),
          ),
          centerOf(from ?? shown),
          command.way,
        );
        if (next !== undefined) {
          goTo(next);
        }
        break;
      }
      case CommandKind.Move: {
        const box = id === undefined ? undefined : spots.get(id);
        if (id !== undefined && box !== undefined) {
          const moved = stepped(box, command.way);
          setSpot(id, moved);
          fly(showing(camera, view, moved));
        }
        break;
      }
      case CommandKind.Back: {
        const [, previous] = recent;
        if (previous !== undefined) {
          goTo(previous);
        }
        break;
      }
      case CommandKind.Whole: {
        toWhole();
        break;
      }
      case CommandKind.Zoom: {
        flights.stay();
        glide.zoomBy(centerOf(view), command.by);
        break;
      }
      case CommandKind.ActualSize: {
        flights.stay();
        glide.zoomTo(centerOf(view), 1);
        break;
      }
      case CommandKind.Note: {
        write("notes", centerOf(shown));
        break;
      }
      case CommandKind.Place: {
        write("places", centerOf(shown));
        break;
      }
      case CommandKind.Visit: {
        const place = sheet.places[command.number - 1];
        if (place !== undefined) {
          goToPoint(place);
        }
        break;
      }
      case CommandKind.Messages: {
        setPanel(
          panel?.kind === PanelKind.Messages ? undefined : Panel.Messages(),
        );
        break;
      }
      case CommandKind.Volume: {
        changeVolume(command.by);
        break;
      }
      case CommandKind.Mute: {
        toggleMuted();
        break;
      }
      case CommandKind.Lock: {
        domicile.session.lock();
        break;
      }
    }
  };
  useShellCommands({ help: HELP, keys: ATLAS_KEYS, parse: commandOf, run });

  /** Drags a window by its sign, or by `edge`. */
  const dragWindow = (
    id: string,
    press: Press,
    edge: ResizeEdge | undefined,
  ) => {
    const from = spots.get(id);
    const window = windows.find((each) => each.id === id);
    if (from !== undefined && window !== undefined && !fullscreens.has(id)) {
      if (!far) {
        activate(id);
      }
      const limits = window.kind === WindowKind.App ? window.client : NO_LIMITS;
      dragFrom(press, {
        onEnd: () => {
          setResizing(undefined);
        },
        onMove: (dx, dy) => {
          const across = Math.round(dx / camera.zoom);
          const down = Math.round(dy / camera.zoom);
          if (edge === undefined) {
            setSpot(id, { ...from, x: from.x + across, y: from.y + down });
          } else {
            setResizing(id);
            setSpot(id, resized(from, edge, across, down, limits));
          }
        },
      });
    }
  };
  /** Drags the note or place `id` of `kind`. */
  const dragWritten = (kind: "notes" | "places", id: string, press: Press) => {
    const from = sheet[kind].find((each) => each.id === id);
    if (from !== undefined) {
      const at =
        (x: number, y: number) =>
        <T extends { id: string }>(all: readonly T[]) =>
          all.map((each) => (each.id === id ? { ...each, x, y } : each));
      dragFrom(press, {
        onEnd: () => undefined,
        onMove: (dx, dy) => {
          const move = at(
            Math.round(from.x + dx / camera.zoom),
            Math.round(from.y + dy / camera.zoom),
          );
          change((was) => ({
            notes: move(was.notes),
            places: move(was.places),
          }));
        },
      });
    }
  };

  useWindowRequests({
    onDrag: dragWindow,
    onFullscreen: setFullscreen,
    onMaximize: (id, maximized) => {
      const box = spots.get(id);
      if (box !== undefined && maximized) {
        const largest = {
          ...box,
          height: view.height - 120,
          width: view.width - 80,
        };
        setSpot(id, largest);
        fly(showing(camera, view, largest));
      }
    },
    onMinimize: () => undefined,
  });
  useBells(setRinging);

  const map = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const wheel = (event: WheelEvent) => {
      if (!isWindow(event.target)) {
        event.preventDefault();
        if (event.ctrlKey) {
          flights.stay();
          glide.zoomBy(
            { x: event.clientX, y: event.clientY },
            Math.exp(-Math.max(-60, Math.min(60, event.deltaY)) * 0.006),
          );
        } else {
          stay();
          setCamera((was) => panned(was, view, event.deltaX, event.deltaY));
        }
      }
    };
    const element = map.current;
    // React's own wheel listeners cannot keep the page from zooming.
    element?.addEventListener("wheel", wheel, { passive: false });
    return () => {
      element?.removeEventListener("wheel", wheel);
    };
  });

  const lay = layOf(camera, view, glide.gliding);
  const [lastDrawn, setDrawn] = useState(camera.zoom);
  const drawnAt = drawnFor(lastDrawn, camera.zoom, glide.gliding);
  if (drawnAt !== lastDrawn) {
    setDrawn(drawnAt);
  }
  const drawn = recent.toReversed();
  const live = new Map(
    windows.flatMap(({ id }): [string, Box][] => {
      const box = boxOf(id);
      return box === undefined ? [] : [[id, box]];
    }),
  );
  // All of it a glide passes over is there until it is over.
  const everywhere = [camera, ...glide.swept].map((each) =>
    shownIn(each, view, around(screens)),
  );
  const covered = activeId !== undefined && fullscreens.has(activeId);
  const place = sheet.places
    .filter(({ name, x, y }) => name !== "" && apart({ x, y }, camera) < NEAR)
    .toSorted((a, b) => apart(a, camera) - apart(b, camera))[0];
  const square = `Square ${squareAt(camera)}`;
  const here = [...live.values()].filter((box) => shareIn(shown, box) > 0.2);
  const hidePanel = () => {
    setPanel(undefined);
  };
  return (
    <div className="desk" data-night={night}>
      {/* A change of size is a cut to another sheet, as drawing the land at
          every size on the way would take longer than the flight. */}
      <div
        className="sheet"
        data-cut={cutOf(flight, camera)}
        style={{
          transformOrigin: `${view.x + view.width / 2}px ${view.y + view.height / 2}px`,
        }}
      >
        {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions lint/a11y/noStaticElementInteractions: the bare map is dragged; what it does has keys too */}
        <div
          className="map"
          data-far={far}
          data-flying={across}
          data-gliding={glide.gliding}
          onContextMenu={(event) => {
            if (!isWindow(event.target)) {
              event.preventDefault();
              setPanel(Panel.Menu({ x: event.clientX, y: event.clientY }));
            }
          }}
          onPointerDown={(event) => {
            if (event.button === 0 && isBare(event.target)) {
              stay();
              dragFrom(pressOf(event), {
                onEnd: () => undefined,
                onMove: (dx, dy) => {
                  setCamera(panned(camera, view, -dx, -dy));
                },
              });
            }
          }}
          ref={map}
          style={{
            transform: `translate(${lay.x}px, ${lay.y}px) scale(${lay.zoom})`,
          }}
        >
          <div
            className="ground"
            style={{
              height: SHEET.height * drawnAt,
              transform: `scale(${1 / drawnAt})`,
              width: SHEET.width * drawnAt,
            }}
          >
            <RoughLand />
            {[
              ...new Set(
                [camera, ...glide.swept, ...(across ? [flight] : [])]
                  .filter(({ zoom }) => zoom > ROUGH_ONLY)
                  .flatMap((each) =>
                    squaresOver(shownIn(each, view, around(screens))),
                  ),
              ),
            ].map((name) => (
              <SquareLand key={name} name={name} />
            ))}
            <SquareLines />
            {[camera, ...glide.swept].every(
              ({ zoom }) => roughAt(zoom) === 0,
            ) ? undefined : (
              <div className="far" style={{ opacity: roughAt(camera.zoom) }}>
                <RoughLand />
                <SquareLines />
              </div>
            )}
          </div>
          <div
            className="scaled"
            style={
              {
                "--sign-size": Math.max(1, 0.62 / camera.zoom),
              } as CSSProperties
            }
          >
            <svg aria-hidden="true" className="trails">
              {windows.map(({ id, opener }) => {
                const from =
                  opener === undefined ? undefined : live.get(opener);
                const to = live.get(id);
                return from === undefined || to === undefined ? undefined : (
                  <path d={trailBetween(from, to)} key={id} />
                );
              })}
            </svg>
            {sheet.places.map((each) => (
              <PlaceName
                fresh={fresh === each.id}
                key={each.id}
                onEmpty={() => {
                  change((was) => ({ places: without(was.places, each.id) }));
                }}
                onMove={(press) => {
                  dragWritten("places", each.id, press);
                }}
                onWrite={(name) => {
                  change((was) => ({
                    places: was.places.map((one) =>
                      one.id === each.id ? { ...one, name } : one,
                    ),
                  }));
                }}
                place={each}
              />
            ))}
            {sheet.notes.map((note) => (
              <StickyNote
                fresh={fresh === note.id}
                key={note.id}
                note={note}
                onEmpty={() => {
                  change((was) => ({ notes: without(was.notes, note.id) }));
                }}
                onMove={(press) => {
                  dragWritten("notes", note.id, press);
                }}
                onWrite={(text) => {
                  change((was) => ({
                    notes: was.notes.map((one) =>
                      one.id === note.id ? { ...one, text } : one,
                    ),
                  }));
                }}
              />
            ))}
            {windows.map((window) => {
              const { id } = window;
              const box = live.get(id);
              return box === undefined ? undefined : (
                <WindowSpot
                  active={id === activeId}
                  box={box}
                  far={far}
                  fullscreen={fullscreens.has(id)}
                  key={id}
                  lay={
                    glide.gliding
                      ? "gliding"
                      : `${lay.x} ${lay.y} ${lay.zoom} ${flight === undefined}`
                  }
                  onClose={() => {
                    close(id);
                  }}
                  onFullscreen={(now) => {
                    setFullscreen(id, now);
                  }}
                  onGo={() => {
                    goTo(id);
                  }}
                  onMove={(press) => {
                    dragWindow(id, press, undefined);
                  }}
                  onPull={(edge, press) => {
                    dragWindow(id, press, edge);
                  }}
                  onRang={() => {
                    setRinging(undefined);
                  }}
                  resizing={resizing === id}
                  ringing={ringing === id}
                  screen={first.name}
                  seen={
                    flight !== undefined ||
                    everywhere.some((area) => shareIn(area, box) > 0)
                  }
                  window={window}
                  z={drawn.indexOf(id) + 1}
                />
              );
            })}
          </div>
        </div>
      </div>
      {windows.length === 0 && !far ? <Trailhead view={view} /> : undefined}
      {panel === undefined ? undefined : (
        <div aria-hidden="true" className="under" onPointerDown={hidePanel} />
      )}
      {covered
        ? undefined
        : screens.map((screen) => (
            <Band
              everywhere={windows.length}
              here={here.length}
              key={screen.name}
              messages={notices.all.length}
              onFind={() => {
                setPanel(Panel.Go());
              }}
              onMessages={() => {
                setPanel(Panel.Messages());
              }}
              onWhole={toWhole}
              readouts={readouts}
              screen={screen}
              square={square}
              title={far ? "The whole map" : (place?.name ?? square)}
              twentyFourHours={clock.twentyFourHours}
              whole={far}
            />
          ))}
      {covered ? undefined : (
        <>
          <ScaleBar view={view} zoom={camera.zoom} />
          {far ? undefined : (
            <Locator
              active={activeId}
              corner={{ x: view.x + view.width, y: view.y + view.height }}
              onLook={(point) => {
                stay();
                setCamera(clamped({ ...camera, ...point }, view));
              }}
              shown={shown}
              spots={live}
            />
          )}
        </>
      )}
      <div
        className="board"
        style={{
          height: view.height,
          left: view.x,
          top: view.y,
          width: view.width,
        }}
      >
        {panel?.kind === PanelKind.Go ? (
          <Escapable onDone={hidePanel}>
            <GoBox
              onDone={hidePanel}
              onGo={goToPoint}
              places={sheet.places}
              squareOf={(id) => {
                const box = spots.get(id);
                return box === undefined ? "" : squareAt(centerOf(box));
              }}
            />
          </Escapable>
        ) : undefined}
        <div className="notices">
          {panel?.kind === PanelKind.Messages ? (
            <Escapable onDone={hidePanel}>
              <Messages />
            </Escapable>
          ) : (
            notices.popped.map((notice) => (
              <NoticeCard
                done={{
                  label: "Put away",
                  run: () => {
                    notices.putAway(notice.id);
                  },
                }}
                key={notice.id}
                notice={notice}
              />
            ))
          )}
        </div>
      </div>
      {panel?.kind === PanelKind.Menu ? (
        <MapMenu
          at={panel.at}
          onDone={hidePanel}
          onNote={() => {
            write("notes", onMap(camera, view, panel.at));
          }}
          onPage={() => {
            setAim(onMap(camera, view, panel.at));
            launch.web(startPage);
          }}
          onPlace={() => {
            write("places", onMap(camera, view, panel.at));
          }}
          onTerminal={() => {
            setAim(onMap(camera, view, panel.at));
            launch.terminal();
          }}
          onWhole={toWhole}
        />
      ) : undefined}
      <ShellDialogs chords={CHORDS} screen={first.name} />
      <LockScreen screens={screens} />
    </div>
  );
};

/** About how large a note or a place's name is. */
const WRITTEN = { height: 100, width: 220 };

/** `fly` moves the camera over a moment, and `stay` stops waiting for it. */
const useFlight = (camera: Camera, setCamera: (camera: Camera) => void) => {
  // Where the flight began, whose land is drawn until it is over.
  const [flight, setFlight] = useState<Camera | undefined>(undefined);
  useEffect(() => {
    if (flight === undefined) {
      return undefined;
    } else {
      const landed = setTimeout(() => {
        setFlight(undefined);
      }, FLIGHT_MS);
      return () => {
        clearTimeout(landed);
      };
    }
  }, [flight]);
  return {
    flight,
    fly: (to: Camera) => {
      setFlight(camera);
      setCamera(to);
    },
    stay: () => {
      setFlight(undefined);
    },
  };
};

const Escapable = ({
  children,
  onDone,
}: {
  children: React.ReactNode;
  onDone: () => void;
}) => {
  useEscape(onDone);
  return children;
};

const Messages = () => {
  useKeyboardWhile(true);
  const { notifications } = useDomicile();
  const { all } = useNotices();
  return all.length === 0 ? (
    <article className="notice">
      <h2>No messages</h2>
    </article>
  ) : (
    all.toReversed().map((notice) => (
      <NoticeCard
        done={{
          label: "Take down",
          run: () => {
            notifications.dismiss([notice.id]);
          },
        }}
        key={notice.id}
        notice={notice}
      />
    ))
  );
};

type MapMenuProps = {
  at: Point;
  onDone: () => void;
  onNote: () => void;
  onPlace: () => void;
  onTerminal: () => void;
  onPage: () => void;
  onWhole: () => void;
};

const MapMenu = ({
  at,
  onDone,
  onNote,
  onPage,
  onPlace,
  onTerminal,
  onWhole,
}: MapMenuProps) => {
  useKeyboardWhile(true);
  const item = (label: string, act: () => void) => ({
    label,
    run: () => {
      onDone();
      act();
    },
  });
  const menu: ShownMenu = {
    at,
    close: onDone,
    groups: [
      [item("Write a note here", onNote), item("Name this place", onPlace)],
      [
        item("Open a terminal here", onTerminal),
        item("Open a web page here", onPage),
      ],
      [item("See the whole map", onWhole)],
    ],
  };
  return <ShownMenuList menu={menu} />;
};

/** How long half a screen is, as far away as the map is now. */
const ScaleBar = ({ view, zoom }: { view: Box; zoom: number }) => (
  <div
    className="scale"
    style={{ left: view.x + 24, top: view.y + view.height - 58 }}
  >
    <svg aria-hidden="true" height="20" width="204">
      <path d="M2 4v12M202 4v12M52 6v8M102 6v8" />
      <path className="thick" d="M2 10h50M102 10h100" />
    </svg>
    {zoom === 1 ? "Actual size" : `${Math.round(zoom * 100)}% of actual size`}
  </div>
);

/** Whether the map was just drawn anew, nearer or further away. */
const cutOf = (flight: Camera | undefined, { zoom }: Camera) => {
  if (flight === undefined || flight.zoom === zoom) {
    return undefined;
  } else {
    return flight.zoom < zoom ? "nearer" : "further";
  }
};

const without = <T extends { id: string }>(
  all: readonly T[],
  id: string,
): readonly T[] => all.filter((each) => each.id !== id);

const apart = (one: Point, two: Point): number =>
  Math.hypot(one.x - two.x, one.y - two.y);

/** The box around every screen. */
const around = (screens: readonly Screen[]): Box => {
  const x = Math.min(...screens.map((screen) => screen.x));
  const y = Math.min(...screens.map((screen) => screen.y));
  return {
    height: Math.max(...screens.map((screen) => screen.y + screen.height)) - y,
    width: Math.max(...screens.map((screen) => screen.x + screen.width)) - x,
    x,
    y,
  };
};

const stepped = (box: Box, way: Way): Box => {
  switch (way) {
    case Way.Left: {
      return { ...box, x: box.x - STEP };
    }
    case Way.Right: {
      return { ...box, x: box.x + STEP };
    }
    case Way.Up: {
      return { ...box, y: box.y - STEP };
    }
    case Way.Down: {
      return { ...box, y: box.y + STEP };
    }
  }
};

const isWindow = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest(".window") !== null &&
  target.closest(".veil, .sign") === null;

const isBare = (target: EventTarget): boolean =>
  target instanceof Element &&
  target.closest(".window, .note, .place") === null;
