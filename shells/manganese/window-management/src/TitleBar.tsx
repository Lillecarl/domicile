import type { DrawPreview } from "@domicile-desktop/manganese-portal-dialog/useWindowPreview";
import { useWindowPreview } from "@domicile-desktop/manganese-portal-dialog/useWindowPreview";
import type { PreviewedWindow } from "@domicile-desktop/sdk/previewed-window";
import type { GroupLayout } from "@domicile-desktop/sdk-component-library/AnimatedLayoutIcon";
import { AnimatedLayoutIcon } from "@domicile-desktop/sdk-component-library/AnimatedLayoutIcon";
import { PopupBoundary } from "@domicile-desktop/sdk-component-library/PopupBoundary";
import { Tooltip } from "@domicile-desktop/sdk-component-library/Tooltip";
import { AppWindowIcon } from "@phosphor-icons/react/dist/ssr/AppWindow";
import { BellRingingIcon } from "@phosphor-icons/react/dist/ssr/BellRinging";
import { ScreencastIcon } from "@phosphor-icons/react/dist/ssr/Screencast";
import type { ReactElement, PointerEvent as ReactPointerEvent } from "react";
import { Children, useContext, useMemo, useRef, useState } from "react";

import { css, cva, cx } from "../styled-system/css";
import { grid, hstack, vstack } from "../styled-system/patterns";
import { grabCursorStyles } from "./grab-cursor-styles";
import { hoverCardDelay } from "./hover-card";
import { endsOwnAnimation } from "./own-animation";
import { CROSSING, raised } from "./placement";
import type { Rect } from "./rect";
import type { Restack } from "./restacking";
import type { Point } from "./settle";
import { SlidingScreen } from "./sliding-screen";
import { tabButtonStyles } from "./tab-button-styles";
import { TabContext } from "./tab-context";
import { TitleControlsContext } from "./title-controls";
import type { TitleFocus } from "./title-focus";
import type { StripPlace, TabLayout } from "./tree/frames";
import { Layout } from "./tree/node";
import { GrabCursor } from "./useGrabCursor";
import { useLowered } from "./useLowered";
import type { Settler } from "./useSettling";
import { UPRIGHT, useSettling } from "./useSettling";
import type { WindowMotion } from "./window-motion";
import { isLeaving, isMoving } from "./window-motion";
import {
  clickThroughStyles,
  clippedAlong,
  collapsedAlong,
  dragHandleStyles,
  edgeStyles,
  heldStyles,
  movingStyles,
  originAt,
  originOf,
  placedAt,
  settlingStyles,
  shuffledBy,
} from "./window-styles";

/** The middle button, as `MouseEvent.button` numbers it. */
const MIDDLE_BUTTON = 1;

/** The secondary button, as `MouseEvent.button` numbers it. */
const SECONDARY_BUTTON = 2;

/** How a tab's group mark draws each layout. */
const GROUP_LAYOUTS: Record<Layout, GroupLayout> = {
  [Layout.SplitH]: "row",
  [Layout.SplitV]: "column",
  [Layout.Stacking]: "stack",
  [Layout.Tabbed]: "tabs",
};

/** What a tab's group mark calls each layout. */
const GROUP_NAMES: Record<Layout, string> = {
  [Layout.SplitH]: "Row",
  [Layout.SplitV]: "Column",
  [Layout.Stacking]: "Stack",
  [Layout.Tabbed]: "Tabs",
};

/** A window to draw in its tab's card, and what draws it. */
export type TabPreview = { draw: DrawPreview; window: PreviewedWindow };

