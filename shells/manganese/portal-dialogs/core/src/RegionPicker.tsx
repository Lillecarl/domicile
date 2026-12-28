import type { FrozenDesk } from "@domicile-desktop/sdk/portal";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { useScreenRegion } from "@domicile-desktop/sdk-component-library/DisplayProvider";
import type { KeyboardEvent as KeyPress, PointerEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { css } from "../styled-system/css";
import { hstack } from "../styled-system/patterns";
import { SizeTag } from "./SizeTag";

// Room the buttons take under the area, and the tools above it, in page
// pixels; with less beside it, they go inside the area.
const BUTTONS_ROOM = 56;

type Pair = readonly [number, number];

/** A rectangle in page pixels: the desktop's logical pixels. */
export type Region = { position: Pair; size: Pair };

/** A button that takes the region selected, and a key that presses it. */
export type RegionAction = {
  label: string;
  pick: (region: Region) => void;
  shortcut?: ((event: KeyboardEvent) => boolean) | undefined;
};

type Props = {
  /** The buttons beside Back and Cancel; the last is the main one. */
  actions: readonly RegionAction[];
  /** Back to the picker: the Back button, or Escape. */
  back: () => void;
  cancel: () => void;
  /**
   * The desk to draw under the selection, which stays on it; the live desk
   * shows without it.
   */
  frozen?: FrozenDesk | undefined;
  /**
   * Drawing on the area selected: `layer` fills it, and `tools` sit above
   * it. A drag the layer takes draws rather than moves the area.
   */
  markup?:
    | { layer: (region: Region) => ReactNode; tools: ReactNode }
    | undefined;
  /**
   * Whether it is up. Turned off, it fades out, out of reach, then calls
   * `onOpenChangeComplete(false)`.
   */
  open: boolean;
  onOpenChangeComplete: (open: boolean) => void;
  /** The user's screen, where an area begun with the keyboard starts. */
  screen: string | undefined;
};

enum GrabKind {
  Corner,
  Inside,
}

const Grab = {
  /** A corner dragged, or a new area drawn, from the `anchor` that stays. */
  Corner: (anchor: Pair) => ({ anchor, kind: GrabKind.Corner as const }),
  /** The area dragged `from` a point inside it, as it was `before`. */
  Inside: (from: Pair, before: Region) => ({
    before,
    from,
    kind: GrabKind.Inside as const,
  }),
};

type Grab = ReturnType<(typeof Grab)[keyof typeof Grab]>;

/**
 * Covers the whole page, which spans the desk, and lets the user select a
 * rectangle on it. The rectangle stays, with a corner to drag at each corner
 * and the buttons that take it below; dragging inside moves it, and dragging
 * outside draws a new one. It stays on the desk. A click that drags nothing
 * selects nothing. It fades in and out.
 *
 * With the keyboard, an arrow key or Enter selects the middle of `screen`.
 * Then arrow keys move the area, with Ctrl size it, and Enter takes it.
 */
export const RegionPicker = ({
  actions,
  back,
  cancel,
  frozen,
  markup,
  onOpenChangeComplete,
  open,
  screen,
}: Props) => {
  const display = useScreenRegion(screen);
  const [selected, setSelected] = useState<Region | undefined>(undefined);
  const [grab, setGrab] = useState<Grab | undefined>(undefined);
  const desk = useRef<HTMLDivElement>(null);

  // Takes the keyboard, and takes it back from a browser window's page. Keys
  // sent to a focused page never reach this document, so Ctrl+C and Escape
  // would go to the page. Closing the picker's dialog returns focus to the
  // window under the desk, and the engine refocuses the last page when the
  // shell regains the keyboard. Focus elsewhere in the shell, such as the lock
  // screen's field, stays where it is.
  // Fading out, it lets the keyboard go.
  useEffect(() => {
    const root = desk.current;
    if (root === null) {
      throw new Error("region picker: no desk to focus");
    } else if (open) {
      const keep = (event: FocusEvent) => {
        if (
          event.target instanceof Element &&
          event.target.localName === "webview"
        ) {
          root.focus({ preventScroll: true });
        }
      };
      root.focus({ preventScroll: true });
      document.addEventListener("focusin", keep);
      return () => {
        document.removeEventListener("focusin", keep);
      };
    } else {
      return undefined;
    }
  }, [open]);

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const pressed = actions.find(({ shortcut }) => shortcut?.(event));
      if (event.key === "Escape") {
        back();
      } else if (
        pressed !== undefined &&
        selected !== undefined &&
        // As the buttons, which are not there while it is dragged.
        grab === undefined
      ) {
        event.preventDefault();
        pressed.pick(selected);
      }
    };
    if (open) {
      document.addEventListener("keydown", press);
    }
    return () => {
      document.removeEventListener("keydown", press);
    };
  }, [actions, back, grab, open, selected]);

  /** A key pressed on the desk itself, rather than on a control over it. */
  const onDeskKey = (event: KeyPress) => {
    const by = ARROWS[event.key];
    // Not one still held from the button that opened the picker.
    const entered = event.key === "Enter" && !event.repeat;
    if (selected === undefined) {
      if (by !== undefined || entered) {
        event.preventDefault();
        const shown: Region = {
          position: [pixels(display?.left) ?? 0, pixels(display?.top) ?? 0],
          size: [
            pixels(display?.width) ?? window.innerWidth,
            pixels(display?.height) ?? window.innerHeight,
          ],
        };
        setSelected(
          middleOf(frozen === undefined ? shown : frozenPart(frozen, shown)),
        );
      }
    } else if (by !== undefined) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      const far: Pair = [by[0] * step, by[1] * step];
      setSelected(
        event.ctrlKey
          ? sizedBy(selected, far, deskOf(frozen))
          : movedBy(selected, far, deskOf(frozen)),
      );
    } else if (entered && grab === undefined) {
      event.preventDefault();
      actions.at(-1)?.pick(selected);
    }
  };

  // On the page's body, after any dialog already up, such as the launcher,
  // so it draws over that dialog and takes the pointer from it.
  return createPortal(
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: an application takes the keyboard
    <div
      aria-description="Or press Enter to select the middle of the screen. Arrow keys move the area, with Ctrl they size it, and with Shift they go further. Enter takes it."
      aria-label="Drag to select an area"
      className={deskStyles}
      // A press on any screen is on the picker, so it goes to no other screen;
      // see the shell's `useOverlays`.
      data-covers-desk=""
      data-leaving={open ? undefined : ""}
      data-selected={selected === undefined ? undefined : ""}
      inert={!open}
      onKeyDown={(event) => {
        if (event.key === "Tab") {
          keepTab(event);
        } else if (event.target === event.currentTarget) {
          onDeskKey(event);
        }
      }}
      onPointerDown={(event) => {
        const point = pointAt(event);
        setGrab(Grab.Corner(point));
        setSelected(rectangle(point, point));
      }}
      onPointerMove={(event) => {
        if (grab !== undefined) {
          setSelected(dragged(grab, pointAt(event), deskOf(frozen)));
        }
      }}
      onPointerUp={(event) => {
        if (grab !== undefined) {
          const region = dragged(grab, pointAt(event), deskOf(frozen));
          setGrab(undefined);
          setSelected(
            region.size[0] > 0 && region.size[1] > 0 ? region : undefined,
          );
        }
      }}
      onTransitionEnd={(event) => {
        if (
          !open &&
          event.target === event.currentTarget &&
          event.propertyName === "opacity"
        ) {
          onOpenChangeComplete(false);
        }
      }}
      ref={desk}
      role="application"
      // Focusable, so it can hold the keyboard.
      tabIndex={-1}
    >
      {frozen !== undefined && (
        <img
          alt="The desk"
          className={frozenStyles}
          draggable={false}
          src={frozen.frame}
          style={{
            height: `${String(frozen.desk.size[1])}px`,
            left: `${String(frozen.desk.position[0])}px`,
            // The shell's reset holds pictures to the page's width, which
            // narrows when a monitor goes.
            maxWidth: "none",
            top: `${String(frozen.desk.position[1])}px`,
            width: `${String(frozen.desk.size[0])}px`,
          }}
        />
      )}
      {selected !== undefined && (
        <div
          aria-label="Selected area"
          className={selectedStyles}
          data-grabbing={grab === undefined ? undefined : ""}
          onPointerDown={(event) => {
            event.stopPropagation();
            setGrab(Grab.Inside(pointAt(event), selected));
          }}
          role="group"
          style={{
            height: `${String(selected.size[1])}px`,
            left: `${String(selected.position[0])}px`,
            top: `${String(selected.position[1])}px`,
            width: `${String(selected.size[0])}px`,
          }}
        >
          {markup !== undefined &&
            selected.size[0] > 0 &&
            selected.size[1] > 0 &&
            markup.layer(selected)}
          <SizeTag height={selected.size[1]} width={selected.size[0]} />
          {CORNERS.map((corner) => (
            <span
              className={cornerStyles}
              data-corner={corner}
              key={corner}
              onPointerDown={(event) => {
                event.stopPropagation();
                setGrab(Grab.Corner(opposite(selected, corner)));
              }}
            />
          ))}
          {grab === undefined && markup !== undefined && (
            <div
              aria-label="Markup tools"
              className={toolsStyles}
              data-inside={selected.position[1] < BUTTONS_ROOM ? "" : undefined}
              onPointerDown={(event) => {
                event.stopPropagation();
              }}
              role="toolbar"
            >
              {markup.tools}
            </div>
          )}
          {grab === undefined && (
            <div
              aria-label="Selected area"
              className={buttonsStyles}
              data-inside={
                selected.position[1] + selected.size[1] + BUTTONS_ROOM >
                window.innerHeight
                  ? ""
                  : undefined
              }
              onPointerDown={(event) => {
                event.stopPropagation();
              }}
              role="toolbar"
            >
              <Button onClick={back} size="sm" variant="ghost">
                Back
              </Button>
              <Button onClick={cancel} size="sm" variant="outline">
                Cancel
              </Button>
              {actions.map(({ label, pick }, index) => (
                <Button
                  key={label}
                  onClick={() => {
                    pick(selected);
                  }}
                  size="sm"
                  variant={index === actions.length - 1 ? "primary" : "outline"}
                >
                  {label}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
      <p className={hintStyles}>
        Drag, or press Enter, to select an area. Escape goes back.
      </p>
      <p className={saidStyles} role="status">
        {selected !== undefined && grab === undefined && describe(selected)}
      </p>
    </div>,
    document.body,
  );
};

const CORNERS = [
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
] as const;

type Corner = (typeof CORNERS)[number];

/**
 * Turns Tab back at either end of the picker, which covers the page: the
 * controls under it stay out of reach.
 */
const keepTab = (event: KeyPress<HTMLElement>) => {
  const desk = event.currentTarget;
  const controls = [
    ...desk.querySelectorAll<HTMLElement>("button, input, textarea"),
  ].filter((control) => control.tabIndex >= 0 && !control.matches(":disabled"));
  const last = controls.at(-1) ?? desk;
  if (event.shiftKey && event.target === desk) {
    event.preventDefault();
    last.focus();
  } else if (event.target === (event.shiftKey ? (controls[0] ?? desk) : last)) {
    event.preventDefault();
    desk.focus({ preventScroll: true });
  }
};

const ARROWS: Readonly<Record<string, Pair>> = {
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
};

/** The middle half, each way, of `whole`. */
const middleOf = ({ position, size }: Region): Region => ({
  position: [
    Math.round(position[0] + size[0] / 4),
    Math.round(position[1] + size[1] / 4),
  ],
  size: [Math.round(size[0] / 2), Math.round(size[1] / 2)],
});

/** The desk in whole page pixels: `frozen`, or else the page, which spans it. */
const deskOf = (frozen: FrozenDesk | undefined): Region => {
  if (frozen === undefined) {
    return { position: [0, 0], size: [window.innerWidth, window.innerHeight] };
  } else {
    const [left, top] = frozen.desk.position;
    const [width, height] = frozen.desk.size;
    return rectangle(
      [Math.ceil(left), Math.ceil(top)],
      [Math.floor(left + width), Math.floor(top + height)],
    );
  }
};

/**
 * What `frozen` has of `screen`: all of it when it has none, as of a screen
 * that joined since.
 */
const frozenPart = (frozen: FrozenDesk, screen: Region): Region => {
  const desk = deskOf(frozen);
  return overlap(desk, screen) ?? desk;
};

/** Where `a` and `b` overlap, or `undefined` when they don't. */
const overlap = (a: Region, b: Region): Region | undefined => {
  const from: Pair = [
    Math.max(a.position[0], b.position[0]),
    Math.max(a.position[1], b.position[1]),
  ];
  const to: Pair = [
    Math.min(a.position[0] + a.size[0], b.position[0] + b.size[0]),
    Math.min(a.position[1] + a.size[1], b.position[1] + b.size[1]),
  ];
  return from[0] < to[0] && from[1] < to[1] ? rectangle(from, to) : undefined;
};

/** `region` moved, and kept on `desk`. */
const movedBy = (
  { position, size }: Region,
  by: Pair,
  desk: Region,
): Region => ({
  position: [
    clamp(
      position[0] + by[0],
      desk.position[0],
      desk.position[0] + desk.size[0] - size[0],
    ),
    clamp(
      position[1] + by[1],
      desk.position[1],
      desk.position[1] + desk.size[1] - size[1],
    ),
  ],
  size,
});

/** `region` with its bottom right corner moved, and kept on `desk`. */
const sizedBy = (
  { position, size }: Region,
  by: Pair,
  desk: Region,
): Region => ({
  position,
  size: [
    clamp(size[0] + by[0], 1, desk.position[0] + desk.size[0] - position[0]),
    clamp(size[1] + by[1], 1, desk.position[1] + desk.size[1] - position[1]),
  ],
});

/** `point`, or the nearest to it on `desk`. */
const nearest = (point: Pair, { position, size }: Region): Pair => [
  clamp(point[0], position[0], position[0] + size[0]),
  clamp(point[1], position[1], position[1] + size[1]),
];

const clamp = (value: number, least: number, most: number): number =>
  Math.max(least, Math.min(value, most));

/** A display's place, which comes as CSS lengths in pixels. */
const pixels = (length: string | number | undefined): number | undefined =>
  length === undefined ? undefined : Number.parseFloat(String(length));

const describe = ({ position, size }: Region): string =>
  `${String(size[0])} by ${String(size[1])} selected, ${String(position[0])} from the left, ${String(position[1])} from the top`;

const saidStyles = css({ srOnly: true });

const deskStyles = css({
  _starting: { opacity: 0 },
  "&[data-leaving]": {
    opacity: 0,
    transition: "opacity {durations.fast} {easings.in}",
  },
  "&[data-selected]": { backgroundColor: "transparent" },
  backgroundColor: "backdrop",
  cursor: "crosshair",
  inset: 0,
  opacity: 1,
  overflow: "hidden",
  position: "fixed",
  touchAction: "none",
  transition: "opacity {durations.normal} {easings.out}",
  userSelect: "none",
  zIndex: "modal",
});

// Placed by the desk's own position on the page, which is physical.
const frozenStyles = css({ pointerEvents: "none", position: "absolute" });

const hintStyles = css({
  backgroundColor: "card",
  borderRadius: "full",
  color: "foreground",
  fontSize: "sm",
  insetBlockStart: 4,
  insetInline: 0,
  margin: 0,
  marginInline: "auto",
  paddingBlock: 1,
  paddingInline: 4,
  pointerEvents: "none",
  position: "absolute",
  width: "fit-content",
});

// Shades the rest of the page, as the picker's preview shades the rest of
// the desk.
const selectedStyles = css({
  border: "{spacing.0.5} solid {colors.accent}",
  boxShadow: "0 0 0 100vmax {colors.backdrop}",
  cursor: "move",
  position: "absolute",
});

// Small while the area is drawn or dragged, then snapping out on a spring
// when it is let go.
const cornerStyles = css({
  "[data-grabbing] > &": { transform: "scale(0.5)" },
  "&[data-corner=bottom-left]": {
    cursor: "nesw-resize",
    insetBlockEnd: -1.5,
    insetInlineStart: -1.5,
  },
  "&[data-corner=bottom-right]": {
    cursor: "nwse-resize",
    insetBlockEnd: -1.5,
    insetInlineEnd: -1.5,
  },
  "&[data-corner=top-left]": {
    cursor: "nwse-resize",
    insetBlockStart: -1.5,
    insetInlineStart: -1.5,
  },
  "&[data-corner=top-right]": {
    cursor: "nesw-resize",
    insetBlockStart: -1.5,
    insetInlineEnd: -1.5,
  },
  backgroundColor: "accent",
  blockSize: 3,
  border: "{spacing.0.5} solid {colors.background}",
  borderRadius: "xs",
  inlineSize: 3,
  position: "absolute",
  transform: "scale(1)",
  transition: "transform {durations.springs.bouncy} {easings.springs.bouncy}",
});

// As the recording toolbar looks. Springs in when the area is let go.
const buttonsStyles = hstack({
  _starting: {
    opacity: 0,
    transform: "translateX(-50%) translateY(calc(-1 * {spacing.1})) scale(0.9)",
  },
  "&[data-inside]": { insetBlockEnd: 2, insetBlockStart: "auto" },
  backgroundColor: "card",
  border: "1px solid {colors.border}",
  borderRadius: "full",
  boxShadow: "{shadows.lifted}",
  cursor: "default",
  gap: 2,
  insetBlockStart: "calc(100% + {spacing.2})",
  insetInlineStart: "50%",
  opacity: 1,
  paddingBlock: 1,
  paddingInline: 2,
  position: "absolute",
  transform: "translateX(-50%)",
  transition:
    "opacity {durations.normal} {easings.out}, transform {durations.springs.snappy} {easings.springs.snappy}",
  whiteSpace: "nowrap",
});

// As the buttons look, above the area.
const toolsStyles = css({
  _starting: {
    opacity: 0,
    transform: "translateX(-50%) translateY({spacing.1}) scale(0.9)",
  },
  "&[data-inside]": { insetBlockEnd: "auto", insetBlockStart: 2 },
  backgroundColor: "card",
  border: "1px solid {colors.border}",
  borderRadius: "full",
  boxShadow: "{shadows.lifted}",
  cursor: "default",
  // Its own width, not what is left right of the area's middle.
  inlineSize: "max-content",
  insetBlockEnd: "calc(100% + {spacing.2})",
  insetInlineStart: "50%",
  opacity: 1,
  paddingBlock: 1,
  paddingInline: 3,
  position: "absolute",
  transform: "translateX(-50%)",
  transition:
    "opacity {durations.normal} {easings.out}, transform {durations.springs.snappy} {easings.springs.snappy}",
  whiteSpace: "nowrap",
});

/** Where `event` is on the page, in whole pixels. */
const pointAt = (event: PointerEvent): Pair => [
  Math.round(event.clientX),
  Math.round(event.clientY),
];

/** The area `grab` gives with the pointer at `point`, kept on `desk`. */
const dragged = (grab: Grab, point: Pair, desk: Region): Region => {
  switch (grab.kind) {
    case GrabKind.Corner:
      return rectangle(nearest(grab.anchor, desk), nearest(point, desk));
    case GrabKind.Inside:
      return movedBy(
        grab.before,
        [point[0] - grab.from[0], point[1] - grab.from[1]],
        desk,
      );
  }
};

/** The corner of `region` across from `corner`, which stays as it is dragged. */
const opposite = (region: Region, corner: Corner): Pair => {
  const [left, top] = region.position;
  const right = left + region.size[0];
  const bottom = top + region.size[1];
  switch (corner) {
    case "top-left":
      return [right, bottom];
    case "top-right":
      return [left, bottom];
    case "bottom-left":
      return [right, top];
    case "bottom-right":
      return [left, top];
  }
};

/** The rectangle with corners `a` and `b`. */
const rectangle = (a: Pair, b: Pair): Region => ({
  position: [Math.min(a[0], b[0]), Math.min(a[1], b[1])],
  size: [Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])],
});
