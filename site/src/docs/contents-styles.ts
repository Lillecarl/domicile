// Styles both kinds of contents share.

import { css } from "../../styled-system/css";

export const navStyles = css({ fontSize: "sm" });

export const listStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: 2,
  listStyle: "none",
  margin: 0,
  padding: 0,
});

export const linkStyles = css({
  _hover: { color: "accent" },
  "&[aria-current=location]": { color: "accent", fontWeight: "semibold" },
  color: "muted",
  // A block, so the gap between a wrapped title's lines is part of the link.
  display: "block",
  overflowWrap: "anywhere",
  transition: "color {durations.fast} {easings.out}",
});