type Props = {
  /**
   * Whether its window just moved to another tab group, so it eases there
   * over the strips it passes. See `crossing.ts`.
   */
  crossing?: boolean | undefined;
  /** The stacking depth of the window it names. */
  depth: number;
  /**
   * The page's description, which a tab's tooltip shows under its title, or
   * `undefined` for none.
   */
  description?: string | undefined;
  /**
   * Whether it names a private window. Its icon, title and description are
   * marked `data-domicile-private`, so an agent's screenshot hides them.
   */
  isPrivate?: boolean | undefined;
  /**
   * Whether the window it names, or one in the group it stands for, is shared,
   * as on a call. A hidden tab says so; a shown window's `WindowMarks` do.
   */
  isShared?: boolean | undefined;
  /**
   * Whether the window it names, or one in the group it stands for, wants the
   * user's attention. A hidden tab says so; a shown window's edge does.
   */
  isUrgent?: boolean | undefined;
  /**
   * Whether the window is being dragged. Disables easing so the bar keeps up
   * with the pointer and its contents.
   */
  dragging: boolean;
  /** The bar's focus state. See `title-focus.ts`. */
  focus: TitleFocus;
  /** Whether a move of the window has been pulled. Shows `grabbing`. */
  grabbing?: boolean | undefined;
  /**
   * For a tab standing for a nested container, that container's layout and
   * the windows it holds.
   */
  group?: { layout: Layout; windows: readonly string[] } | undefined;
  /**
   * The window's whole box, which bar and contents both scale about. See
   * {@link scaledAbout}. For a tab, this is the tab's own box.
   */
  frame: Rect;
  /**
   * Whether the window hangs from the screen's top edge, as a scratchpad
   * window does, which squares the bar's top corners.
   */
  hanging?: boolean;
  /**
   * The window's icon URL, drawn before its title, or `undefined` for a
   * stand-in.
   */
  icon?: string | undefined;
  /**
   * A color for a dot on the icon's corner, or `undefined` for none: a
   * browser window's page's profile, when it is not the default one.
   */
  mark?: string | undefined;
  /** Whether the window floats. Switches the float button to "Tile". */
  floating: boolean;
  /**
   * Whether the window is fullscreen. Switches the button to "Restore" and
   * drops the bar's rounded corners and edge.
   */
  fullscreen: boolean;
  /**
   * The window's motion. The bar plays it too, so bar and contents move as
   * one.
   */
  motion: WindowMotion;
  /** Closes the window. */
  onClose: () => void;
  /** Toggles floating, like `floating toggle`. */
  onFloat: () => void;
  /** Toggles fullscreen, like `mod+f`. */
  onFullscreen: () => void;
  /** Called when `motion` finishes. */
  onMotionEnded: () => void;
  onContextMenu?: ((event: { preventDefault: () => void }) => void) | undefined;
  /** Opens the tab's menu at a right click, or `undefined` for a tab with none. */
  onMenu?: ((at: Point) => void) | undefined;
  /** A middle click, which closes the window as a browser closes a tab. */
  onMiddleClick?: (() => void) | undefined;
  /** A press on the bar, which starts a drag or selects a tab's window. */
  onPointerDown?: ((event: ReactPointerEvent<HTMLElement>) => void) | undefined;
  /**
   * What draws the window in its tab's card while the tab is hidden, or
   * `undefined` for a card with no picture: a group's tab, or a page unloaded
   * to free memory, which drawing it would load again.
   */
  preview?: TabPreview | undefined;
  rect: Rect;
  /**
   * The restack animation while the window trades places with another float.
   * See `shuffledBy`.
   */
  restack?: Restack | undefined;
  /** Eases the bar into a new box; see `useSettling`. */
  settler?: Settler | undefined;
  /** Its place in its tab strip, or `undefined` for a window's own bar. */
  strip?: StripPlace | undefined;
  /**
   * The direction of the tab strip, which a closing tab collapses along. See
   * `collapsedAlong`. `undefined` for a window's own bar.
   */
  tabbed?: TabLayout | undefined;
  title: string;
  /** The window this bar names, which `AppWindow` reads on a press. */
  window: string;
};

/**
 * A window's title bar or container tab, with its title and controls.
 *
 * The bar is part of the window's box, not added to it. It is drawn at the
 * window's depth so windows in front cover it. The page hit-tests it, so
 * presses on it never reach the `<app>` below.
 *
 * A tab is drawn in its slot of its group's strip, over the strip itself
 * (`TabStrip`), so a tab keeps its element when it moves to another strip.
 * The open tab covers the strip's bottom edge to join its window.
 *
 * It moves as its window's contents do (`useSettling`), so the two keep
 * together.
 */
