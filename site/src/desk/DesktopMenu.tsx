"use client";

import type { BarMenu } from "@domicile-desktop/showcase-kit/bar-menus";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";

import { css } from "../../styled-system/css";
import type { Desktop } from "./desktops";
import { DESKTOPS, desktopAt, NAMES } from "./desktops";

/** The bar's menu, named for what it does. */
const LABEL = "Switch desktop";
/** Its way back to the plain page. */
const LEAVE = "Leave the desktop";

/** The homepage again, running `desktop` instead of `current`. */
const switchTo = (desktop: Desktop, current: Desktop) => {
  if (desktop !== current) {
    window.location.assign(desktopAt(desktop));
  }
};

/**
 * The choice of desktop, and the way back to the plain page, as a showcase
 * desktop shows it in its bar.
 */
export const desktopMenu = (
  current: Desktop,
  onLeave: () => void,
): BarMenu => ({
  groups: [
    DESKTOPS.map((desktop) => ({
      checked: desktop === current,
      label: NAMES[desktop],
      run: () => {
        switchTo(desktop, current);
      },
    })),
    [{ label: LEAVE, run: onLeave }],
  ],
  name: LABEL,
});

/** The choice of desktop, and the way out, in Manganese's bar. */
export const DesktopMenu = ({
  current,
  onLeave,
}: {
  current: Desktop;
  onLeave: () => void;
}) => {
  // Where the menu drops from, while it's open.
  const [open, setOpen] = useState<DOMRect>();
  const button = useRef<HTMLButtonElement>(null);
  return (
    <span>
      <button
        aria-expanded={open !== undefined}
        aria-haspopup="menu"
        className={buttonStyles}
        onClick={(event) => {
          setOpen(
            open === undefined
              ? event.currentTarget.getBoundingClientRect()
              : undefined,
          );
        }}
        // Keeps the keyboard in an open menu, so a press here closes it
        // rather than its losing the keyboard closing it first.
        onPointerDown={(event) => {
          if (open !== undefined) {
            event.preventDefault();
          }
        }}
        ref={button}
        type="button"
      >
        {LABEL}
      </button>
      {open === undefined
        ? undefined
        : // Over the bar, which clips what it holds.
          createPortal(
            <div
              className={listStyles}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                  setOpen(undefined);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setOpen(undefined);
                  button.current?.focus();
                }
              }}
              // The keyboard goes to the menu as it opens.
              ref={(list) => {
                list
                  ?.querySelector<HTMLElement>("[aria-checked=true]")
                  ?.focus();
              }}
              role="menu"
              style={{
                right: window.innerWidth - open.right,
                top: open.bottom,
              }}
              tabIndex={-1}
            >
              {DESKTOPS.map((desktop) => (
                <button
                  aria-checked={desktop === current}
                  className={itemStyles}
                  key={desktop}
                  onClick={() => {
                    switchTo(desktop, current);
                  }}
                  role="menuitemradio"
                  type="button"
                >
                  {NAMES[desktop]}
                </button>
              ))}
              <hr className={lineStyles} />
              <button
                className={itemStyles}
                onClick={onLeave}
                role="menuitem"
                type="button"
              >
                {LEAVE}
              </button>
            </div>,
            document.body,
          )}
    </span>
  );
};

const buttonStyles = css({ _hover: { textDecoration: "underline" } });
const listStyles = css({
  backgroundColor: "card",
  borderRadius: "lg",
  borderWidth: "1px",
  boxShadow: "lg",
  display: "grid",
  marginBlockStart: 2,
  minInlineSize: 40,
  padding: 1,
  position: "fixed",
  zIndex: 60,
});
const lineStyles = css({ borderColor: "border", marginBlock: 1 });
const itemStyles = css({
  _hover: { backgroundColor: "background" },
  "&[aria-checked=true]": { color: "accent", fontWeight: "semibold" },
  borderRadius: "md",
  inlineSize: "100%",
  paddingBlock: 1.5,
  paddingInline: 3,
  textAlign: "start",
});
