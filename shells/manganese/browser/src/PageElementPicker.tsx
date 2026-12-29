import type { DomicilePointedElement } from "@domicile-desktop/sdk/domicile-host";
import { logger } from "@domicile-desktop/sdk/logger";
import { AnimatedCloseIcon } from "@domicile-desktop/sdk-component-library/AnimatedCloseIcon";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { IconButton } from "@domicile-desktop/sdk-component-library/IconButton";
import { Textarea } from "@domicile-desktop/sdk-component-library/Textarea";
import type { RefCallback } from "react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { css, cva } from "../styled-system/css";
import { flex, hstack } from "../styled-system/patterns";
import { HideChoices } from "./HideChoices";
import { isHideable } from "./hide-reach";
import type { NumberPicture } from "./numbered-picture";
import { numberedPicture } from "./numbered-picture";
import type { PagePick } from "./picked-text";
import { kindOf, labelOf, pickedText, titled } from "./picked-text";
import { useCardDrag } from "./useCardDrag";
import type { HidingChoice } from "./useHiding";
import { useHiding } from "./useHiding";
import type { PickNotice } from "./usePagePicks";
import { useOutlined, usePagePicks } from "./usePagePicks";

const log = logger("browser");

type Props = {
  /** The page's address, as the window shows it; Copy trims it. */
  address: string;
  /**
   * Where on the page the user asked to hide something, in the view's CSS
   * pixels, as the mode started. It opens on hiding what is there.
   */
  hideAt?: { x: number; y: number } | undefined;
  /**
   * Whether the window is private. Hides the mode from agents, and Copy names
   * nothing one could act with.
   */
  isPrivate: boolean;
  /** The window's `list-windows` id, once the desktop has listed it. */
  listedAs: () => string | undefined;
  /** Draws the numbers on Copy picture's picture. */
  numbers?: NumberPicture | undefined;
  /** Turns the mode off, on Escape or its close button. */
  onStop: () => void;
  /** Whether the mode is on. */
  picking: boolean;
  /** Takes a picture of the page, as a base64 PNG `data:` URL. */
  picture: () => Promise<string>;
  /**
   * The note's box, or the Hide button, which takes the window's keyboard
   * while the mode is on, so Escape reaches it. See `BrowserWindow`.
   */
  ref?: RefCallback<HTMLElement> | undefined;
  /**
   * The site to keep what is hidden for, or undefined for a page where
   * nothing can be hidden, such as one with protections off.
   */
  site: string | undefined;
  /**
   * The page. Read here, so a move of the pointer redraws only the outlines.
   */
  view: HTMLWebViewElement | null;
};

/**
 * A browser window's pick mode, drawn over its page: the element under the
 * pointer is outlined and named, a click picks it, and a card lists the picks
 * and copies them with a note, as text or as a numbered picture of the page.
 *
 * The engine keeps the mouse from the page meanwhile, so nothing here covers
 * it and the wheel still scrolls it. Always mounted, so what it last said
 * stays up a moment after the mode ends.
 */