export const TitleBar = ({
  crossing = false,
  depth,
  description,
  isPrivate = false,
  isShared = false,
  isUrgent = false,
  dragging,
  floating,
  focus,
  frame,
  fullscreen,
  grabbing = false,
  group,
  hanging = false,
  icon,
  mark,
  motion,
  onClose,
  onContextMenu,
  onFloat,
  onFullscreen,
  onMenu,
  onMiddleClick,
  onMotionEnded,
  onPointerDown,
  preview,
  rect,
  restack,
  settler,
  strip,
  tabbed,
  title,
  window,
}: Props) => {
  const hidden = strip !== undefined && !strip.open;
  // A bar is raised unless it rests; a tab only while it is the open one.
  const lit = strip === undefined ? focus !== "resting" : !hidden;
  const fill = {
    hoverable: hidden,
    leaf: strip === undefined && focus === "leaf",
    lit,
    tab: tabOf(strip, tabbed),
  };
  // The open tab's edge follows its strip's: stronger on a well. See
  // `TabStrip`. A bar's own edge never changes, so it stays on the bar.
  const edge = strip === undefined ? "none" : edgeOf(strip);
  const element = useRef<HTMLDivElement>(null);
  // A tab opening or closing turns about its strip's start, as the tabs after
  // it ease along. Anything else turns about its whole window's middle.
  const origin = alongStrip(motion) ? STRIP_START : originOf(frame, rect);
  // Over the rest of the strip, which slides under it when tabs swap.
  const shownAt = (windowDepth: number) =>
    strip?.open === true ? raised(windowDepth) : windowDepth;
  const shownDepth = shownAt(depth);
  const lowered = useLowered(shownDepth);
  const sliding = useContext(SlidingScreen);
  const { tab: controls } = useContext(TitleControlsContext);
  const tab = useMemo(
    () => ({
      close: onClose,
      floating,
      fullscreen,
      toggleFloating: onFloat,
      toggleFullscreen: onFullscreen,
      window,
    }),
    [floating, fullscreen, onClose, onFloat, onFullscreen, window],
  );
  useSettling({
    dragged: dragging,
    element,
    origin,
    // Over its window's contents.
    over: crossing ? shownAt(CROSSING) : undefined,
    rect,
    // A tab leaving its strip grows from the whole strip, over its contents,
    // so no part of the strip's row is left clear. A stack's bars already
    // span it.
    row: tabbed === Layout.Tabbed ? strip?.box : undefined,
    settler,
    shared: groupTabKeysOf(group, strip),
    still: dragging || isMoving(motion),
  });
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: a press only raises the window; its buttons are the keyboard-reachable controls
    <div
      // Marks the tab its strip shows.
      aria-current={strip?.open === true ? "true" : undefined}
      // Tells its buttons from the other bars'.
      aria-label={title}
      className={cx(
        slotStyles,
        dragHandleStyles,
        strip !== undefined &&
          tabSlotStyles({ stacked: tabbed === Layout.Stacking }),
        movingStyles({ motion }),
        isLeaving(motion) && clickThroughStyles,
        settlingStyles({ lowered }),
        dragging && heldStyles,
        // The bar holds pointer capture during a drag, so its cursor shows.
        grabbing && grabCursorStyles[GrabCursor.Grabbing],
      )}
      data-divided={strip?.divided || undefined}
      // Exposed as attributes so devtools and tests can read the state.
      data-focus={focus}
      data-motion={motion}
      // A press here lands outside every `<app>`, so the window is named for
      // the focus handling in `AppWindow`.
      data-window={window}
      // A closed window's buttons would do nothing.
      inert={isLeaving(motion)}
      // Ignore animations bubbling up from the buttons, and the end of a motion
      // this one replaced.
      onAnimationEnd={(event) => {
        if (endsOwnAnimation(event)) {
          onMotionEnded();
        }
      }}
      onAuxClick={(event) => {
        if (event.button === MIDDLE_BUTTON) {
          onMiddleClick?.();
        }
      }}
      onContextMenu={(event) => {
        onContextMenu?.(event);
        if (onMenu !== undefined && !event.metaKey) {
          event.preventDefault();
          onMenu({ x: event.clientX, y: event.clientY });
        }
      }}
      // A middle press closes the window, so it does not reach `WindowFrame`:
      // selecting a hidden tab would show it for an instant first. A press
      // that opens the menu leaves the shown tab too, as in Chrome. With Meta
      // held it resizes the window instead.
      onPointerDown={(event) => {
        if (
          event.button === MIDDLE_BUTTON ||
          (event.button === SECONDARY_BUTTON &&
            onMenu !== undefined &&
            !event.metaKey)
        ) {
          event.stopPropagation();
        } else {
          onPointerDown?.(event);
        }
      }}
      ref={element}
      role="group"
      style={{
        ...placedAt(rect, shownDepth),
        ...clippedAlong(sliding, rect),
        ...originAt(origin),
        ...shuffledBy(restack),
        ...collapsedAlong(tabbed),
      }}
    >
      <TabTooltip
        description={description}
        dragging={dragging}
        isPrivate={isPrivate}
        preview={preview}
        strip={strip}
        title={title}
        width={rect.width}
      >
        <div
          className={cx(
            strip === undefined
              ? cx(
                  barStyles({ focus }),
                  !fullscreen && cx(edgeStyles, barEdgeStyles),
                  !fullscreen && !hanging && topCornerStyles,
                )
              : tabStyles({
                  focus,
                  nested: strip.nested,
                  open: !hidden,
                  tabbed: tabbed === Layout.Tabbed,
                }),
          )}
          data-face
        >
          <Fill {...fill} edge={edge} />
          <span className={leadStyles} {...{ [UPRIGHT]: "" }}>
            {group !== undefined && (
              <GroupMark layout={group.layout} windows={group.windows.length} />
            )}
            {/* Keyed so a new icon gets another try after one fails to load. */}
            <WindowIcon
              icon={icon}
              isPrivate={isPrivate}
              key={icon}
              mark={mark}
              tab={strip !== undefined}
            />
            {hidden && isShared && (
              <ScreencastIcon
                aria-label="Shared"
                className={sharedMarkStyles}
                role="img"
                size={14}
                weight="bold"
              />
            )}
            {hidden && isUrgent && (
              <BellRingingIcon
                aria-label="Wants your attention"
                className={urgentMarkStyles}
                role="img"
                size={14}
                weight="fill"
              />
            )}
            <span
              className={titleStyles({ hoverable: fill.hoverable, lit })}
              data-title={title}
              {...privateMark(isPrivate)}
            >
              <span>{title}</span>
            </span>
          </span>
          {/*
        A press on a button must not start a drag: drag pointer capture would
        retarget the click to the bar.
      */}
          <span
            className={cx(controlStyles, tabButtonStyles)}
            onPointerDown={(event) => {
              event.stopPropagation();
            }}
            {...{ [UPRIGHT]: "" }}
          >
            <Fill {...fill} edge="none" inner />
            {/*
            A hidden tab only offers its `always` controls, as a browser's
            offers only to close. A narrow bar drops the `onHover` ones too. A
            tab shows its controls only under the pointer or keyboard, so its
            title has the room the rest of the time.
          */}
            <TabContext value={tab}>
              {!hidden && (
                <span
                  className={cx(
                    extraControlStyles,
                    strip !== undefined && onHoverStyles,
                  )}
                >
                  {Children.toArray(controls.onHover)}
                </span>
              )}
              <span className={cx(alwaysStyles, hidden && onHoverStyles)}>
                {Children.toArray(controls.always)}
              </span>
            </TabContext>
          </span>
        </div>
      </TabTooltip>
    </div>
  );
};

