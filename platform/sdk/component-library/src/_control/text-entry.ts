import { css } from "../../styled-system/css";

/**
 * The text box inside a control's wrapper, as in Input and Autocomplete: it
 * fills the row, draws no box of its own (the wrapper does) and ellipsizes
 * what doesn't fit.
 *
 * The engine clips a placeholder to its own line height, which no style can
 * change. Between whole pixels that cuts the tails off "g" and "y", so padding
 * makes room for them.
 */
export const textEntryStyles = css({
  "&::placeholder": { color: "muted", paddingBlockEnd: 0.5 },
  backgroundColor: "transparent",
  borderStyle: "none",
  color: "foreground",
  cursor: { _disabled: "not-allowed", base: "text" },
  flexGrow: 1,
  inlineSize: "100%",
  minInlineSize: 0,
  outlineStyle: "none",
  padding: 0,
  textOverflow: "ellipsis",
});
