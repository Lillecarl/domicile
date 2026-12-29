import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { XIcon } from "@phosphor-icons/react/dist/ssr/X";
import type {
  ComponentProps,
  FocusEvent,
  KeyboardEvent,
  ReactElement,
  ReactNode,
  RefObject,
} from "react";
import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { css, cva } from "../../styled-system/css";
import { center, flex, hstack } from "../../styled-system/patterns";
import { useEasedHeight } from "../_control/ease-height";
import { useStableRef } from "../_control/useStableRef";
import { Button } from "../Button/Button";
import type { ExtendProps } from "../extend-props";
import { useScreenRegion } from "../Screen/DisplayProvider";
import type { Visit } from "./pin";
import { pinned, UNPINNED } from "./pin";
import { useSpringFrom } from "./useSpringFrom";
import "../stylesheet";

export type { Visit } from "./pin";
export const { createHandle } = BaseDialog;

/**
 * What dialogs inside spring from when they name no `origin`, such as the
 * window that asked for them.
 */
export const DialogOrigin = createContext<Element | undefined>(undefined);

/** How a dialog in a {@link PinnedDialog} is pinned; `undefined` outside one. */
const DialogPin = createContext<
  | {
      /** Whether the user is working on another screen. */
      away: boolean;
      /** Brings the user back to the dialog, for a press on it. */
      back: () => void;
    }
  | undefined
>(undefined);

/**
 * Where in the viewport the popup sits. Use `top` for launchers, command
 * palettes and find bars.
 */
export const PLACEMENTS = ["center", "top"] as const;
export type Placement = (typeof PLACEMENTS)[number];

/**
 * The popup's surface.
 *
 * `glass` is translucent with a blurred backdrop. It suits busy content
 * behind it, such as a desktop; over a flat page it looks like a pale card.
 */
export const SURFACES = ["card", "glass"] as const;
export type Surface = (typeof SURFACES)[number];

/**
 * The popup's width. `lg` fits rows with several columns, or a compact list
 * beside a preview; `xl` fits a roomy list beside a preview.
 */
export const SIZES = ["md", "lg", "xl"] as const;
export type Size = (typeof SIZES)[number];

const CloseButton = (props: ComponentProps<typeof Button>) => (
  <BaseDialog.Close render={<Button {...props} />} />
);

type Props = ExtendProps<
  typeof BaseDialog.Root,
  {
    children: ReactNode;
    /** Whether to draw the corner close button. */
    closeButton?: boolean | undefined;
    footer?: ReactNode | undefined;
    /**
     * What opening focuses, such as a `<webview>`, which is never picked by
     * itself. Without it, the first control.
     */
    initialFocus?: RefObject<HTMLElement | null> | undefined;
    /**
     * Whether what is inside stays mounted while closed, undrawn, such as a
     * `<webview>` that isn't done.
     */
    keepMounted?: boolean | undefined;
    /**
     * What the popup springs from and back into, such as the window that
     * asked or the button that opened it. Without one, `DialogOrigin`'s;
     * without that, it grows in place.
     */
    origin?: Element | undefined;
    placement?: Placement | undefined;
    /**
     * Whether to draw the popup. Turn it off to draw only the backdrop, e.g.
     * on monitors other than the one with keyboard focus.
     */
    popup?: boolean | undefined;
    /**
     * Whether closing focuses what had focus before it opened. Turn it off
     * when the caller places focus itself.
     */
    returnFocus?: boolean | undefined;
    /**
     * Name of the display to center the popup on and dim. Without it, a page
     * that spans several monitors centers it across all of them and dims them
     * all. Needs a `DisplayProvider`.
     */
    screen?: string | undefined;
    size?: Size | undefined;
    surface?: Surface | undefined;
    title?: ReactNode | undefined;
    /**
     * Whether `title` is for screen readers only, as when the popup's first
     * control already says what it is for.
     */
    titleHidden?: boolean | undefined;
    trigger?: ReactElement | undefined;
    /**
     * Whether to dim and block every screen, though the popup is on `screen`,
     * such as for a pick that could be on any of them.
     */
    wide?: boolean | undefined;
  }
>;