export const PageElementPicker = ({
  address,
  hideAt,
  isPrivate,
  listedAs,
  numbers = numberedPicture,
  onStop,
  picking,
  picture,
  ref,
  site,
  view,
}: Props) => {
  const [paused, setPaused] = useState(false);
  const { hovered, matches, notice, pick, picks, remove, say, widen } =
    usePagePicks({
      address,
      onEscape: () => {
        goBack();
      },
      paused,
      picking,
      view,
    });
  const hiding = useHiding({
    elements: picks.map(({ element }) => element),
    matches,
    say,
    site: picking ? site : undefined,
    view,
  });
  const isHiding = hiding.now !== undefined;
  if (paused !== isHiding) {
    setPaused(isHiding);
  }
  useOutlined({ picking, picks, selector: hiding.selector, view });

  // Back to the picks from choosing what to hide, and out from there.
  const goBack = () => {
    if (isHiding) {
      hiding.close();
    } else {
      onStop();
    }
  };

  // Hide this…: picks what is there and asks how much of it to hide. What
  // can't be hidden leaves the user to click what can.
  const hideThere = useEffectEvent(
    (page: HTMLWebViewElement, at: { x: number; y: number }) => {
      page
        .elementAt(at.x, at.y)
        .then((element) => {
          if (element === null || !isHideable(element)) {
            say("Click what to hide");
          } else {
            pick(element);
            hiding.start([element]);
          }
        })
        .catch((error: unknown) => {
          // The page navigated away as it was read, so there is nothing left to hide.
          log.error("Couldn't read what to hide", error);
        });
    },
  );
  useEffect(() => {
    if (view !== null && picking && hideAt !== undefined) {
      hideThere(view, hideAt);
    }
  }, [hideAt, picking, view]);

  // Numbered as the card numbers them. One past the page's top or left would
  // have its number drawn at the edge, over something else.
  const inView = picks.flatMap(({ box, drawn, element }, index) =>
    drawn && box.right > 0 && box.bottom > 0
      ? [{ box, element, number: index + 1 }]
      : [],
  );

  const copied = (copying: Promise<void>, text: string) => {
    copying.then(
      () => {
        say(text);
      },
      (error: unknown) => {
        // The notice says it failed, and this says why.
        log.error("Couldn't copy the picked elements", error);
        say("Couldn't copy that");
      },
    );
  };

  const copyText = (note: string) => {
    const text = pickedText({
      address,
      isPrivate,
      note,
      picks,
      window: listedAs(),
    });
    copied(
      navigator.clipboard.writeText(text),
      `Copied ${counted(picks.length)}${note.trim() === "" ? "" : " and your note"}`,
    );
  };

  const copyPicture = () => {
    if (view === null) {
      throw new Error("pick mode: no page to copy a picture of");
    } else {
      const boxes = inView.map(({ box, number }) => ({ box, number }));
      const numbered = picture().then((png) =>
        numbers(png, boxes, view.clientWidth),
      );
      copied(
        navigator.clipboard.write([
          new ClipboardItem({ "image/png": numbered }),
        ]),
        "Copied a picture of the page with your numbers on it",
      );
    }
  };

  return (
    <div
      className={layerStyles}
      // Names what is on the page, which an agent must not see of a private
      // window.
      data-domicile-private={isPrivate ? "" : undefined}
    >
      {isHiding &&
        hiding.settled &&
        [...distinct(matches.boxes)].map(([key, box]) => (
          <div
            className={outlineStyles({ kind: "going" })}
            key={key}
            style={placedAt(box)}
          />
        ))}
      {!isHiding &&
        inView.map(({ box, element, number }) => (
          <div
            className={outlineStyles({ kind: "picked" })}
            key={element.ref}
            style={placedAt(box)}
          >
            <span
              className={badgeStyles({ at: "corner" })}
              style={{
                insetBlockStart: Math.max(-BADGE_OVERHANG, -box.y),
                insetInlineStart: Math.max(-BADGE_OVERHANG, -box.x),
              }}
            >
              {number.toString()}
            </span>
          </div>
        ))}
      {hovered !== undefined && !isHiding && (
        <div
          className={outlineStyles({ kind: "hovered" })}
          style={placedAt(hovered.box)}
        >
          <span
            className={tagStyles({
              inside: hovered.box.y < TAG_HEIGHT,
            })}
            style={{ insetInlineStart: Math.max(0, -hovered.box.x) }}
          >
            {titleOf(hovered)}
          </span>
        </div>
      )}
      {picking && (
        <PickCard
          hiding={hiding}
          isPrivate={isPrivate}
          offersHide={site !== undefined}
          onCopy={copyText}
          onCopyPicture={copyPicture}
          onEscape={goBack}
          onRemove={remove}
          onStop={onStop}
          onWiden={widen}
          picks={picks}
          ref={ref}
        />
      )}
      <PickNoticeLine notice={notice} site={site} />
    </div>
  );
};

type CardProps = {
  hiding: HidingChoice;
  isPrivate: boolean;
  /** Whether the page's site can have parts hidden. */
  offersHide: boolean;
  onCopy: (note: string) => void;
  onCopyPicture: () => void;
  onEscape: () => void;
  onRemove: (ref: string) => void;
  onStop: () => void;
  onWiden: (ref: string) => void;
  picks: readonly PagePick[];
  ref?: RefCallback<HTMLElement> | undefined;
};

/**
 * The picks, a note and what to do with them, or how much of them to hide.
 * Dragged by its title.
 */
