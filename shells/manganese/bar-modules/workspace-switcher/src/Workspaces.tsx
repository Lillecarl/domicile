import { WORKSPACE_CHIP } from "@domicile-desktop/manganese-window-management/travel";
import type { ListedTitle } from "@domicile-desktop/manganese-window-management/window-state";
import {
  Tooltip,
  TooltipGroup,
} from "@domicile-desktop/sdk-component-library/Tooltip";
import type { CSSProperties } from "react";
import { useLayoutEffect, useRef, useState } from "react";

import { css, cva, cx } from "../styled-system/css";
import { hstack, vstack } from "../styled-system/patterns";
import { cardTitles } from "./card-titles";

/** A chip's distance from the row's start and its width, in px. */
export type Place = { start: number; width: number };

/**
 * Calls `onPlace` with `chip`'s place in its row once the row is laid out and
 * whenever its layout changes, until the returned function stops it.
 */
export type MeasureChip = (
  chip: HTMLElement,
  onPlace: (place: Place) => void,
) => () => void;

type Props = {
  /** The workspaces an agent is working on, which get a dot. */
  agents: readonly string[];
  /** The workspace this screen shows. */
  current: string;
  /** Whether this screen has keyboard focus, which decides `current`'s fill. */
  focused: boolean;
  /** Injectable for tests; defaults to a `ResizeObserver` on the row. */
  measureChip?: MeasureChip | undefined;
  onSelect: (name: string) => void;
  /**
   * Whether the overview is open. It shows every workspace's windows, so the
   * chips' cards stay closed.
   */
  overviewOpen: boolean;
  /** The workspaces with a window shared, which get a dot. */
  shared: readonly string[];
  /** The titles of each workspace's windows, by name, for its card. */
  titles: Readonly<Partial<Record<string, readonly ListedTitle[]>>>;
  /** The workspaces with a window that wants attention, which get a dot. */
  urgent: readonly string[];
  /** This screen's workspaces, in order. */
  workspaces: readonly string[];
};

/**
 * The workspace switcher at the bar's start. Like sway's bar, it shows this
 * screen's workspaces that have windows, plus the one on screen.
 *
 * Each is a number. The focused workspace sits under a solid white chip, so it
 * stands out over a bright wallpaper; one visible on another screen gets a
 * white outline; the rest are slightly dimmed and light up under the pointer.
 *
 * A workspace an agent is working on, seen or not, gets a dot in the agents'
 * violet at its corner; one with a window shared, as on a call, a red dot
 * beside it; one with a window that wants the user's attention, an amber dot.
 *
 * Resting the pointer on a chip opens its card: the workspace's name and its
 * windows' titles ({@link WorkspaceCard}). Cards stay closed while the
 * overview is open.
 *
 * The white chip slides between workspaces. It is a black copy of the row on
 * white, clipped to the chip, so each number turns black as the chip passes
 * under it.
 *
 * A plain `<button>` rather than the library's `Button`, which does not support
 * `aria-current` styling or an external `className`. It inherits the bar's
 * color and font.
 */
