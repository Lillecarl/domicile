import { ignoreHeldPress } from "@domicile-desktop/sdk-component-library/held-press";
import {
  Popover,
  PopoverReturnsFocus,
} from "@domicile-desktop/sdk-component-library/Popover";
import type { KeyboardEvent, ReactNode, RefCallback } from "react";
import { useContext, useId, useRef, useState } from "react";

import { css, cx } from "../styled-system/css";
import { center, flex } from "../styled-system/patterns";
import { PageModalReachContext } from "./page-modal-reach";

type Props = {
  /** The question, which names the dialog. */
  title: ReactNode;
  /** The text under it, which describes the dialog. */
  message?: ReactNode;
  /** Anything between the text and the buttons. */
  children?: ReactNode;
  /** Small print over the buttons. */
  note?: ReactNode;
  /** The buttons; a `submit` one answers yes. */
  footer: ReactNode;
  /** Escape, as Cancel. */
  onDismiss: () => void;
  /** Enter or the `submit` button. */
  onSubmit: () => void;
  /**
   * Gets the dialog itself, for the caller to focus instead of an answer: for
   * a question whose yes allows something, so a key the user is typing in the
   * page as it asks answers nothing.
   */
  ref?: RefCallback<HTMLElement> | undefined;
};

/**
 * A question over the page it is about, as Chrome's tab-modal dialogs are:
 * the rest of the desktop stays usable. Styled as the library's `ModalDialog`
 * popup. Enter submits, Escape dismisses and Tab stays in it, with a stop at a
 * message too long to show. Not `aria-modal`, which would hide the rest of the
 * desktop from a screen reader.
 *
 * In a window too small for it, it hangs from the top of the page and reaches
 * past the window (see `PageModalReachContext`).
 *
 * Takes no focus itself: the caller focuses an element in it as its own focus
 * rules allow.
 */
export const PageModal = ({
  children,
  footer,
  message,
  note,
  onDismiss,
  onSubmit,
  ref,
  title,
}: Props) => {
  const titleId = useId();
  const messageId = useId();
  const messageRef = useRef<HTMLParagraphElement>(null);
  const reach = useContext(PageModalReachContext);
  const [pageTop, setPageTop] = useState<HTMLElement | null>(null);
  const form = (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Escape cancels the dialog wherever focus is in it, as base-ui's dialogs do
    <form
      aria-describedby={message === undefined ? undefined : messageId}
      aria-labelledby={titleId}
      className={cx(
        contentStyles,
        reach === undefined ? popupStyles : reachingStyles,
      )}
      onKeyDown={(event) => {
        // The panel it reaches past its window in hears Escape itself.
        if (event.key === "Escape" && reach === undefined) {
          event.preventDefault();
          onDismiss();
        } else if (event.key === "Tab") {
          stopAtLongMessage(messageRef.current);
          keepTab(event);
        }
      }}
      onKeyDownCapture={ignoreHeldPress}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      ref={ref}
      role="alertdialog"
      tabIndex={ref === undefined ? undefined : -1}
    >
      <h2 className={titleStyles} id={titleId}>
        {title}
      </h2>
      {message !== undefined && (
        <p className={messageStyles} id={messageId} ref={messageRef}>
          {message}
        </p>
      )}
      {children}
      {note !== undefined && <p className={noteStyles}>{note}</p>}
      <footer className={footerStyles}>{footer}</footer>
    </form>
  );
  return (
    <div className={scrimStyles}>
      {reach === undefined ? (
        form
      ) : (
        <>
          <span className={pageTopStyles} ref={setPageTop} />
          {/* The window hands the keyboard to its page as it closes; the
              panel would give it to whatever had it last on the desk. */}
          <PopoverReturnsFocus value={false}>
            <Popover
              anchor={pageTop}
              flush
              label="Page dialog"
              onOpenChange={(open) => {
                if (!open) {
                  onDismiss();
                }
              }}
              open
              persistent
              quiet
              spansWindows
            >
              <div
                data-domicile-private={reach.isPrivate ? "" : undefined}
                ref={reach.ref}
              >
                {form}
              </div>
            </Popover>
          </PopoverReturnsFocus>
        </>
      )}
    </div>
  );
};