const ModalDialogComponent = ({
  children,
  closeButton = true,
  footer,
  initialFocus,
  keepMounted = false,
  origin: ownOrigin,
  placement = "center",
  popup = true,
  returnFocus = true,
  screen,
  size = "md",
  surface = "card",
  title,
  titleHidden = false,
  trigger,
  wide = false,
  onOpenChange,
  ...rootProps
}: Props) => {
  const { away, back, modality, popupFocused, region } = useDialogPin(
    screen,
    wide,
  );
  const openings = useOpenings(rootProps.open);
  const contextOrigin = useContext(DialogOrigin);
  const origin = ownOrigin ?? contextOrigin;
  const springFrom = useSpringFrom(origin);
  const [popupRef, attachPopup] = useStableRef(useEasedHeight(springFrom));
  useFocusLeavesOnClose(popupRef, rootProps.open);
  return (
    <BaseDialog.Root
      {...rootProps}
      {...modality}
      onOpenChange={(open, details) => {
        // Escape and focus on another screen are not for this dialog.
        if (away && !open && !ANSWERS.has(details.reason)) {
          details.cancel();
        } else {
          onOpenChange?.(open, details);
        }
      }}
    >
      {trigger !== undefined && <BaseDialog.Trigger render={trigger} />}
      <BaseDialog.Portal className={portalStyles} keepMounted={keepMounted}>
        {/*
        On the dialog's screen only, unless it is wide: its blur costs as much
        in the gaps between monitors as on them. base-ui's own clear backdrop
        covers the page, so a press on another screen still closes the dialog,
        unless it is pinned.
      */}
        <BaseDialog.Backdrop
          className={backdropStyles({ surface })}
          data-backdrop=""
          data-surface={surface}
          onPointerDown={back}
          style={wide ? undefined : region}
        />
        {/*
        A hidden popup, since closing completes when the popup closes.
        Without one the backdrop would stay and block every click.
      */}
        {!popup && <BaseDialog.Popup finalFocus={returnFocus} hidden />}
        {popup && (
          <BaseDialog.Viewport className={viewportStyles} style={region}>
            {/* Data attributes make the variant visible in the inspector and
            to tests. */}
            <BaseDialog.Popup
              className={popupStyles}
              data-origin={origin === undefined ? undefined : ""}
              data-placement={placement}
              data-size={size}
              data-surface={surface}
              finalFocus={returnFocus}
              initialFocus={initialFocus}
              onFocus={popupFocused}
              onKeyDown={moveFooterFocus}
              onKeyDownCapture={ignoreHeldPress}
              onPointerDown={back}
              ref={attachPopup}
            >
              {title !== undefined && titleHidden && (
                <BaseDialog.Title className={hiddenTitleStyles}>
                  {title}
                </BaseDialog.Title>
              )}
              {title !== undefined && !titleHidden && (
                <header
                  className={headerStyles({ hasCloseButton: closeButton })}
                >
                  <BaseDialog.Title className={titleStyles}>
                    {title}
                  </BaseDialog.Title>
                </header>
              )}
              {closeButton && (
                <span className={closeStyles}>
                  <BaseDialog.Close
                    render={
                      <Button label="Close" variant="ghost">
                        <XIcon />
                      </Button>
                    }
                  />
                </span>
              )}
              <div
                className={bodyStyles({
                  hasCloseButton: closeButton,
                  hasFooter: footer !== undefined,
                  hasTitle: title !== undefined && !titleHidden,
                })}
              >
                {/*
                Keyed to the opening: reopened before its exit animation
                ends, the popup never unmounts, and would keep the last
                opening's state.
              */}
                <Fragment key={openings}>{children}</Fragment>
              </div>
              {footer !== undefined && (
                <footer className={footerStyles}>{footer}</footer>
              )}
            </BaseDialog.Popup>
          </BaseDialog.Viewport>
        )}
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
};

/**
 * How a dialog on `screen` follows the {@link PinnedDialog} around it. For a
 * dialog that is not a {@link ModalDialog}, which does this itself.
 */
export const useDialogPin = (screen: string | undefined, wide = false) => {
  const region = useScreenRegion(screen);
  const context = useContext(DialogPin);
  // Pinned to its screen, it leaves the others to the user.
  const pin = wide || region === undefined ? undefined : context;
  const away = pin?.away === true;
  const { popupFocused } = useFocusOnReturn(away);
  return {
    /** Whether the user is working on another screen. */
    away,
    /** Brings the user back, for a press on the dialog. */
    back: pin?.back,
    /** For base-ui's `Dialog.Root`. */
    modality:
      pin === undefined
        ? {}
        : { modal: away ? (false as const) : ("trap-focus" as const) },
    /** The popup's `onFocus`. */
    popupFocused,
    /** Where `screen` is on the page. */
    region,
  };
};

/** The ways to close a dialog that are the user's answer to it. */
const ANSWERS: ReadonlySet<string> = new Set(["close-press", "none"]);

/**
 * Remembers what in the popup had the focus, and focuses it again when the
 * user is no longer `away`.
 */
const useFocusOnReturn = (away: boolean) => {
  const last = useRef<Element | undefined>(undefined);
  useEffect(
    () =>
      away
        ? () => {
            if (last.current instanceof HTMLElement) {
              last.current.focus({ preventScroll: true });
            }
          }
        : undefined,
    [away],
  );
  return {
    popupFocused: (event: FocusEvent) => {
      last.current = event.target;
    },
  };
};

/**
 * Takes the focus out of `popup` as it closes. The popup stays drawn for its
 * exit animation, and would answer keys meant for what is behind it.
 */
const useFocusLeavesOnClose = (
  popup: RefObject<HTMLElement | null>,
  open: boolean | undefined,
) => {
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (
      open === false &&
      focused instanceof HTMLElement &&
      popup.current?.contains(focused) === true
    ) {
      focused.blur();
    }
  }, [open, popup]);
};

