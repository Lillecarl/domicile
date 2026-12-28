import { UnlockRefusal } from "@domicile-desktop/sdk/system";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import {
  useDisplays,
  useScreenRegion,
} from "@domicile-desktop/sdk-component-library/DisplayProvider";
import { Input } from "@domicile-desktop/sdk-component-library/Input";
import { PopoverContainer } from "@domicile-desktop/sdk-component-library/Popover";
import { ArrowRightIcon } from "@phosphor-icons/react/dist/ssr/ArrowRight";
import { LockIcon } from "@phosphor-icons/react/dist/ssr/Lock";
import type { ReactNode } from "react";
import { memo, useEffect, useRef, useState } from "react";

import { css, cva } from "../styled-system/css";
import { hstack, vstack } from "../styled-system/patterns";
import { LockClock } from "./LockClock";
import { uptime, useUptime } from "./uptime";
import type { Refused } from "./useLocked";

/** The field's label, also used by tests to find it. */
const PASSPHRASE = "Passphrase";

/** How long a typed passphrase waits for the next key before it is dropped. */
const DROPPED_AFTER_MS = 30_000;

/**
 * One field and what is typed in it. Each lock and each attempt gets a new
 * one: see docs/SHELL-IDLE-AND-LOCK.md.
 */
type Entry = {
  /** The field's React key. */
  id: number;
  /** Whether anything was typed in it, even if it is empty again. */
  touched: boolean;
  typed: string;
};

/** The entry after `was`: an empty field that was never typed in. */
const nextEntry = (was: Entry): Entry => ({
  id: was.id + 1,
  touched: false,
  typed: "",
});

type Props = {
  /** Whether the compositor says the desktop is locked. */
  locked: boolean;
  /** Whether a submitted passphrase is awaiting the compositor's answer. */
  checking: boolean;
  /** How many passphrases the compositor has refused; see `useLocked`. */
  refusals: number;
  /** Why the compositor last refused one, when it said; see `useLocked`. */
  refused?: Refused | undefined;
  /**
   * Submit a passphrase to the compositor.
   *
   * Success arrives as {@link locked} turning off; failure as {@link refusals}
   * going up.
   */
  onUnlock: (passphrase: string) => void;
  /** Drawn across the top of each screen, such as `LockBar`. */
  bar?: ((screen: string) => ReactNode) | undefined;
  /**
   * A picture an application set for the lock screen through the Wallpaper
   * portal, as a URL. Covers each screen in place of the blurred desktop.
   */
  picture?: string | undefined;
  /** The screen to ask for the passphrase on: the one with the keyboard. */
  screen: string;
  /** The clock the wait counts down on; injectable for tests. */
  now?: typeof uptime | undefined;
};

/**
 * The lock screen: a full-desktop sheet with a passphrase field.
 *
 * The sheet catches input over the whole page, but only each screen is
 * blurred: a blur over the gaps between monitors costs as much as one over
 * the monitors themselves.
 *
 * The compositor holds the lock and stops injecting this page's input into the
 * Wayland seat while locked. This component holds no lock state; it only draws
 * over the desktop and sends the passphrase, so reloading the page cannot
 * unlock it. See docs/LOCK.md.
 *
 * It stays mounted and is `inert` while unlocked so it can fade in and out;
 * once faded it is `display: none`, so it never catches clicks on the desktop.
 *
 * While locked, the field always has focus, since nothing else takes keys,
 * except while a panel `bar` opened is open. One guard enforces it; see
 * `holdKeyboard`.
 *
 * Nothing dismisses it except unlocking: not Escape, an outside click or
 * submit. That is why it does not use `ModalDialog`.
 */
