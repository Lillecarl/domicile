import type { Seat } from "@domicile-desktop/sdk/desktop/seats";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { PauseIcon } from "@phosphor-icons/react/dist/ssr/Pause";
import { RobotIcon } from "@phosphor-icons/react/dist/ssr/Robot";
import { StopIcon } from "@phosphor-icons/react/dist/ssr/Stop";
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";

import { css } from "../styled-system/css";
import { flex, hstack } from "../styled-system/patterns";
import { AGENT_POINTER, raised } from "./placement";
import type { Rect } from "./rect";
import { TITLE_BAR } from "./rect";
import { useLingering } from "./useLingering";
import { placedAt } from "./window-styles";

/** A window on screen, which an agent can hold or the user take. */
export type HoldableWindow = {
  /**
   * The id seats name it by: its client's app id, or the engine's id for a
   * browser window.
   */
  appId: string;
  /** Its `z-index`. */
  depth: number;
  /** Its title bar and contents. */
  frame: Rect;
};

type Props = {
  /**
   * Answers seat `seatId` asking for window `appId`: hands it over, or not
   * now. See `Seats.answer`.
   */
  onAnswer: (seatId: string, appId: string, handOver: boolean) => void;
  /** Lets agents drive window `appId` again. See `Seats.giveBack`. */
  onGiveBack: (appId: string) => void;
  /** Ends seat `seatId`'s agent session, as the bar's Stop does. */
  onStop: (seatId: string) => void;
  /** Every agent's seat. */
  seats: readonly Seat[];
  /** The windows on screen and at rest. */
  windows: readonly HoldableWindow[];
};

/**
 * What agents beside the user are doing, drawn over their windows:
 *
 * - a violet ring and the agent's name around each window it uses,
 * - an amber ring, "Paused" on its name, and a banner under the title bar on
 *   each window the user took from it, which gives it back or stops the
 *   agent,
 * - "Asking" on its name, and a violet banner in place of the amber one, on
 *   a window it asks the user for, which hands it over or says not now,
 * - and its pointer, named, while over one of them; gray where it is paused.
 *
 * Each ring and banner sits at its window's raised depth, so it covers its
 * window and the windows stacked above stay above. The pointers go over
 * everything, as the user's own does.
 *
 * Rings fade in and out and turn amber in place; banners slide down from
 * under the title bar and back up.
 */