/** Counts the times `open` turned on, so each opening can key fresh content. */
const useOpenings = (open: boolean | undefined) => {
  const [seen, setSeen] = useState(open);
  const [openings, setOpenings] = useState(0);
  if (open !== seen) {
    setSeen(open);
    if (open === true) {
      setOpenings((count) => count + 1);
    }
  }
  return openings;
};

export const ModalDialog = Object.assign(ModalDialogComponent, {
  Close: BaseDialog.Close,
  CloseButton,
});

type PinnedProps = {
  /** Draws the dialog, a {@link ModalDialog}, on `screen`. */
  children: (screen: string | undefined) => ReactNode;
  /** The screen with keyboard focus. */
  focused: string | undefined;
  /**
   * Takes the keyboard for the dialog on `screen`, until the returned function
   * is called. Released while the user is on another screen.
   */
  hold?: ((screen: string | undefined) => () => void) | undefined;
  /** Called when the user goes to another screen. */
  onAway?: (() => void) | undefined;
  open: boolean;
  /** The screen to open on, instead of `focused`. */
  opensOn?: string | undefined;
  /** The last screen the user went to on purpose. A new object is a new visit. */
  visit?: Visit | undefined;
  /** Whether the dialog is `wide`, so there is no other screen to go to. */
  wide?: boolean | undefined;
};

/**
 * Keeps a dialog on the screen it opened on, and leaves the other screens
 * usable. A press or a key that goes to one of them gives it the keyboard,
 * and going back to the dialog's screen returns it. A dialog whose screen is
 * unplugged moves to the focused one.
 */
export const PinnedDialog = ({
  children,
  focused,
  hold,
  onAway,
  open,
  opensOn,
  visit,
  wide = false,
}: PinnedProps) => {
  const [pin, setPin] = useState(UNPINNED);
  const gone =
    useScreenRegion(pin.screen) === undefined && pin.screen !== undefined;
  const next = pinned(pin, { focused, gone, open, opensOn, visit, wide });
  if (next !== pin) {
    setPin(next);
  }
  const { away, screen } = pin;
  const held = open && pin.seen.open && !away;
  useEffect(() => (held ? hold?.(screen) : undefined), [held, hold, screen]);
  const left = useEffectEvent(() => {
    onAway?.();
  });
  useEffect(() => {
    if (away) {
      left();
    }
  }, [away]);
  const context = useMemo(
    () => ({
      away,
      back: () => {
        setPin((was) => (was.away ? { ...was, away: false } : was));
      },
    }),
    [away],
  );
  return <DialogPin value={context}>{children(screen)}</DialogPin>;
};