const PickCard = ({
  hiding,
  isPrivate,
  offersHide,
  onCopy,
  onCopyPicture,
  onEscape,
  onRemove,
  onStop,
  onWiden,
  picks,
  ref,
}: CardProps) => {
  const [note, setNote] = useState("");
  const card = useRef<HTMLElement>(null);
  const { grip, offset } = useCardDrag(card);
  const title =
    hiding.now === undefined ? "Pick elements" : `Hide on ${hiding.now.site}`;

  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Escape from the note or a button goes back, as it closes a dialog
    <section
      aria-label={hiding.now === undefined ? title : "Hide"}
      className={cardStyles}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          onEscape();
        }
      }}
      ref={card}
      // Inline because where it was dragged is a runtime value Panda cannot
      // extract.
      style={{ translate: `${offset.x.toString()}px ${offset.y.toString()}px` }}
    >
      <header className={headerStyles} {...grip}>
        <h2 className={headingStyles}>{title}</h2>
        <IconButton label="Stop picking" onClick={onStop}>
          <AnimatedCloseIcon size={14} />
        </IconButton>
      </header>
      {hiding.now === undefined ? (
        <>
          {picks.length === 0 ? (
            <p className={hintStyles}>
              Click parts of the page to pick them. Escape stops.
            </p>
          ) : (
            <ol className={listStyles}>
              {picks.map(({ element }, index) => (
                <li className={rowStyles} key={element.ref}>
                  <span className={badgeStyles({ at: "row" })}>
                    {(index + 1).toString()}
                  </span>
                  <span className={nameStyles}>
                    {labelOf(element)}
                    {element.name !== "" && (
                      <span className={kindStyles}>
                        {" "}
                        {titled(kindOf(element))}
                      </span>
                    )}
                  </span>
                  {element.ancestors.length > 0 && (
                    <Button
                      label={`Widen ${titleOf(element)}`}
                      onClick={() => {
                        onWiden(element.ref);
                      }}
                      size="xs"
                      variant="ghost"
                    >
                      Widen
                    </Button>
                  )}
                  <IconButton
                    label={`Remove ${titleOf(element)}`}
                    onClick={() => {
                      onRemove(element.ref);
                    }}
                    size="sm"
                  >
                    <AnimatedCloseIcon size={12} />
                  </IconButton>
                </li>
              ))}
            </ol>
          )}
          <Textarea
            aria-label="Note"
            autoSize
            disableResize
            maxHeight={MOST_NOTE_HEIGHT}
            onChange={(event) => {
              setNote(event.target.value);
            }}
            placeholder="Add a note, such as what to change"
            ref={ref}
            size="sm"
            value={note}
          />
          <div className={buttonsStyles}>
            {offersHide && (
              <span className={leadingStyles}>
                <Button
                  disabled={!hiding.can}
                  onClick={() => {
                    hiding.start(picks.map(({ element }) => element));
                  }}
                  size="sm"
                  variant="ghost"
                >
                  Hide…
                </Button>
              </span>
            )}
            <Button
              disabled={picks.length === 0}
              onClick={onCopyPicture}
              size="sm"
              variant="outline"
            >
              Copy picture
            </Button>
            <Button
              disabled={picks.length === 0}
              onClick={() => {
                onCopy(note);
              }}
              size="sm"
              variant="accent"
            >
              Copy
            </Button>
          </div>
        </>
      ) : (
        <HideChoices
          counts={hiding.counts}
          isPrivate={isPrivate}
          onBack={hiding.close}
          onHide={() => {
            if (hiding.hide()) {
              onStop();
            }
          }}
          onReach={hiding.setReach}
          reach={hiding.now.reach}
          ref={ref}
          site={hiding.now.site}
        />
      )}
    </section>
  );
};

/** Says `notice` at the top of the page for a moment. */
const PickNoticeLine = ({
  notice,
  site,
}: {
  notice: PickNotice | undefined;
  /** The page's site now, which an Undo must be for. */
  site: string | undefined;
}) => {
  const [over, setOver] = useState<number | undefined>(undefined);
  const serial = notice?.serial;
  const undo = notice?.undo;
  const lasts = undo === undefined ? NOTICE_MS : UNDO_MS;

  useEffect(() => {
    if (serial === undefined) {
      return undefined;
    } else {
      const timer = setTimeout(() => {
        setOver(serial);
      }, lasts);
      return () => {
        clearTimeout(timer);
      };
    }
  }, [lasts, serial]);

  // Always there, since a screen reader hears only a change to a line it
  // already knows.
  return (
    <output className={noticeLineStyles}>
      {notice !== undefined && serial !== over && (
        <span className={noticeStyles}>
          {notice.text}
          {undo !== undefined && undo.site === site && (
            <Button onClick={undo.run} size="xs" variant="ghost">
              Undo
            </Button>
          )}
        </span>
      )}
    </output>
  );
};

const counted = (picks: number): string =>
  picks === 1 ? "1 element" : `${picks.toString()} elements`;

/** An element as its outline and its row's buttons name it. */
const titleOf = (element: DomicilePointedElement): string =>
  element.name === ""
    ? titled(kindOf(element))
    : `${titled(kindOf(element))} · ${labelOf(element)}`;

/** `boxes`, each place once, by a key that names it. */
const distinct = (
  boxes: readonly DOMRectReadOnly[],
): ReadonlyMap<string, DOMRectReadOnly> =>
  new Map(
    boxes.map((box) => [[box.x, box.y, box.width, box.height].join(" "), box]),
  );

