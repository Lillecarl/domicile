import type { ConnectionSafety } from "@domicile-desktop/manganese-address/connection-safety";
import { css } from "../styled-system/css";
import { hstack } from "../styled-system/patterns";
import { siteOf } from "./app-origin";
import { ConnectionIndicator } from "./ConnectionIndicator";

type Props = {
  /**
   * The page's address. Must come from the same report as `security` (see
   * `useShownPage`).
   */
  address: string;
  /** Whether the window is private, whose site agents must not see. */
  isPrivate: boolean;
  /** The browser's security state for {@link Props.address}. */
  security: ConnectionSafety;
};

/**
 * An app window's read-only address, shown while its page is off the app's
 * origin, as Chrome does for an installed app. See
 * docs/architecture/WEB-APPS.md.
 */
export const AppAddress = ({ address, isPrivate, security }: Props) => (
  <div className={barStyles} data-domicile-private={isPrivate ? "" : undefined}>
    <ConnectionIndicator security={security} url={address} />
    <output aria-label="Address" className={siteStyles}>
      <bdi dir="ltr">{siteOf(address)}</bdi>
    </output>
  </div>
);

// The address bar's background and edge, so it reads as the same chrome.
const barStyles = hstack({
  backgroundColor: "chrome",
  borderBlockEnd: "1px solid {colors.border}",
  flex: "none",
  gap: 1,
  paddingBlock: 0.5,
  paddingInline: 2,
});

// Cuts off a long site's start, as Chrome does: its end names its owner.
const siteStyles = css({
  color: "muted",
  // Right to left puts the ellipsis at the start; the site inside stays left
  // to right.
  direction: "rtl",
  fontSize: "sm",
  minInlineSize: 0,
  overflow: "hidden",
  textAlign: "left",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});