/**
 * Gives a message that scrolls a tab stop, for the arrow keys to scroll it, and
 * one that shows whole none. As Tab is pressed, since its window's size and the
 * text decide which.
 */
const stopAtLongMessage = (message: HTMLElement | null) => {
  if (message !== null) {
    if (message.scrollHeight > message.clientHeight) {
      message.tabIndex = 0;
    } else {
      message.removeAttribute("tabindex");
    }
  }
};

/** Turns Tab back at either end of the dialog, as Chrome's do. */
const keepTab = (event: KeyboardEvent<HTMLElement>) => {
  const dialog = event.currentTarget;
  const controls = [
    ...dialog.querySelectorAll<HTMLElement>(
      "a[href], button, input, select, textarea, [tabindex]",
    ),
  ].filter((control) => control.tabIndex >= 0 && !control.matches(":disabled"));
  const first = controls[0];
  const last = controls.at(-1);
  const { target } = event;
  if (event.shiftKey && (target === dialog || target === first)) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && target === last) {
    event.preventDefault();
    first?.focus();
  }
};

// Dims the page it pauses, as `ModalDialog`'s backdrop dims the screen.
const scrimStyles = center({
  _starting: { opacity: 0 },
  alignItems: "flex-start",
  backgroundColor: "backdrop",
  inset: 0,
  opacity: 1,
  paddingBlockEnd: 4,
  paddingBlockStart: 10,
  paddingInline: 4,
  position: "absolute",
  transition: "opacity {durations.normal} {easings.out}",
});

const contentStyles = flex({
  direction: "column",
  gap: 4,
  outlineStyle: "none",
  padding: 5,
});

// `ModalDialog`'s popup, at the top of the page as Chrome places these. It
// springs down out of the page's top edge. A long message scrolls sooner in a
// low window, which keeps the buttons in it.
const popupStyles = css({
  _starting: {
    opacity: 0,
    transform: "translateY(-{spacing.3}) scale(0.9)",
  },
  backgroundColor: "card",
  border: "1px solid {colors.border}",
  borderRadius: "lg",
  boxShadow: "modal",
  inlineSize: "min({spacing.120}, 100%)",
  maxBlockSize: "100%",
  opacity: 1,
  transform: "translateY(0) scale(1)",
  transformOrigin: "top",
  transition:
    "opacity {durations.normal} {easings.out}, transform {durations.springs.smooth} {easings.springs.smooth}",
});

// In a panel that draws its card, as wide as its words up to the popup's
// width.
const reachingStyles = css({
  maxInlineSize: 120,
  minInlineSize: 64,
});

// The page's top edge, which the panel hangs from. Drawn on nothing but not
// empty: an anchor with no size isn't followed as its window moves.
const pageTopStyles = css({
  blockSize: "1px",
  insetBlockStart: 0,
  insetInline: 0,
  position: "absolute",
});

const titleStyles = css({
  alignItems: "center",
  color: "foreground",
  display: "flex",
  fontSize: "md",
  fontWeight: "semibold",
  gap: 3,
  lineHeight: "snug",
  margin: 0,
  overflowWrap: "anywhere",
});

// A page's message keeps its line breaks; a long one scrolls, and Tab stops at
// it (see `stopAtLongMessage`).
const messageStyles = css({
  color: "foreground",
  fontSize: "sm",
  margin: 0,
  maxBlockSize: 80,
  overflowWrap: "anywhere",
  overflowY: "auto",
  whiteSpace: "pre-wrap",
});

const noteStyles = css({
  color: "muted",
  fontSize: "xs",
  margin: 0,
});

const footerStyles = flex({
  gap: 2,
  justifyContent: "flex-end",
});