export const Workspaces = ({
  agents,
  current,
  focused,
  measureChip = offsetPlace,
  onSelect,
  overviewOpen,
  shared,
  titles,
  urgent,
  workspaces,
}: Props) => {
  const chips = useRef(new Map<string, HTMLButtonElement>());
  const [place, setPlace] = useState<Place>();

  // Measured again for each new list: a chip can move without the row
  // resizing, as when one goes before it and another comes after.
  useLayoutEffect(() => {
    const chip = workspaces.includes(current)
      ? chips.current.get(current)
      : undefined;
    if (chip === undefined) {
      throw new Error(`manganese: workspace ${current} is not in the bar`);
    }
    return measureChip(chip, setPlace);
  }, [current, measureChip, workspaces]);

  return (
    <nav aria-label="Workspaces" className={listStyles}>
      {/* Moving from one chip's card to the next opens it at once. */}
      <TooltipGroup>
        {workspaces.map((name) => (
          <Tooltip
            content={<WorkspaceCard name={name} titles={titles[name] ?? []} />}
            disabled={overviewOpen}
            key={name}
            tone="overPhoto"
            trigger={
              <button
                // `aria-current` marks the visible workspace. `disabled` would
                // be wrong: a press on it switches back via
                // `workspaceAutoBackAndForth`.
                aria-current={name === current ? "true" : undefined}
                // The number, and what the dots say.
                aria-label={[
                  name,
                  ...(agents.includes(name)
                    ? ["an agent is working here"]
                    : []),
                  ...(shared.includes(name) ? ["a window is shared here"] : []),
                  ...(urgent.includes(name)
                    ? ["a window wants your attention here"]
                    : []),
                ].join(", ")}
                className={cx(
                  chipStyles,
                  workspaceStyles({
                    shown: shownAs(name === current, focused),
                  }),
                )}
                data-label={name}
                // A window sent to the workspace flies into its chip.
                {...{ [WORKSPACE_CHIP]: name }}
                onClick={() => {
                  onSelect(name);
                }}
                ref={(chip) => {
                  if (chip === null) {
                    chips.current.delete(name);
                  } else {
                    chips.current.set(name, chip);
                  }
                }}
                type="button"
              >
                <span className={labelStyles}>{name}</span>
                <Dots
                  agent={agents.includes(name)}
                  shared={shared.includes(name)}
                  urgent={urgent.includes(name)}
                />
              </button>
            }
          />
        ))}
      </TooltipGroup>
      {place !== undefined && (
        <div
          aria-hidden="true"
          className={highlightStyles}
          data-shown={focused}
          data-testid="highlight"
          style={
            {
              "--highlight-start": `${place.start}px`,
              "--highlight-width": `${place.width}px`,
            } as CSSProperties
          }
        >
          {workspaces.map((name) => (
            <span className={chipStyles} data-label={name} key={name}>
              <span className={labelStyles}>{name}</span>
              <Dots
                agent={agents.includes(name)}
                shared={shared.includes(name)}
                urgent={urgent.includes(name)}
              />
            </span>
          ))}
        </div>
      )}
    </nav>
  );
};

/**
 * A workspace chip's card: the workspace's name, then its windows' titles,
 * the rest summed up as "N more" ({@link cardTitles}). Text only. A private
 * window's title is marked, as its tab's card marks it.
 */
const WorkspaceCard = ({
  name,
  titles,
}: {
  name: string;
  titles: readonly ListedTitle[];
}) => {
  const { more, shown } = cardTitles(titles);
  return (
    <span className={cardStyles}>
      <span className={cardNameStyles}>Workspace {name}</span>
      {titles.length === 0 && (
        <span className={cardQuietStyles}>No windows</span>
      )}
      {shown.map(({ id, isPrivate, title }) => (
        <span
          className={cardTitleStyles}
          key={id}
          {...(isPrivate ? { "data-domicile-private": "" } : {})}
        >
          {title}
        </span>
      ))}
      {more > 0 && (
        <span className={cardQuietStyles}>{`${String(more)} more`}</span>
      )}
    </span>
  );
};

/**
 * The dots on a workspace with a window that wants attention, a window shared
 * or an agent working.
 */
const Dots = ({
  agent,
  shared,
  urgent,
}: {
  agent: boolean;
  shared: boolean;
  urgent: boolean;
}) => (
  <span aria-hidden="true" className={dotsStyles}>
    {urgent && <span className={dotStyles({ of: "urgent" })} data-urgent="" />}
    {shared && <span className={dotStyles({ of: "shared" })} data-shared="" />}
    {agent && <span className={dotStyles({ of: "agent" })} data-agent="" />}
  </span>
);

/**
 * `MeasureChip` from offsets, whenever the row resizes. Starts with the
 * observer's first callback, after the frame's layout, rather than reading
 * offsets now: a read while React commits a workspace switch would restyle
 * and lay out the whole desk at once, stalling the slide's first frame.
 */
const offsetPlace: MeasureChip = (chip, onPlace) => {
  const row = chip.parentElement;
  if (row === null) {
    throw new Error("manganese: workspace chip has no row");
  }
  const observer = new ResizeObserver(() => {
    onPlace({
      start: chip.offsetLeft,
      width: chip.offsetWidth,
    });
  });
  observer.observe(row);
  return () => {
    observer.disconnect();
  };
};

// Relative, so the chips' offsets and the highlight are from the row.
const listStyles = hstack({ gap: 0.5, position: "relative" });