// One layer per dialog, so a dialog opened over another, such as the
// screenshot dialog over the launcher, dims all of it rather than drawing its
// backdrop between the other's backdrop and popup.
const portalStyles = css({
  position: "relative",
  zIndex: "modal",
});

// Values are literals so Panda's static extractor can see them.
const backdropStyles = cva({
  base: css.raw({
    _starting: {
      opacity: 0,
    },
    "&[data-ending-style]": {
      opacity: 0,
      transition: "opacity {durations.fast} {easings.in}",
    },
    inset: 0,
    opacity: 1,
    position: "fixed",
    transition: "opacity {durations.normal} {easings.out}",
    zIndex: "modalBackdrop",
  }),
  variants: {
    surface: {
      card: {
        backdropFilter: "blur({spacing.0.5})",
        backgroundColor: "backdrop",
      },
      // A lighter scrim and stronger blur, so content stays visible through
      // the glass popup.
      glass: {
        // Frosted while the shell's `frost` effect may draw; see `FROST`.
        _frost: {
          backdropFilter:
            "blur({spacing.2.5}) saturate(140%) domicile-shader(frost, 1, var(--device-pixel-ratio))",
        },
        backdropFilter: "blur({spacing.2.5}) saturate(140%)",
        backgroundColor:
          "color-mix(in oklab, {colors.backdrop} 55%, transparent)",
      },
    },
  },
});

// A size container, so `cq*` units are relative to the screen, not a page
// that may span several.
const viewportStyles = center({
  containerType: "size",
  inset: 0,
  overflowY: "auto",
  paddingBlock: "4vh",
  position: "fixed",
  zIndex: "modal",
});

// base-ui's attributes rather than `_starting`: the origin is measured as the
// popup mounts, which would spend `@starting-style` before it is known. No
// transition while starting, so setting the origin jumps there.
const popupStyles = flex({
  "&[data-ending-style]": {
    opacity: 0,
    transform: "translateY({spacing.2}) scale(0.98)",
    transition:
      "opacity {durations.fast} {easings.in}, transform {durations.springs.snappy} {easings.springs.snappy}",
  },
  "&[data-origin]:is([data-starting-style], [data-ending-style])": {
    transform: "translate(var(--origin-x), var(--origin-y)) scale(0.5)",
  },
  // Replaces the start auto margin with an offset relative to the screen.
  "&[data-placement=top]": {
    marginBlockEnd: "auto",
    marginBlockStart: "8cqh",
  },
  "&[data-size=lg]": {
    inlineSize: "min({spacing.220}, 92cqw)",
  },
  "&[data-size=xl]": {
    inlineSize: "min({spacing.320}, 92cqw)",
  },
  "&[data-starting-style]": {
    opacity: 0,
    transform: "translateY({spacing.3}) scale(0.96)",
    transition: "none",
  },
  "&[data-surface=glass]": {
    _before: {
      background:
        "linear-gradient(90deg, transparent, {colors.glassSheen}, transparent)",
      blockSize: "1px",
      content: '""',
      insetBlockStart: 0,
      insetInline: 0,
      position: "absolute",
    },
    backdropFilter: "blur({spacing.5}) saturate(180%)",
    backgroundColor: "glass",
    borderColor: "glassEdge",
  },
  // Makes form controls translucent on glass. Controls mark their element
  // with `data-control`, so its parent is the wrapper that paints the
  // background. The descendant selector outranks the wrapper's own class
  // regardless of order (see `_control/wrapperBase.ts`).
  "&[data-surface=glass] :has(> [data-control]):not([data-flush])": {
    backgroundColor:
      "color-mix(in oklab, {colors.background} 45%, transparent)",
  },
  backgroundColor: "card",
  border: "1px solid {colors.border}",
  borderRadius: "{spacing.3.5}",
  boxShadow: "modal",
  direction: "column",
  inlineSize: "min({spacing.120}, 92cqw)",
  marginBlock: "auto",
  opacity: 1,
  outlineStyle: "none",
  position: "relative",
  transform: "translateY(0) scale(1)",
  transition:
    "opacity {durations.normal} {easings.out}, transform {durations.springs.smooth} {easings.springs.smooth}",
});