export const Lock = memo(
  ({
    bar,
    checking,
    locked,
    now = uptime,
    onUnlock,
    picture,
    refusals,
    refused,
    screen,
  }: Props) => {
    const displays = useDisplays();
    const [entry, setEntry] = useState<Entry>({
      id: 0,
      touched: false,
      typed: "",
    });
    const [wrong, setWrong] = useState(false);
    // `null` is React's value for a ref with no element.
    const [field, setField] = useState<HTMLInputElement | null>(null);
    const [panels, setPanels] = useState<HTMLDivElement | null>(null);

    // A new field on unlock: the sheet stays mounted to fade out.
    useEffect(() => {
      if (!locked) {
        setEntry(nextEntry);
        setWrong(false);
      }
    }, [locked]);

    // What had the keyboard as the desktop locked, such as the launcher's
    // search. A window is not that: it lets go before this runs, leaving the
    // body, and takes its keyboard back itself (see `BrowserWindow`).
    const kept = useRef<Element | null>(null);
    useEffect(() => {
      if (locked) {
        kept.current = document.activeElement;
      } else if (
        kept.current instanceof HTMLElement &&
        kept.current !== document.body
      ) {
        kept.current.focus({ preventScroll: true });
      }
    }, [locked]);

    // While locked, keep the keyboard in the field, and give it to each new one.
    useEffect(
      () => (locked ? holdKeyboard(field, panels) : undefined),
      [field, locked, panels],
    );

    // Drop what somebody typed and walked away from.
    useEffect(() => {
      if (entry.touched && !checking) {
        const dropping = setTimeout(() => {
          setEntry(nextEntry);
        }, DROPPED_AFTER_MS);
        return () => {
          clearTimeout(dropping);
        };
      } else {
        return undefined;
      }
    }, [checking, entry]);

    // A new field on a refusal, so a wrong guess is not left on a locked
    // screen.
    useEffect(() => {
      if (refusals > 0) {
        setEntry(nextEntry);
        setWrong(true);
      }
    }, [refusals]);

    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: the sheet is not a control and is not being made into one — these keep the focus in the field, which is the only thing on a locked desk to type into
      // biome-ignore lint/a11y/noNoninteractiveElementInteractions: the same handlers, and the same reason
      <div
        className={sheetStyles}
        inert={!locked}
        {...(locked ? MODAL : undefined)}
        // Keep focus in the field. The button still submits on click, and Tab has
        // nowhere else to go.
        onKeyDown={(event) => {
          if (event.key === "Tab") {
            event.preventDefault();
          }
        }}
        onMouseDown={(event) => {
          if (!keepsFocus(event.target, field, panels)) {
            event.preventDefault();
          }
        }}
      >
        {displays === undefined ? (
          // The whole page until the host describes the screens, so a desk
          // that locks while starting is not left readable.
          <Veil locked={locked} screen={undefined} />
        ) : (
          displays.map(({ name }) => (
            <Veil key={name} locked={locked} screen={name} />
          ))
        )}
        {picture !== undefined &&
          (displays === undefined ? (
            <LockPicture picture={picture} screen={undefined} />
          ) : (
            displays.map(({ name }) => (
              <LockPicture key={name} picture={picture} screen={name} />
            ))
          ))}
        <div
          className={contentStyles}
          data-lock-content=""
          style={useScreenRegion(screen)}
        >
          <LockClock locked={locked} />
          <div className={entryStyles}>
            <form
              className={formStyles({ shaken: shaken(refusals), wrong })}
              data-surface="glass"
              onSubmit={(event) => {
                // Prevent navigation: reloading would drop the connection the
                // shell runs on.
                event.preventDefault();
                // One submission at a time; the compositor drops a second one
                // sent while the first is being checked, and refuses one sent
                // during the wait unchecked.
                if (!checking && secondsUntil(refused, now()) === 0) {
                  onUnlock(entry.typed);
                }
              }}
            >
              <Input
                aria-label={PASSPHRASE}
                key={entry.id}
                name="passphrase"
                onChange={(event) => {
                  const typed = event.target.value;
                  setEntry((was) => ({ id: was.id, touched: true, typed }));
                  setWrong(false);
                }}
                placeholder={PASSPHRASE}
                prefixIcon={<LockIcon />}
                // Read-only while checking, so the screen shows what is being
                // checked.
                readOnly={checking}
                ref={setField}
                rounded
                size="lg"
                // Keep the passphrase hidden from anyone looking at the screen.
                type="password"
                value={entry.typed}
              />
              <Button
                label="Unlock"
                loading={checking}
                rounded
                size="lg"
                type="submit"
              >
                <ArrowRightIcon />
              </Button>
            </form>
            {locked && (
              <RefusalNote
                // A new note per refusal, so each is said with its own wait,
                // which is told before the refusal is counted.
                key={refused?.retryAt ?? refusals}
                now={now}
                refused={refused}
                wrong={wrong}
              />
            )}
          </div>
        </div>
        {/*
        After the content, which covers a whole screen, so the bar is on top.
        Only while locked: the desktop's own bar has the same controls.
      */}
        {locked && bar !== undefined && (
          <PopoverContainer value={panels ?? undefined}>
            {(displays ?? []).map(({ name }) => (
              <BarRegion key={name} screen={name}>
                {bar(name)}
              </BarRegion>
            ))}
          </PopoverContainer>
        )}
        {/* Last, so the bar's panels draw over everything on the sheet. */}
        <div ref={setPanels} />
      </div>
    );
  },
);