/**
 * Marks what names a private window's page, its title and icon among them:
 * `data-domicile-private`, which an agent's screenshot blacks out. See
 * `docs/AGENTS.md`.
 */
const privateMark = (isPrivate: boolean) =>
  isPrivate ? { "data-domicile-private": "" } : {};

/**
 * A tab's card: its whole title and its page's description while the pointer
 * rests on it, since a tab is cut to its slot, and a hidden tab's window as it
 * last drew itself. The open tab's window is on screen, so its card is text
 * only. A window's own bar spans the window, so it shows `children` alone.
 *
 * It opens sooner on a narrower tab, whose title is cut shorter
 * (`hoverCardDelay`), and stays shut while the tab is dragged.
 *
 * A tab is drawn outside its window's element, so it keeps its popups inside
 * its container itself.
 */
const TabTooltip = ({
  children,
  description,
  dragging,
  isPrivate,
  preview,
  strip,
  title,
  width,
}: {
  children: ReactElement;
  description: string | undefined;
  /** Whether the tab is being dragged, under which its card stays shut. */
  dragging: boolean;
  isPrivate: boolean;
  preview: TabPreview | undefined;
  strip: StripPlace | undefined;
  title: string;
  /** The tab's width, in px. */
  width: number;
}) =>
  strip === undefined ? (
    children
  ) : (
    <PopupBoundary box={strip.area}>
      <Tooltip
        content={
          <span className={summaryStyles} {...privateMark(isPrivate)}>
            <span className={summaryTitleStyles}>{title}</span>
            {description !== undefined && (
              <span className={summaryDescriptionStyles}>{description}</span>
            )}
            {preview !== undefined && !strip.open && (
              <TabPicture preview={preview} strip={strip} title={title} />
            )}
          </span>
        }
        delay={hoverCardDelay(width)}
        disabled={dragging}
        trigger={children}
      />
    </PopupBoundary>
  );

/** Whether a bar is a tab, and in which kind of strip. See `Fill`. */
const tabOf = (
  strip: StripPlace | undefined,
  tabbed: TabLayout | undefined,
): FillProps["tab"] => {
  if (strip === undefined) {
    return "none";
  } else {
    return tabbed === Layout.Tabbed ? "tabbed" : "stacked";
  }
};

/**
 * A hidden tab's window as it last drew itself, in its card. The card mounts
 * it only while open, so only a hover draws the window, and a reply for a tab
 * no longer hovered is dropped with it (`useWindowPreview`). It keeps the
 * window's shape while it draws, so the card does not grow when it arrives.
 */