/** An element's box in the view, on the layer that covers it exactly. */
const placedAt = (box: DOMRectReadOnly) => ({
  blockSize: box.height,
  inlineSize: box.width,
  insetBlockStart: box.y,
  insetInlineStart: box.x,
});

const NOTICE_MS = 2500;

// Longer, to reach for its Undo.
const UNDO_MS = 8000;

// In the theme's spacing steps, about six lines.
const MOST_NOTE_HEIGHT = 30;

// How far a pick's number hangs over its corner, but never past the page's
// top left.
const BADGE_OVERHANG = 8;

// How much room over an element its tag takes. One nearer the page's top has
// its tag inside.
const TAG_HEIGHT = 24;

// Over the page's own box. Lets the pointer through, since the engine is what
// hears it over the page.
const layerStyles = css({
  inset: 0,
  overflow: "hidden",
  pointerEvents: "none",
  position: "absolute",
});

// A light ring around the line, so it shows on a page of the accent's color.
const outlineStyles = cva({
  base: {
    boxShadow: "0 0 0 1px color-mix(in oklab, white 70%, transparent)",
    outline: "2px solid",
    outlineOffset: "-2px",
    position: "absolute",
  },
  variants: {
    kind: {
      going: {
        backgroundColor:
          "color-mix(in oklab, {colors.danger} 22%, transparent)",
        outlineColor: "danger",
      },
      hovered: {
        backgroundColor: "color-mix(in oklab, {colors.accent} 8%, transparent)",
        outlineColor: "accent",
      },
      picked: {
        backgroundColor:
          "color-mix(in oklab, {colors.accent} 14%, transparent)",
        outlineColor: "accent",
      },
    },
  },
});

// The hovered element's name, over its top left corner as DevTools draws it.
const tagStyles = cva({
  base: {
    backgroundColor: "accent",
    borderRadius: "sm",
    color: "background",
    fontSize: "xs",
    maxInlineSize: 72,
    overflow: "hidden",
    paddingInline: 1.5,
    position: "absolute",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  variants: {
    inside: {
      false: { insetBlockEnd: "100%" },
      true: { insetBlockStart: 0 },
    },
  },
});

const badgeStyles = cva({
  base: {
    alignItems: "center",
    backgroundColor: "accent",
    blockSize: 5,
    borderRadius: "full",
    color: "background",
    display: "inline-flex",
    flexShrink: 0,
    fontSize: "xs",
    fontVariantNumeric: "tabular-nums",
    fontWeight: "bold",
    justifyContent: "center",
    minInlineSize: 5,
    paddingInline: 1,
  },
  variants: {
    at: {
      corner: {
        boxShadow: "0 0 0 1px color-mix(in oklab, white 70%, transparent)",
        position: "absolute",
      },
      row: {},
    },
  },
});

const cardStyles = flex({
  backgroundColor: "card",
  border: "1px solid {colors.border}",
  borderRadius: "lg",
  boxShadow: "lifted",
  color: "foreground",
  direction: "column",
  gap: 2,
  inlineSize: 82,
  insetBlockEnd: 3,
  insetInlineEnd: 3,
  maxBlockSize: "calc(100% - {spacing.6})",
  maxInlineSize: "calc(100% - {spacing.6})",
  padding: 3,
  pointerEvents: "auto",
  position: "absolute",
});

const headerStyles = hstack({
  cursor: "grab",
  justifyContent: "space-between",
  touchAction: "none",
  userSelect: "none",
});

const headingStyles = css({ fontSize: "sm", fontWeight: "semibold" });

const hintStyles = css({ color: "muted", fontSize: "sm" });

const listStyles = flex({
  direction: "column",
  gap: 1,
  maxBlockSize: 48,
  overflowY: "auto",
});

const rowStyles = hstack({ gap: 2 });

const nameStyles = css({
  flex: 1,
  fontSize: "sm",
  minInlineSize: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const kindStyles = css({ color: "muted" });

const leadingStyles = css({ marginInlineEnd: "auto" });

const buttonsStyles = hstack({ gap: 2, justifyContent: "flex-end" });

const noticeLineStyles = css({
  insetBlockStart: 3,
  insetInlineStart: "50%",
  maxInlineSize: "calc(100% - {spacing.6})",
  position: "absolute",
  transform: "translateX(-50%)",
});

const noticeStyles = hstack({
  backgroundColor: "card",
  border: "1px solid {colors.border}",
  borderRadius: "full",
  boxShadow: "lifted",
  color: "foreground",
  fontSize: "sm",
  gap: 2,
  paddingBlock: 1.5,
  paddingInline: 3.5,
  pointerEvents: "auto",
});
