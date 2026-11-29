import { css } from "../styled-system/css";
import { vstack } from "../styled-system/patterns";

/**
 * The styles the address bar's site panels share, the shield's and the
 * blocked popups': a heading of the site with a subtitle under it, over a
 * column of rows.
 */

export const headingStyles = vstack({
  alignItems: "flex-start",
  gap: 0,
});

export const siteStyles = css({
  color: "foreground",
  fontSize: "sm",
  fontWeight: "semibold",
  overflowWrap: "anywhere",
});

export const subtitleStyles = css({
  color: "muted",
  fontSize: "xs",
  fontWeight: "normal",
});

export const panelStyles = vstack({
  alignItems: "stretch",
  gap: 3,
  minInlineSize: 72,
});