const TabPicture = ({
  preview,
  strip,
  title,
}: {
  preview: TabPreview;
  strip: StripPlace;
  title: string;
}) => {
  const frame = useWindowPreview(preview.window, preview.draw);
  return (
    <span
      className={pictureStyles}
      // Inline because the shape is the container's, at runtime: the window
      // fills its container under the strip.
      style={{
        aspectRatio: `${String(strip.area.width)} / ${String(strip.area.height - strip.box.height)}`,
      }}
    >
      {frame?.match({
        Err: () => <span className={noPictureStyles}>No picture</span>,
        Ok: (src) => (
          <img alt={title} className={pictureImageStyles} src={src} />
        ),
      })}
    </span>
  );
};

/** The open tab's edge in `strip`. */
const edgeOf = (strip: StripPlace): FillProps["edge"] =>
  strip.nested ? "nested" : "strong";

/** Whether a tab plays `motion` along its strip, opening or closing. */
const alongStrip = (motion: WindowMotion): boolean =>
  motion === "closing-tab" || motion === "opening-tab";

/** The `transform-origin` of a tab moving along its strip. */
const STRIP_START = { x: 0, y: 0 };

/**
 * The keys a group's tab shares with every window in the group, so a new
 * element drawing the tab, as when the window it is named after moves out,
 * takes over from the one before. Keyed by its strip's depth too, as
 * `TabStrip` keys a strip.
 */
const groupTabKeysOf = (
  group: Props["group"],
  strip: StripPlace | undefined,
): readonly string[] | undefined =>
  group === undefined || strip === undefined
    ? undefined
    : group.windows.map(
        (window) => `tab:${strip.group.wells.toString()}:${window}`,
      );

/**
 * The layout of the group a tab stands for, and its size, so a group in a tab
 * reads as a group rather than as the window it is named after.
 */
const GroupMark = ({
  layout,
  windows,
}: {
  layout: Layout;
  windows: number;
}) => (
  <span
    aria-label={`${GROUP_NAMES[layout]} of ${windows.toString()}`}
    className={groupMarkStyles}
    role="img"
  >
    <AnimatedLayoutIcon layout={GROUP_LAYOUTS[layout]} size={14} />
    {windows}
  </span>
);

/**
 * The window's icon, or a stand-in when it has none or it does not load, so
 * every title starts in the same place.
 */
const WindowIcon = ({
  icon,
  isPrivate,
  mark,
  tab,
}: {
  icon: string | undefined;
  isPrivate: boolean;
  mark: string | undefined;
  /** On a tab, whose raised fill is `tabOpen`. See `markStyles`. */
  tab: boolean;
}) => {
  const [failed, setFailed] = useState(false);
  return (
    <span className={iconStyles} data-icon {...privateMark(isPrivate)}>
      {mark !== undefined && (
        <span
          className={markStyles({ tab })}
          data-mark
          // Inline because the color is the config's, at runtime.
          style={{ backgroundColor: mark }}
        />
      )}
      {icon === undefined || failed ? (
        <AppWindowIcon size={16} />
      ) : (
        // biome-ignore lint/a11y/noNoninteractiveElementInteractions: `onError` is the image failing to load, not an interaction
        <img
          alt=""
          className={iconImageStyles}
          onError={() => {
            setFailed(true);
          }}
          src={icon}
        />
      )}
    </span>
  );
};

// Fills the slot with the bar's own box.
const slotStyles = css({ display: "flex" });

/**
 * A tab's slot in its strip, inside the strip's edges: its top row is the
 * strip's top edge and its bottom row the window's top edge. A divided slot
 * draws a divider before its tab.
 */
const tabSlotStyles = cva({
  base: {
    paddingBlockEnd: "1px",
    paddingBlockStart: "calc({spacing.1} + 1px)",
  },
  variants: {
    stacked: {
      // The tab face's `tabGap` before the tab, and its `tabInset` above the
      // strip's bottom row. A short line in the middle of the gap, between
      // two hidden tabs.
      false: {
        "&[data-divided]::before": {
          backgroundColor: "borderStrong",
          content: '""',
          inlineSize: "1px",
          // Centered on the tab's title, which the inset lifts.
          insetBlockEnd: "calc({spacing.1.5} + {spacing.tabInset})",
          insetBlockStart: 2.5,
          insetInlineStart: "calc({spacing.tabGap} / 2)",
          position: "absolute",
        },
        paddingBlockEnd: "calc(1px + {spacing.tabInset})",
        paddingInlineStart: "tabGap",
      },
      // A stack's bars each span the strip, with a line between two.
      true: {
        "&[data-divided]::before": {
          backgroundColor: "borderStrong",
          blockSize: "1px",
          content: '""',
          insetBlockStart: 0,
          insetInlineEnd: 0,
          insetInlineStart: 0,
          position: "absolute",
        },
        paddingInlineEnd: 1,
        paddingInlineStart: 1,
      },
    },
  },
});