/** Tells a screen reader that the desktop behind the sheet is off limits. */
const MODAL = { "aria-label": "Locked", "aria-modal": true, role: "dialog" };

/**
 * Why the last passphrase was refused, and the wait left. Its own component,
 * mounted only while locked, so the countdown's tick redraws only this.
 */
const RefusalNote = ({
  now,
  refused,
  wrong,
}: {
  now: typeof uptime;
  refused: Refused | undefined;
  wrong: boolean;
}) => {
  const wait = secondsUntil(refused, useUptime(now));
  // A screen reader says an alert again whenever its text changes, so it gets
  // the whole wait once and the countdown is only drawn.
  const [fullWait] = useState(wait);
  return wrong || wait > 0 ? (
    <>
      <p aria-hidden className={refusalStyles}>
        {refusalText(refused?.refusal, wait)}
      </p>
      <p className={saidStyles} role="alert">
        {refusalText(refused?.refusal, fullWait)}
      </p>
    </>
  ) : undefined;
};

/**
 * The bar on display `screen`. `data-screen` keeps its panels on that
 * screen, as `<Screen>` does.
 */
const BarRegion = ({
  children,
  screen,
}: {
  children: ReactNode;
  screen: string;
}) => (
  <div
    className={barRegionStyles}
    data-screen={screen}
    style={useScreenRegion(screen)}
  >
    <div className={barStyles}>{children}</div>
  </div>
);

/**
 * The blurred veil over display `screen`, or the whole page. Data attribute
 * for tests.
 *
 * It fades in as the desk locks. One that arrives on a locked desk, such as
 * after a reload or for a monitor just plugged in, is there at once: the fade
 * would leave the windows under it readable.
 */
const Veil = ({
  locked,
  screen,
}: {
  locked: boolean;
  screen: string | undefined;
}) => {
  const [atOnce, setAtOnce] = useState(locked);
  if (atOnce && !locked) {
    setAtOnce(false);
  }
  return (
    <div
      className={veilStyles({ atOnce })}
      data-veil=""
      style={useScreenRegion(screen)}
    />
  );
};

/**
 * The lock screen's picture on display `screen`, or the whole page. Data
 * attribute for tests.
 */
const LockPicture = ({
  picture,
  screen,
}: {
  picture: string;
  screen: string | undefined;
}) => (
  // Empty `alt` because the picture is decorative.
  <img
    alt=""
    className={pictureStyles}
    data-lock-picture=""
    src={picture}
    style={useScreenRegion(screen)}
  />
);

// Above everything, including modal panels like the launcher, so nothing can
// take input over the lock. `lock` is the preset's z-index token for it. One
// sheet spans every display, since the page is the whole desktop. It paints
// nothing itself; its veils and content fade.
//
// `allow-discrete` delays `display: none` until the fade ends. Only while inert:
// run on the way in too, it leaves the field undrawn for a moment, and a field
// that is not drawn refuses the focus.
const sheetStyles = css({
  "&[inert]": {
    display: "none",
    transition: "display {durations.slowest} allow-discrete",
  },
  inset: 0,
  position: "fixed",
  zIndex: "lock",
});

// One screen's veil. The desktop shows through blurred rather than hidden:
// the blur keeps it unreadable. The tint and vignette keep the clock legible.
//
// It fades and blurs in and out together. The veil fades itself rather than
// the sheet, since a parent below full opacity would leave its blur nothing
// to blur. The whole sheet, narrowed to a monitor by the region from
// `useScreenRegion`.
const veilStyles = cva({
  base: {
    "[inert] > &": {
      backdropFilter: "blur(0) saturate(100%)",
      opacity: 0,
    },
    backdropFilter: "blur({spacing.16}) saturate(160%)",
    backgroundColor:
      "color-mix(in oklab, {colors.background} 20%, transparent)",
    backgroundImage:
      "radial-gradient(ellipse at center, transparent 40%, color-mix(in oklab, {colors.background} 50%, transparent))",
    inset: 0,
    opacity: 1,
    position: "absolute",
  },
  variants: {
    atOnce: {
      false: {
        _starting: {
          backdropFilter: "blur(0) saturate(100%)",
          opacity: 0,
        },
        transition:
          "opacity {durations.slowest} {easings.out}, backdrop-filter {durations.slowest} {easings.out}",
      },
    },
  },
});