// The number and a hidden bold copy share one cell, so every chip is as wide
// as its bold number and the highlight's bold copy lines up with the row.
const chipStyles = css({
  _after: {
    blockSize: 0,
    content: "attr(data-label)",
    fontWeight: "semibold",
    gridArea: "1 / 1",
    overflow: "hidden",
    visibility: "hidden",
  },
  alignItems: "center",
  blockSize: 6,
  borderRadius: "lg",
  display: "grid",
  // 13px, matching the clock.
  fontSize: "ui",
  // Tabular figures keep every number the same width.
  fontVariantNumeric: "tabular-nums",
  // Only matters where `text-box` trim is unsupported.
  lineHeight: "tight",
  minInlineSize: 6,
  paddingBlock: 0,
  paddingInline: 2,
  // For its dots.
  position: "relative",
  textAlign: "center",
});

const labelStyles = css({
  gridArea: "1 / 1",
  // Center vertically. Trimming the line box to cap height and baseline
  // leaves only the glyph, so the digit sits centered rather than high.
  textBox: "trim-both cap alphabetic",
});

const cardStyles = vstack({ alignItems: "stretch", gap: 0.5 });

const cardNameStyles = css({ fontWeight: "medium" });

// One line each, so a long title does not make the card tall.
const cardTitleStyles = css({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

// Dimmed as the chips are, since `muted` is for a light card, not the photo.
const cardQuietStyles = css({
  color: "color-mix(in oklab, {colors.onPhoto} 75%, transparent)",
});

// In the chip's top end corner, inside it so the highlight's rounded clip
// keeps it whole, ringed in the bar's photo color so it reads over a bright
// wallpaper and over the white highlight alike.
const dotsStyles = hstack({
  gap: 0.75,
  insetBlockStart: 0.5,
  insetInlineEnd: 0.5,
  pointerEvents: "none",
  position: "absolute",
});

const dotStyles = cva({
  base: {
    blockSize: 1.5,
    borderRadius: "full",
    boxShadow: "0 0 0 0.09375rem {colors.onPhoto}",
    inlineSize: 1.5,
  },
  variants: {
    of: {
      agent: { backgroundColor: "agent" },
      shared: { backgroundColor: "danger" },
      urgent: { backgroundColor: "warning" },
    },
  },
});

const workspaceStyles = cva({
  base: {
    // Skips `aria-current`, so the chip keeps its fill under the pointer.
    _hoverEnabled: { backgroundColor: "fillOverPhoto", color: "onPhoto" },
    backgroundColor: "transparent",
    borderStyle: "none",
    color: "color-mix(in oklab, {colors.onPhoto} 85%, transparent)",
    cursor: "pointer",
    fontWeight: "medium",
    // Pressed feedback that is not just color.
    scale: { _active: 0.92, base: 1 },
    transition: `
      background-color {durations.fast} {easings.out},
      color {durations.fast} {easings.out},
      scale {durations.faster} {easings.out}
    `,
  },
  variants: {
    shown: {
      // Under the highlight, which draws it.
      focused: { color: "onPhoto", fontWeight: "semibold" },
      hidden: {},
      // Visible on another screen: an outline, 1.5px, between the spacing
      // scale's 1px and 2px steps.
      visible: {
        boxShadow: "inset 0 0 0 0.09375rem {colors.onPhoto}",
        color: "onPhoto",
        fontWeight: "semibold",
      },
    },
  },
});

// A copy of the row over it, clipped to the current chip. The bouncy spring
// overshoots the chip a little and settles back, and a switch midway picks up
// where the clip is. Its dark text needs no shadow, and one would smudge it.
const highlightStyles = css({
  "&[data-shown=false]": { opacity: 0 },
  alignItems: "center",
  backgroundColor: "onPhoto",
  // From the start edge only, so the chip slides smoothly while a workspace
  // comes or goes at the row's end and the row's width jumps.
  clipPath:
    "xywh(calc(var(--highlight-start) + {spacing.10}) 0 var(--highlight-width) 100% round {radii.lg})",
  color: "onPhotoInverse",
  display: "flex",
  fontWeight: "semibold",
  gap: 0.5,
  insetBlock: 0,
  // Past both ends of the row, so a bounce past the first or last chip is
  // not cut flat.
  insetInline: -10,
  paddingInline: 10,
  pointerEvents: "none",
  position: "absolute",
  textShadow: "none",
  transition: `
    clip-path {durations.springs.bouncy} {easings.springs.bouncy},
    opacity {durations.fast} {easings.out}
  `,
});

const shownAs = (
  current: boolean,
  focused: boolean,
): "focused" | "hidden" | "visible" => {
  if (current) {
    return focused ? "focused" : "visible";
  } else {
    return "hidden";
  }
};