/** What a window's bar and a tab share. */
const faceStyles = {
  containerType: "inline-size",
  flex: 1,
  // See `fauxMedium`.
  fontWeight: "normal",
  gap: 1.5,
  // Over its `Fill`, which sits under everything else in it.
  isolation: "isolate",
  justify: "space-between",
  minInlineSize: 0,
  overflow: "hidden",
  position: "relative",
} as const;

type FillProps = {
  /** The raised layer's edge: a tab's, or none for a bar, which has its own. */
  edge: "nested" | "none" | "strong";
  /** A hidden tab, which lifts toward the open tab's color under the pointer. */
  hoverable: boolean;
  /** The buttons' own fill, inside the face's. See `fillStyles`. */
  inner?: boolean;
  /** The keyboard's own bar inside a selected group, washed in the accent. */
  leaf: boolean;
  /** Raised: an open tab, or a bar not resting. */
  lit: boolean;
  /**
   * A tab, raised to `tabOpen` rather than the address bar's `chrome`, and in
   * which kind of strip. A tabbed strip's open tab has an edge along its
   * bottom once `tabInset` stands it clear of the strip's line.
   */
  tab: "none" | "stacked" | "tabbed";
};

/**
 * A bar's colors as layers stacked under its contents: the strip's own color,
 * always there, and over it the raised surface, the accent wash and a hidden
 * tab's hover. A change of state fades layers in and out with `opacity`
 * alone, which the compositor animates without painting the bar again, where
 * easing its `background-color` would paint it on every frame. Focus follows
 * the pointer, so these fades are frequent.
 *
 * The rest of the bar is clear, so its buttons carry their own, over the
 * title running under them as the bar settles.
 */
const Fill = ({
  edge,
  hoverable,
  inner = false,
  leaf,
  lit,
  tab,
}: FillProps) => (
  <>
    <span className={fillStyles({ inner, layer: "rail" })} data-fill="rail" />
    <span
      className={fillStyles({ edge, inner, layer: "raised", shown: lit, tab })}
      data-fill="raised"
    />
    <span
      className={fillStyles({ inner, layer: "leaf", shown: leaf })}
      data-fill="leaf"
    />
    <span
      className={fillStyles({ hoverable, inner, layer: "hover", shown: false })}
      data-fill="hover"
    />
  </>
);

const fillStyles = cva({
  base: {
    borderRadius: "inherit",
    pointerEvents: "none",
    position: "absolute",
    transition: "opacity {durations.fast} {easings.out}",
    zIndex: -1,
  },
  /**
   * The buttons' fill only hides the title running under them. It keeps
   * clear of the open tab's edge, and each layer a pixel inside the one over
   * it: at a fractional scale a layer's edge pixels blend, and a layer's
   * edge under another's showed through as a seam round the buttons.
   */
  compoundVariants: [
    { css: { inset: "1px" }, inner: true, layer: ["hover", "leaf"] },
    { css: { inset: "2px" }, inner: true, layer: "raised" },
    { css: { inset: "3px" }, inner: true, layer: "rail" },
    {
      css: { backgroundColor: "tabOpen" },
      layer: "raised",
      tab: ["stacked", "tabbed"],
    },
    // See `tabStyles`.
    {
      css: { borderBlockEndWidth: "min({spacing.tabInset} * 1000, 1px)" },
      edge: ["nested", "strong"],
      tab: "tabbed",
    },
  ],
  defaultVariants: {
    edge: "none",
    hoverable: false,
    inner: false,
    shown: true,
    tab: "none",
  },
  variants: {
    edge: {
      nested: {
        borderBlockEndWidth: 0,
        borderBlockStartWidth: "1px",
        borderColor: "tabEdgeNested",
        borderInlineWidth: "1px",
        borderStyle: "solid",
      },
      none: {},
      strong: {
        borderBlockEndWidth: 0,
        borderBlockStartWidth: "1px",
        borderColor: "borderStrong",
        borderInlineWidth: "1px",
        borderStyle: "solid",
      },
    },
    hoverable: {
      false: {},
      true: { "[data-face]:hover &": { opacity: 1 } },
    },
    // The buttons' own fill, inset by `compoundVariants`.
    inner: { false: { inset: 0 }, true: {} },
    layer: {
      // Only a hidden tab shows it.
      hover: { backgroundColor: "tabHover" },
      leaf: { backgroundColor: "tabLeaf" },
      // Opaque, not clear: a hidden tab broken out of its group grows into a
      // bar, and from clear the desktop would show through.
      rail: { backgroundColor: "tabRail" },
      // One surface with the address bar, which it meets. It stands out from
      // the strip's `tabRail`. A tab's is `tabOpen`; see `compoundVariants`.
      raised: { backgroundColor: "chrome" },
    },
    shown: { false: { opacity: 0 }, true: { opacity: 1 } },
    tab: { none: {}, stacked: {}, tabbed: {} },
  },
});