// Over the veils, so the picture shows sharp, and fading with them. Cropped
// to the monitor's shape.
const pictureStyles = css({
  _starting: { opacity: 0 },
  "[inert] > &": { opacity: 0 },
  blockSize: "100%",
  inlineSize: "100%",
  inset: 0,
  objectFit: "cover",
  opacity: 1,
  position: "absolute",
  transition: "opacity {durations.slowest} {easings.out}",
});

// A whole screen, over the content's, that lets the pointer through to the
// field everywhere but the bar.
const barRegionStyles = css({
  pointerEvents: "none",
  position: "absolute",
});

// Fades in with the veils.
const barStyles = css({
  _starting: { opacity: 0 },
  opacity: 1,
  pointerEvents: "auto",
  transition: "opacity {durations.slowest} {easings.out}",
});

// The clock and field spring up as the desktop blurs, and sink, quicker, as it
// clears. Centered on one screen, narrowed by the region from
// `useScreenRegion`, since the page's center can fall between monitors.
const contentStyles = vstack({
  _starting: {
    opacity: 0,
    transform: "translateY({spacing.6}) scale(0.97)",
  },
  "[inert] > &": {
    opacity: 0,
    transform: "translateY({spacing.6}) scale(0.97)",
    transition:
      "opacity {durations.slow} {easings.in}, transform {durations.springs.snappy} {easings.springs.snappy}",
  },
  gap: 10,
  inset: 0,
  justifyContent: "center",
  opacity: 1,
  // Positioned, so it draws over the veils before it.
  position: "absolute",
  transform: "none",
  transition:
    "opacity {durations.slowest} {easings.out}, transform {durations.springs.smooth} {easings.springs.smooth}",
});

// Positioned under the pane, so showing a refusal does not move the clock.
const entryStyles = css({
  position: "relative",
});

const saidStyles = css({ srOnly: true });

// A glass pane (see `ModalDialog`) around the field and button.
//
// A refusal shakes it and outlines it in `danger` until the user types again.
// There are two identical shake keyframes, alternated, because an animation
// whose name does not change does not replay. See `shaken`.
const formStyles = cva({
  base: hstack.raw({
    _before: {
      background:
        "linear-gradient(90deg, transparent, {colors.glassSheen}, transparent)",
      blockSize: "1px",
      content: '""',
      insetBlockStart: 0,
      insetInline: 6,
      position: "absolute",
    },
    "& :has(> [data-control])": {
      backgroundColor:
        "color-mix(in oklab, {colors.background} 45%, transparent)",
    },
    "& > :first-child": {
      flex: 1,
    },
    animationDuration: "{durations.slowest}",
    animationTimingFunction: "{easings.out}",
    backdropFilter: "blur({spacing.6}) saturate(180%)",
    backgroundColor: "glass",
    border: "1px solid {colors.glassEdge}",
    borderRadius: "full",
    boxShadow: "modal",
    gap: 2,
    inlineSize: 96,
    padding: 2,
    position: "relative",
    transition: "border-color {durations.normal} {easings.out}",
  }),
  variants: {
    shaken: {
      again: { animationName: "lockRefusedAgain" },
      never: {},
      once: { animationName: "lockRefused" },
    },
    wrong: {
      false: {},
      true: {
        borderColor: "color-mix(in oklab, {colors.danger} 70%, transparent)",
      },
    },
  },
});

const refusalStyles = css({
  color: "danger",
  fontSize: "sm",
  fontWeight: "medium",
  insetBlockStart: "100%",
  insetInline: 0,
  marginBlockStart: 3,
  position: "absolute",
  textAlign: "center",
  textShadow: "textOverPhoto",
});