export const AgentSeats = ({
  onAnswer,
  onGiveBack,
  onStop,
  seats,
  windows,
}: Props) => {
  const byApp = new Map(windows.map((window) => [window.appId, window]));
  const onScreen = (appId: string): boolean => byApp.has(appId);

  const marks = useLingering(
    seats.flatMap((seat) =>
      [
        ...new Set([
          ...seat.holds,
          ...seat.taken,
          ...(seat.asking === undefined ? [] : [seat.asking.window]),
        ]),
      ]
        .filter((appId) => onScreen(appId))
        .map((appId) => ({
          appId,
          asking: seat.asking?.window === appId,
          key: `${seat.id}:${appId}`,
          name: seat.name,
          paused: seat.taken.includes(appId),
        })),
    ),
    keyOf,
  );

  const banners = useLingering(
    seats.flatMap((seat) =>
      seat.taken
        .filter((appId) => onScreen(appId) && seat.asking?.window !== appId)
        .map((appId) => ({
          appId,
          key: `${seat.id}:${appId}`,
          name: seat.name,
          seat: seat.id,
        })),
    ),
    keyOf,
  );
  const asks = useLingering(
    seats.flatMap(({ asking, id, name, taken: paused }) =>
      asking === undefined || !onScreen(asking.window)
        ? []
        : [
            {
              appId: asking.window,
              back: paused.includes(asking.window),
              key: `${id}:asking:${asking.window}`,
              name,
              seat: id,
              why: asking.why,
            },
          ],
    ),
    keyOf,
  );

  return (
    <>
      {marks.shown.map(({ item, leaving }) => {
        const window = byApp.get(item.appId);
        return (
          window !== undefined && (
            <Ring
              asking={item.asking}
              key={item.key}
              leaving={leaving}
              name={item.name}
              onLeft={() => {
                marks.left(item.key);
              }}
              paused={item.paused}
              window={window}
            />
          )
        );
      })}
      {banners.shown.map(({ item, leaving }) => {
        const window = byApp.get(item.appId);
        return (
          window !== undefined && (
            <Banner
              key={item.key}
              leaving={leaving}
              onLeft={() => {
                banners.left(item.key);
              }}
              tone="paused"
              window={window}
            >
              <span className={pausedIconStyles}>
                <PauseIcon aria-hidden weight="fill" />
              </span>
              <span className={bannerTextStyles}>
                <strong>You're using this window</strong>
                <span>{`${item.name} is paused here until you give it back.`}</span>
              </span>
              <span className={bannerButtonsStyles}>
                <Button
                  label={`Give back to ${item.name}`}
                  onClick={() => {
                    onGiveBack(item.appId);
                  }}
                  variant="warning"
                >
                  Give back
                </Button>
                <Button
                  beforeIcon={<StopIcon aria-hidden weight="fill" />}
                  onClick={() => {
                    onStop(item.seat);
                  }}
                  variant="danger"
                >
                  {`Stop ${item.name}`}
                </Button>
              </span>
            </Banner>
          )
        );
      })}
      {asks.shown.map(({ item, leaving }) => {
        const window = byApp.get(item.appId);
        const answer = (handOver: boolean) => () => {
          onAnswer(item.seat, item.appId, handOver);
        };
        return (
          window !== undefined && (
            <Banner
              key={item.key}
              leaving={leaving}
              onLeft={() => {
                asks.left(item.key);
              }}
              tone="asking"
              window={window}
            >
              <RobotIcon
                aria-hidden
                className={bannerIconStyles}
                weight="bold"
              />
              <span className={bannerTextStyles}>
                <strong>
                  {item.back
                    ? `${item.name} asks for this window back`
                    : `${item.name} wants to use this window`}
                </strong>
                <span>{`“${item.why}”`}</span>
              </span>
              <span className={bannerButtonsStyles}>
                <Button
                  label={
                    item.back
                      ? `Give back to ${item.name}`
                      : `Hand over to ${item.name}`
                  }
                  onClick={answer(true)}
                  size="sm"
                  variant="solid"
                >
                  {item.back ? "Give back" : "Hand over"}
                </Button>
                <Button onClick={answer(false)} size="sm" variant="ghost">
                  Not now
                </Button>
              </span>
            </Banner>
          )
        );
      })}
      {seats.map(({ holds, id, name, pointer, taken: paused }) => {
        if (pointer === undefined) {
          return undefined;
        }
        const over = (appIds: readonly string[]) =>
          appIds.some((appId) => {
            const window = byApp.get(appId);
            return window !== undefined && contains(window.frame, pointer);
          });
        const dim = over(paused);
        return dim || over(holds) ? (
          <Pointer at={pointer} dim={dim} key={id} name={name} />
        ) : undefined;
      })}
    </>
  );
};

const keyOf = ({ key }: { key: string }): string => key;

/** How long a leaving ring or banner may take before it goes regardless. */
const LEAVE_MS = 1000;

/**
 * Calls `onLeft` once `leaving` has lasted {@link LEAVE_MS}, in case its
 * transition never ends, such as on a window that stopped being drawn.
 */