/**
 * A heavier look for the title being worked in. A stroke under the glyphs
 * rather than a heavier weight, whose wider letters would shift the title
 * sideways as focus moves.
 */
const fauxMedium = {
  paintOrder: "stroke",
  WebkitTextStroke: "{borderWidths.fauxMedium} currentColor",
} as const;

/**
 * A tab, in its slot of the strip. The open tab is raised with an edge, and
 * covers the strip's bottom edge to meet its window. Hidden tabs lie flat on
 * the strip. Its corners are the tab face's `tabTop` and `tabBottom`, which
 * `Fill`'s layers inherit.
 *
 * In a tabbed strip a `tabInset` above zero stands the tabs clear of the
 * strip's bottom row (see `tabSlotStyles`). The open tab then stops covering
 * that row and draws an edge all round. `min(inset * 1000, 1px)` is the switch,
 * in CSS alone: `0px` at an inset of zero, `1px` at any inset a theme sets.
 */
const tabStyles = cva({
  base: hstack.raw({
    ...faceStyles,
    borderEndEndRadius: "tabBottom",
    borderEndStartRadius: "tabBottom",
    borderStartEndRadius: "tabTop",
    borderStartStartRadius: "tabTop",
    // Room for the open tab's edge, which its raised layer draws (see
    // `Fill`), so opening a tab moves nothing.
    paddingBlockStart: "1px",
    paddingInlineEnd: "calc({spacing.0.5} + 1px)",
    paddingInlineStart: "calc({spacing.2} + 1px)",
  }),
  compoundVariants: [
    // Over the strip's bottom row, which draws the window's top edge: `-1px`
    // at an inset of zero, none above it. The padding fills that row, or
    // makes room for the open tab's bottom edge, so the title stays level
    // with a hidden tab's.
    {
      css: {
        marginBlockEnd: "calc(min({spacing.tabInset} * 1000, 1px) - 1px)",
        paddingBlockEnd: "1px",
      },
      open: true,
      tabbed: true,
    },
  ],
  variants: {
    // Weight as well as color, for users who cannot tell the colors apart.
    focus: {
      focused: fauxMedium,
      leaf: fauxMedium,
      resting: {},
      selected: {},
    },
    nested: { false: {}, true: {} },
    open: {
      // A press opens a hidden tab.
      false: { cursor: "pointer" },
      true: {},
    },
    // Room for the open tab's bottom edge once the inset stands it clear, so
    // opening a tab moves nothing.
    tabbed: {
      false: {},
      true: { paddingBlockEnd: "min({spacing.tabInset} * 1000, 1px)" },
    },
  },
});

/**
 * A window's own bar, in sway's three client states plus `leaf`. Its colors
 * are `Fill`'s layers.
 */
const barStyles = cva({
  base: hstack.raw({
    ...faceStyles,
    // Just enough for the title to clear the rounded corner.
    paddingInlineEnd: 0.5,
    paddingInlineStart: 2,
  }),
  variants: {
    // Weight as well as color, for users who cannot tell the colors apart.
    focus: {
      focused: fauxMedium,
      leaf: fauxMedium,
      resting: {},
      selected: fauxMedium,
    },
  },
});

/**
 * No edge along the bottom, over the row of the window's surface tucked under
 * the bar (see `SURFACE_TUCK`), but padding in its place, so `Fill` covers
 * that row: a bar's layers fill only inside its edges.
 */
const barEdgeStyles = css({ borderBlockEndWidth: 0, paddingBlockEnd: "1px" });

/**
 * Rounds only the top corners. The contents round the bottom ones (see
 * `bottomCornerStyles`); a radius here would notch the seam.
 */
const topCornerStyles = css({
  borderStartEndRadius: "lg",
  borderStartStartRadius: "lg",
});

/**
 * No gap: each button is already padded, and together they read as a group.
 *
 * Kept upright about the bar's end while it settles, on the bar's own
 * background, so a title laid out wider than a growing bar runs under the
 * buttons.
 */
const controlStyles = hstack({
  // The tab's inside, not the buttons' height, which is a pixel taller.
  alignSelf: "stretch",
  gap: 0,
  // Over the title, with its own `Fill` beneath its buttons.
  isolation: "isolate",
  position: "relative",
  transformOrigin: "right center",
});

/**
 * The bar's group mark, icon and title, kept upright about the bar's start
 * while it settles. `transform-origin` has no logical keywords.
 */