/**
 * Holds focus in `field` until the returned function is called. The one place
 * the lock screen's focus is kept.
 *
 * The rule: `field` has focus unless a panel is open in `panels`. It is
 * checked now, so the first key typed is not lost, again once the change that
 * locked the desk has finished, and after anything that can move focus:
 *
 * - focus landing elsewhere (`focusin`),
 * - focus leaving the field, including to nothing or to a `<webview>`'s page,
 *   which moves no focus in this document (`focusout`),
 * - the page regaining the keyboard (window `focus`),
 * - the page losing it (window `blur`), since an unfocused page moves focus with
 *   no `focusin` or `focusout`,
 * - a panel closing, which drops its focus to nothing (`panels` changing),
 * - a key, checked before it lands so it types into the field (`keydown`).
 *
 * Focus is taken back once a focus change has finished, not from inside it.
 * Focusing the field from inside the change re-enters it: when it was a
 * `<webview>` taking focus, the engine then hands its page the focus after the
 * field took it, and the field holds the keys without being drawn focused.
 *
 * Locking can itself happen inside such a change: React runs the effect that
 * calls this when a focus event arrives before it has. That is why one more
 * check follows the first.
 */
const holdKeyboard = (
  field: HTMLInputElement | null,
  panels: HTMLDivElement | null,
): (() => void) => {
  const hold = () => {
    if (field !== null && !panelOpen(panels) && !hasFocus(field)) {
      // The engine ignores `focus()` on the document's active element, even
      // when it is not focused.
      if (document.activeElement === field) {
        field.blur();
      }
      field.focus();
    }
  };
  let pending: ReturnType<typeof setTimeout> | undefined;
  const holdLater = () => {
    clearTimeout(pending);
    pending = setTimeout(hold);
  };
  const panelsChanged = new MutationObserver(holdLater);
  if (panels !== null) {
    panelsChanged.observe(panels, { childList: true });
  }
  hold();
  document.addEventListener("focusin", holdLater, true);
  document.addEventListener("focusout", holdLater, true);
  window.addEventListener("focus", holdLater);
  window.addEventListener("blur", holdLater);
  window.addEventListener("keydown", hold, true);
  holdLater();
  return () => {
    clearTimeout(pending);
    panelsChanged.disconnect();
    document.removeEventListener("focusin", holdLater, true);
    document.removeEventListener("focusout", holdLater, true);
    window.removeEventListener("focus", holdLater);
    window.removeEventListener("blur", holdLater);
    window.removeEventListener("keydown", hold, true);
  };
};

/**
 * Whether `field` has focus and is drawn focused. A `<webview>`'s page can
 * hold the keyboard while `field` is still the document's active element.
 */
const hasFocus = (field: HTMLInputElement): boolean =>
  document.activeElement === field && field.matches(":focus");

/** Whether a panel the bar opened is open, or still closing. */
const panelOpen = (panels: HTMLDivElement | null): boolean =>
  panels !== null && panels.childElementCount > 0;

/**
 * Whether a press on `target` may move focus: onto the field, or in a panel
 * the bar opened.
 */
const keepsFocus = (
  target: EventTarget | null,
  field: HTMLInputElement | null,
  panels: HTMLDivElement | null,
): boolean =>
  target === field ||
  (target instanceof Node && panels?.contains(target) === true);

/** Which shake keyframes to use for the {@link refusals}th refusal. */
const shaken = (refusals: number): "never" | "once" | "again" => {
  if (refusals === 0) {
    return "never";
  } else {
    return refusals % 2 === 1 ? "once" : "again";
  }
};

/** Whole seconds, rounded up, until the compositor takes a passphrase. */
const secondsUntil = (refused: Refused | undefined, now: number): number =>
  refused === undefined
    ? 0
    : Math.max(0, Math.ceil((refused.retryAt - now) / 1000));

/**
 * What the lock screen says of a refusal. A compositor that did not say why
 * refused a wrong passphrase.
 */
const refusalText = (
  refusal: UnlockRefusal | undefined,
  wait: number,
): string => {
  const retry = wait > 0 ? `. Try again in ${wait.toString()} s` : "";
  switch (refusal) {
    case undefined:
    case UnlockRefusal.WrongPassphrase:
      return `Wrong passphrase${retry}`;
    case UnlockRefusal.Unverifiable:
      return "This desktop could not check the passphrase";
    case UnlockRefusal.TooSoon:
      return `Too many tries${retry}`;
  }
};