const useLeftAnyway = (leaving: boolean, onLeft: () => void) => {
  const latest = useRef(onLeft);
  latest.current = onLeft;
  useEffect(() => {
    if (!leaving) {
      return undefined;
    }
    const timer = setTimeout(() => {
      latest.current();
    }, LEAVE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [leaving]);
};

/** A spot in the page's CSS pixels, which are the desk's. */
type Spot = { readonly x: number; readonly y: number };

/** Whether `spot` is in `rect`, which holds its left and top edges only. */
const contains = (rect: Rect, spot: Spot): boolean =>
  spot.x >= rect.x &&
  spot.x < rect.x + rect.width &&
  spot.y >= rect.y &&
  spot.y < rect.y + rect.height;

/**
 * A ring around a window an agent uses, with the agent's name on its edge:
 * violet while the agent drives it, amber while the user has taken it. Its
 * name says "Asking", in violet, while the agent asks for the window.
 */
const Ring = ({
  asking,
  leaving,
  name,
  onLeft,
  paused,
  window,
}: {
  asking: boolean;
  leaving: boolean;
  name: string;
  onLeft: () => void;
  paused: boolean;
  window: HoldableWindow;
}) => {
  useLeftAnyway(leaving, onLeft);
  return (
    <div
      className={ringStyles}
      data-agent-ring={window.appId}
      data-asking={asking ? "" : undefined}
      data-leaving={leaving ? "" : undefined}
      data-paused={paused ? "" : undefined}
      onTransitionEnd={(event) => {
        if (
          leaving &&
          event.target === event.currentTarget &&
          event.propertyName === "opacity"
        ) {
          onLeft();
        }
      }}
      style={placedAt(window.frame, raised(window.depth))}
    >
      <span className={tagStyles}>
        {paused && !asking ? (
          <PauseIcon aria-hidden size={13} weight="fill" />
        ) : (
          <RobotIcon aria-hidden size={13} weight="bold" />
        )}
        {tagOf(name, asking, paused)}
      </span>
    </div>
  );
};

/** A ring's name tag: the agent's name, and whether it asks or is paused. */
const tagOf = (name: string, asking: boolean, paused: boolean): string => {
  if (asking) {
    return `${name} · Asking`;
  } else if (paused) {
    return `${name} · Paused`;
  } else {
    return name;
  }
};

/**
 * Under the title bar of a window, sliding down from under it: a soft amber
 * band on a window the user took from an agent, which is the user's until
 * they give it back, or violet on one an agent asks for. `children` are its icon, words
 * and buttons.
 */
const Banner = ({
  children,
  leaving,
  onLeft,
  tone,
  window,
}: {
  children: ReactNode;
  leaving: boolean;
  onLeft: () => void;
  tone: "asking" | "paused";
  window: HoldableWindow;
}) => {
  useLeftAnyway(leaving, onLeft);
  const { frame } = window;
  return (
    // The window below its title bar, clipping the banner as it slides out
    // from under the bar.
    <div
      className={bannerClipStyles}
      style={placedAt(
        {
          ...frame,
          height: Math.max(0, frame.height - TITLE_BAR),
          y: frame.y + TITLE_BAR,
        },
        raised(window.depth),
      )}
    >
      <div
        className={bannerStyles}
        data-asking={tone === "asking" ? "" : undefined}
        data-leaving={leaving ? "" : undefined}
        // Dark tokens on the violet, whatever the theme. The amber band is
        // soft, so it keeps the theme's.
        data-tone={tone === "asking" ? "overPhoto" : undefined}
        inert={leaving}
        onTransitionEnd={(event) => {
          if (
            leaving &&
            event.target === event.currentTarget &&
            event.propertyName === "translate"
          ) {
            onLeft();
          }
        }}
        role="status"
      >
        {children}
      </div>
    </div>
  );
};

/**
 * An agent's pointer: a violet arrow with its name, which takes no pointer;
 * gray over a window the user took from it, where it waits.
 */
const Pointer = ({
  at,
  dim,
  name,
}: {
  at: Spot;
  dim: boolean;
  name: string;
}) => (
  <div
    className={pointerStyles}
    data-agent-pointer
    data-paused={dim ? "" : undefined}
    style={{
      insetBlockStart: `${String(at.y)}px`,
      insetInlineStart: `${String(at.x)}px`,
      zIndex: AGENT_POINTER,
    }}
  >
    <svg aria-hidden className={arrowStyles} viewBox="0 0 24 24">
      <path d="M4 2l14 10-6.5 1.2L15 21l-3 1.3-3.4-7.7L4 19z" />
    </svg>
    <span className={nameStyles}>{name}</span>
  </div>
);

// Outer rings only, which leave the client's pixels alone, like the focus
// glow. Violet and amber each on its own layer, crossfading by opacity, so
// turning amber stays on the compositor. The violet is brighter in the dark
// theme, where the fill's violet is too deep to read on a dark wallpaper.
const ringStyles = css({
  _starting: { opacity: 0 },
  "&::after": {
    borderRadius: "lg",
    boxShadow: "0 0 0 {spacing.0.5} {colors.agentPaused}",
    content: '""',
    inset: 0,
    opacity: 0,
    position: "absolute",
    transition: "opacity {durations.normal} {easings.out}",
  },
  "&::before": {
    borderRadius: "lg",
    boxShadow: {
      _light: "0 0 0 {spacing.0.5} {colors.agent}",
      base: "0 0 0 {spacing.0.5} color-mix(in oklab, {colors.agent} 70%, white)",
    },
    content: '""',
    inset: 0,
    position: "absolute",
    transition: "opacity {durations.normal} {easings.out}",
  },
  "&[data-leaving]": {
    opacity: 0,
    transition: "opacity {durations.fast} {easings.in}",
  },
  "&[data-paused]::after": { opacity: 1 },
  "&[data-paused]::before": { opacity: 0 },
  opacity: 1,
  pointerEvents: "none",
  transition: "opacity {durations.normal} {easings.out}",
});

// Straddling the ring's top edge, in its middle, clear of the title and the
// buttons at the bar's ends. It pops in, and turns amber with its ring.
const tagStyles = hstack({
  _starting: { scale: "0.8" },
  "[data-paused]:not([data-asking]) > &": { backgroundColor: "agentPaused" },
  backgroundColor: "agent",
  blockSize: 5,
  borderRadius: "full",
  color: "onAgent",
  fontSize: "xs",
  fontWeight: "semibold",
  gap: 1,
  insetBlockStart: 0,
  insetInlineStart: "50%",
  paddingInline: 2,
  position: "absolute",
  scale: "1",
  transform: "translate(-50%, -50%)",
  transition:
    "background-color {durations.normal} {easings.default}, scale {durations.springs.bouncy} {easings.springs.bouncy}",
  whiteSpace: "nowrap",
  zIndex: 1,
});

// The window under its title bar, passing the pointer through but for the
// banner.
const bannerClipStyles = css({
  borderEndEndRadius: "lg",
  borderEndStartRadius: "lg",
  overflow: "clip",
  pointerEvents: "none",
});

// Slides down from under the title bar on a spring, and back up quicker. Its
// buttons wrap under its words in a narrow window rather than squeeze them.
const bannerStyles = flex({
  _starting: { opacity: 0, translate: "0 -100%" },
  "&[data-asking]": { backgroundColor: "agent", color: "onAgent" },
  // Not now in white on the violet, as the banner's text is; the ghost's own
  // gray is too faint there.
  "&[data-asking] button:last-child": { color: "onAgent" },
  "&[data-leaving]": {
    opacity: 0,
    transition:
      "opacity {durations.fast} {easings.in}, translate {durations.springs.snappy} {easings.springs.snappy}",
    translate: "0 -100%",
  },
  align: "center",
  backgroundColor:
    "color-mix(in oklab, {colors.agentPaused} 14%, {colors.background})",
  borderBlockEnd:
    "1px solid color-mix(in oklab, {colors.agentPaused} 45%, transparent)",
  boxShadow: "lifted",
  color: "foreground",
  columnGap: 4,
  fontSize: "sm",
  opacity: 1,
  paddingBlock: 3.5,
  paddingInline: 4,
  pointerEvents: "auto",
  rowGap: 3,
  transition:
    "opacity {durations.normal} {easings.out}, translate {durations.springs.smooth} {easings.springs.smooth}",
  translate: "0 0",
  wrap: "wrap",
});

// Its buttons, past its words.
const bannerButtonsStyles = hstack({
  flexWrap: "wrap",
  gap: 2,
  marginInlineStart: "auto",
  whiteSpace: "nowrap",
});

// The paused banner's pause, white on an amber tile.
const pausedIconStyles = css({
  "& svg": { blockSize: 4, inlineSize: 4 },
  alignItems: "center",
  backgroundColor: "agentPaused",
  blockSize: 8,
  borderRadius: "md",
  color: "onAgent",
  display: "flex",
  flexShrink: 0,
  inlineSize: 8,
  justifyContent: "center",
});

const bannerIconStyles = css({ blockSize: 5, flexShrink: 0, inlineSize: 5 });

const bannerTextStyles = flex({
  "&:not([data-asking] > *) > span": { color: "muted" },
  direction: "column",
  flexBasis: "14rem",
  flexGrow: 1,
  lineHeight: "tight",
  minInlineSize: 0,
});

const pointerStyles = hstack({
  alignItems: "flex-start",
  gap: 0.5,
  pointerEvents: "none",
  position: "absolute",
});

const arrowStyles = css({
  "[data-paused] > &": { fill: "agentPointerPaused" },
  blockSize: 4.5,
  fill: "agent",
  flexShrink: 0,
  inlineSize: 4.5,
  stroke: "onAgent",
  strokeLinejoin: "round",
  strokeWidth: "1.4",
});

const nameStyles = css({
  "[data-paused] > &": { backgroundColor: "agentPointerPaused" },
  backgroundColor: "agent",
  borderRadius: "full",
  color: "onAgent",
  fontSize: "xs",
  fontWeight: "semibold",
  marginBlockStart: 3.5,
  marginInlineStart: -1,
  paddingInline: 1.5,
  whiteSpace: "nowrap",
});