// The inline end clears the close button when there is one. Values are
// literals so Panda's static extractor can see them.
const headerStyles = cva({
  base: flex.raw({
    align: "center",
    flexShrink: 0,
    paddingBlockEnd: 1,
    paddingBlockStart: 4,
    paddingInlineStart: 5,
  }),
  variants: {
    hasCloseButton: {
      false: { paddingInlineEnd: 5 },
      true: { paddingInlineEnd: 12 },
    },
  },
});

const titleStyles = css({
  color: "foreground",
  fontSize: "md",
  fontVariantNumeric: "tabular-nums",
  fontWeight: "semibold",
  lineHeight: "snug",
  margin: 0,
});

const hiddenTitleStyles = css({ srOnly: true });

const closeStyles = css({
  insetBlockStart: 3,
  insetInlineEnd: 3,
  position: "absolute",
});

// Takes the height the header and footer leave, clipping what doesn't fit while
// the popup eases to its contents' height, so the footer stays at its bottom.
// Without a title, the top padding clears the close button if there is one.
// Without a footer, the bottom padding is larger. Values are literals so
// Panda's static extractor can see them.
const bodyStyles = cva({
  base: {
    alignItems: "stretch",
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    gap: 4,
    minBlockSize: 0,
    overflow: "clip",
    paddingInline: 5,
  },
  compoundVariants: [
    { css: { paddingBlockStart: 10 }, hasCloseButton: true, hasTitle: false },
    { css: { paddingBlockStart: 6 }, hasCloseButton: false, hasTitle: false },
  ],
  variants: {
    hasCloseButton: {
      false: {},
      true: {},
    },
    hasFooter: {
      false: { paddingBlockEnd: 6 },
      true: { paddingBlockEnd: 5 },
    },
    hasTitle: {
      false: {},
      true: { paddingBlockStart: 4 },
    },
  },
});

const footerStyles = hstack({
  flexShrink: 0,
  gap: 2,
  justify: "flex-end",
  paddingBlockEnd: 4,
  paddingBlockStart: 3,
  paddingInline: 4,
});

/**
 * Keeps a held Enter or Space from pressing what has focus: one held as the
 * dialog opens would answer it before the user reads it. Both still type.
 */
const ignoreHeldPress = (event: KeyboardEvent<HTMLElement>) => {
  const { target } = event;
  const presses =
    (event.key === "Enter" && !takesNewLines(target)) ||
    (event.key === " " && target instanceof HTMLButtonElement);
  if (event.repeat && presses) {
    event.preventDefault();
    event.stopPropagation();
  }
};

const takesNewLines = (target: EventTarget): boolean =>
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLElement && target.isContentEditable);

/**
 * Moves focus between the footer's enabled buttons on Left, Right, Home and
 * End, when one of them has focus. Left and Right wrap. Focus only moves, so
 * no key here answers a dialog.
 */
const moveFooterFocus = (event: KeyboardEvent<HTMLElement>) => {
  const buttons = [
    ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
      ":scope > footer button:not(:disabled)",
    ),
  ];
  const targets: readonly EventTarget[] = buttons;
  const index = targets.indexOf(event.target);
  if (index !== -1) {
    const target = footerKeyTarget(
      event.key,
      buttons,
      index,
      getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1,
    );
    if (target !== undefined) {
      event.preventDefault();
      target.focus();
    }
  }
};

/**
 * The button `key` moves to from `buttons[index]`, or `undefined` for other
 * keys. `right` is what a step to the right adds to an index.
 */
const footerKeyTarget = (
  key: string,
  buttons: HTMLButtonElement[],
  index: number,
  right: -1 | 1,
): HTMLButtonElement | undefined => {
  switch (key) {
    case "ArrowLeft":
      return buttons.at((index - right) % buttons.length);
    case "ArrowRight":
      return buttons.at((index + right) % buttons.length);
    case "Home":
      return buttons.at(0);
    case "End":
      return buttons.at(-1);
    default:
      return undefined;
  }
};