const leadStyles = hstack({
  flex: 1,
  gap: 1.5,
  minInlineSize: 0,
  transformOrigin: "left center",
});

/**
 * Folded away until the pointer is on the tab or the keyboard is in it. Folded
 * to no width rather than hidden, so the keyboard still reaches the buttons.
 */
const onHoverStyles = css({
  "[data-face]:is(:hover, :focus-within) &": { maxInlineSize: "none" },
  maxInlineSize: 0,
  overflow: "hidden",
});

// A flex box rather than a line box, whose strut sat the close button above
// the bar's middle.
const alwaysStyles = css({ display: "flex" });

// Hidden in a bar too narrow to keep its title beside them. The bar is the
// query container (see `barStyles` and `tabStyles`).
const extraControlStyles = hstack({
  "@container (max-width: 10rem)": { display: "none" },
  gap: 0,
});

const groupMarkStyles = hstack({
  color: "muted",
  flexShrink: 0,
  // 13px, as for the title.
  fontSize: "ui",
  gap: 0.5,
});

// The red of a shared window's ring, which a hidden tab's window doesn't show.
const sharedMarkStyles = css({ color: "danger", flexShrink: 0 });

// The color of an urgent window's edge.
const urgentMarkStyles = css({ color: "warning", flexShrink: 0 });

// Sized to the title's line, like a browser tab's icon.
const iconStyles = css({
  color: "muted",
  display: "flex",
  flexShrink: 0,
  // Anchors the mark.
  position: "relative",
});

// A dot on the icon's bottom corner, ringed in the bar's raised color so it
// reads on any icon: a tab's `tabOpen`, a window's own bar's `chrome`.
const markStyles = cva({
  base: {
    blockSize: 2,
    borderRadius: "full",
    inlineSize: 2,
    insetBlockEnd: -0.5,
    insetInlineEnd: -0.5,
    position: "absolute",
  },
  variants: {
    tab: {
      false: { boxShadow: "0 0 0 {spacing.0.5} {colors.chrome}" },
      true: { boxShadow: "0 0 0 {spacing.0.5} {colors.tabOpen}" },
    },
  },
});

const iconImageStyles = css({
  blockSize: 4,
  inlineSize: 4,
  objectFit: "contain",
});

/**
 * The title, in two copies stacked in one cell: its own text in `muted` (a
 * hidden tab's in `tabHiddenTitle`) and, over it, an `::after` copy in
 * `foreground` that the screen reader skips. Raising the bar crossfades them,
 * with `opacity` alone, as `Fill` does its colors.
 */
const titleStyles = cva({
  base: {
    _after: { color: "foreground", content: 'attr(data-title) / ""' },
    "& > *": { color: "muted" },
    "& > *, &::after": {
      gridArea: "1 / 1",
      overflow: "hidden",
      // Centered on its capitals, not its line box, whose extra room below
      // the baseline left the title riding high. Even padding keeps
      // descenders clear of the clip without moving the center.
      paddingBlock: "0.25em",
      textBox: "trim-both cap alphabetic",
      textOverflow: "ellipsis",
      transition: "opacity {durations.fast} {easings.out}",
      whiteSpace: "nowrap",
    },
    display: "grid",
    flex: 1,
    // 13px, the desktop's text size, matching the address bar.
    fontSize: "ui",
    minInlineSize: 0,
  },
  variants: {
    hoverable: {
      false: {},
      // A hidden tab. Its title lifts as `Fill`'s hover layer does.
      true: {
        "[data-face]:hover & > *": { opacity: 0 },
        "[data-face]:hover &::after": { opacity: 1 },
        "& > *": { color: "tabHiddenTitle" },
      },
    },
    lit: {
      false: { _after: { opacity: 0 }, "& > *": { opacity: 1 } },
      true: { _after: { opacity: 1 }, "& > *": { opacity: 0 } },
    },
  },
});

const summaryStyles = vstack({ alignItems: "stretch", gap: 0.5 });

const summaryTitleStyles = css({
  fontWeight: "medium",
  overflowWrap: "anywhere",
});

const summaryDescriptionStyles = css({ color: "muted" });

// As wide as the card grows, so the picture is larger than the title alone
// would make it. The card's own width limit still caps it.
const pictureStyles = grid({
  backgroundColor: "skeleton",
  borderRadius: "sm",
  inlineSize: 88,
  marginBlockStart: 1,
  maxInlineSize: "full",
  overflow: "hidden",
  placeItems: "center",
});

const pictureImageStyles = css({
  blockSize: "full",
  display: "block",
  inlineSize: "full",
  objectFit: "cover",
});

const noPictureStyles = css({ color: "muted" });
