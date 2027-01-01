"use client";

import { css } from "../../styled-system/css";

type Props = {
  /** The chapters' names, one workspace each, in order. */
  chapters: readonly string[];
  /** The chapter on screen. */
  current: number;
  onGo: (index: number) => void;
  /** Whether to point out the workspaces, until the visitor says got it. */
  tip: boolean;
  onTipDone: () => void;
};

/**
 * The way around the desk for someone who's never seen one: Back and Next
 * through the chapters, a dot for each, the arrow keys, and once, a tip that
 * the numbers in the bar are workspaces.
 */
export const Tour = ({ chapters, current, onGo, tip, onTipDone }: Props) => {
  const last = current === chapters.length - 1;
  const next = last ? 0 : current + 1;
  return (
    <>
      {tip ? (
        <aside aria-label="Tip" className={tipStyles}>
          <p>This page is a desktop. Pick a workspace.</p>
          <button className={tipButtonStyles} onClick={onTipDone} type="button">
            Got it
          </button>
        </aside>
      ) : undefined}
      <nav aria-label="Tour" className={pillStyles}>
        <span className={mutedStyles}>Tour</span>
        <ol className={dotsStyles}>
          {chapters.map((title, index) => (
            <li key={title}>
              <button
                aria-current={index === current ? "step" : undefined}
                aria-label={title}
                className={dotStyles}
                onClick={() => {
                  onGo(index);
                }}
                title={title}
                type="button"
              />
            </li>
          ))}
        </ol>
        <button
          aria-label="Back"
          className={backStyles}
          disabled={current === 0}
          onClick={() => {
            onGo(current - 1);
          }}
          type="button"
        >
          ←
        </button>
        <button
          className={nextStyles}
          onClick={() => {
            onGo(next);
          }}
          type="button"
        >
          {last ? "Start over ↺" : "Next →"}
        </button>
        <span className={hintStyles}>
          or <kbd className={keyStyles}>←</kbd>{" "}
          <kbd className={keyStyles}>→</kbd>
        </span>
      </nav>
    </>
  );
};

const pillStyles = css({
  alignItems: "center",
  backgroundColor: "card",
  borderRadius: "full",
  borderWidth: "1px",
  bottom: 5,
  boxShadow: "lg",
  display: "flex",
  gap: 3,
  insetInlineStart: "50%",
  paddingBlock: 2,
  paddingInlineEnd: 3,
  paddingInlineStart: 5,
  position: "fixed",
  transform: "translateX(-50%)",
  whiteSpace: "nowrap",
  zIndex: 55,
});
const mutedStyles = css({ color: "muted", fontSize: "sm" });
const dotsStyles = css({ display: "flex", gap: 1.5, listStyle: "none" });
const dotStyles = css({
  "&[aria-current=step]": { backgroundColor: "accent" },
  backgroundColor: "border",
  blockSize: 2.5,
  borderRadius: "full",
  cursor: "pointer",
  inlineSize: 2.5,
});
const buttonStyles = {
  borderRadius: "full",
  cursor: "pointer",
  fontWeight: "semibold",
  minBlockSize: 10,
  paddingInline: 4,
} as const;
const backStyles = css(buttonStyles, {
  _disabled: { cursor: "default", opacity: 0.4 },
  backgroundColor: "background",
});
const nextStyles = css(buttonStyles, {
  backgroundColor: "accent",
  color: "background",
});
const hintStyles = css({ color: "muted", fontSize: "xs" });
const keyStyles = css({
  backgroundColor: "background",
  borderRadius: "sm",
  fontFamily: "code",
  paddingInline: 1.5,
});
const tipStyles = css({
  // The pointer, up at the workspaces.
  "&::before": {
    backgroundColor: "accent",
    blockSize: 3,
    content: '""',
    inlineSize: 3,
    insetInlineStart: 15,
    position: "absolute",
    top: -1,
    transform: "rotate(45deg)",
  },
  alignItems: "center",
  backgroundColor: "accent",
  borderRadius: "full",
  boxShadow: "lg",
  color: "background",
  display: "flex",
  fontSize: "sm",
  fontWeight: "semibold",
  gap: 3,
  // Hung from the bar, under its workspaces: in the bar it ran into the clock
  // on most screens. It covers the window's tabs, never the hook.
  insetInlineStart: 22,
  lineHeight: "none",
  paddingBlock: 1,
  paddingInlineEnd: 1,
  paddingInlineStart: 4,
  position: "fixed",
  top: 9,
  whiteSpace: "nowrap",
  zIndex: 55,
});
const tipButtonStyles = css(buttonStyles, {
  backgroundColor: "background",
  color: "foreground",
  minBlockSize: 7,
  paddingInline: 3,
});
