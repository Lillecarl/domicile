import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { Popover } from "@domicile-desktop/sdk-component-library/Popover";
import { ArrowSquareOutIcon } from "@phosphor-icons/react/dist/ssr/ArrowSquareOut";
import { useState } from "react";
import { css } from "../styled-system/css";
import { hstack, vstack } from "../styled-system/patterns";
import {
  headingStyles,
  panelStyles,
  siteStyles,
  subtitleStyles,
} from "./site-panel-styles";
import type { BlockedPopup } from "./useSitePrivacy";

type Props = {
  /** Turns popup blocking off for the site, then opens what it stopped. */
  onAllowSite: () => void;
  /** Opens one blocked popup, as a click would. */
  onOpen: (id: number) => void;
  /** What popup blocking stopped on the page, oldest first. Not empty. */
  popups: readonly BlockedPopup[];
  /** The page's site, such as `nytimes.com`. */
  site: string;
};

/**
 * The chip beside the shield once popup blocking stopped something on the
 * page, as Chrome's blocked popup icon, with a panel that lists each one and
 * opens it after all.
 *
 * A window opened without a click can be allowed for the whole site. One the
 * block lists name as an ad, or the page trying to slip off elsewhere right
 * after opening one, says why instead: allowing the site wouldn't let it
 * through, and the shield's switch turns all of it off.
 */
export const BlockedPopups = ({ onAllowSite, onOpen, popups, site }: Props) => {
  const [open, setOpen] = useState(false);
  const label =
    popups.length === 1 ? "Popup blocked" : `${popups.length} popups blocked`;
  const onlyNoClick = popups.every((popup) => popup.reason === "noClick");

  return (
    <Popover
      align="end"
      onOpenChange={setOpen}
      open={open}
      side="bottom"
      title={
        <span className={headingStyles}>
          <span className={siteStyles}>{site}</span>
          {onlyNoClick && (
            <span className={subtitleStyles}>Opened without a click</span>
          )}
        </span>
      }
      trigger={
        <Button
          beforeIcon={<ArrowSquareOutIcon size={14} />}
          // Its icon alone in a narrow address bar. See `AddressBar`.
          data-chip=""
          size="sm"
          variant="ghost"
        >
          {label}
        </Button>
      }
      wide
    >
      <div className={panelStyles}>
        {popups.map((popup) => (
          <div className={rowStyles} key={popup.id}>
            <span className={rowTextStyles}>
              <span className={urlStyles} title={popup.url}>
                {withoutScheme(popup.url)}
              </span>
              {!onlyNoClick && (
                <span className={reasonStyles}>{reasonText(popup)}</span>
              )}
            </span>
            <Button
              onClick={() => {
                onOpen(popup.id);
                if (popups.length === 1) {
                  setOpen(false);
                }
              }}
              size="sm"
              variant="ghost"
            >
              {pageWent(popup) ? "Go there" : "Open"}
            </Button>
          </div>
        ))}
        <div className={footerStyles} data-split={onlyNoClick ? "" : undefined}>
          {onlyNoClick && (
            <Button
              onClick={() => {
                setOpen(false);
                onAllowSite();
              }}
              size="sm"
              variant="ghost"
            >
              Always allow on this site
            </Button>
          )}
          <Button
            onClick={() => {
              setOpen(false);
            }}
            size="sm"
            variant="ghost"
          >
            Done
          </Button>
        </div>
      </div>
    </Popover>
  );
};

/** Whether it was the page itself going somewhere, not a window. */
const pageWent = (popup: BlockedPopup): boolean =>
  popup.reason === "popunder" || popup.reason === "tabUnder";

/** Why it was stopped, in words. */
export const reasonText = (popup: BlockedPopup): string => {
  switch (popup.reason) {
    case "noClick":
      return "Opened without a click";
    case "adPopup":
      return "Ad popup, blocked by your lists";
    case "popunder":
      return "This page tried to leave for an ad, blocked by your lists";
    case "tabUnder":
      return "This page tried to leave for another site after opening a tab";
  }
};

/** An address as the panel shows it: without `https://`. */
const withoutScheme = (url: string): string => url.replace(/^https?:\/\//u, "");

const rowStyles = hstack({
  borderBlockStart: "1px solid {colors.border}",
  gap: 3,
  justifyContent: "space-between",
  paddingBlockStart: 3,
});

const rowTextStyles = vstack({
  alignItems: "flex-start",
  gap: 0.5,
  minInlineSize: 0,
});

const urlStyles = css({
  color: "foreground",
  fontSize: "sm",
  maxInlineSize: "100%",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const reasonStyles = css({
  color: "muted",
  fontSize: "xs",
});

const footerStyles = hstack({
  "&[data-split]": { justifyContent: "space-between" },
  borderBlockStart: "1px solid {colors.border}",
  gap: 1.5,
  justifyContent: "flex-end",
  paddingBlockStart: 3,
});
