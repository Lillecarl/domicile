import { css } from "../../styled-system/css";

/** A card with a head and a body. */
export const panelStyles = css({
  backgroundColor: "card",
  border: "1px solid {colors.border}",
  borderRadius: "xl",
  overflow: "hidden",
});

export const panelHeadStyles = css({
  alignItems: "center",
  backgroundColor: "fillSubtle",
  borderBlockEnd: "1px solid {colors.border}",
  display: "flex",
  flexWrap: "wrap",
  gap: 4,
  paddingBlock: 3.5,
  paddingInline: 5,
});

export const panelBodyStyles = css({ display: "grid", gap: 4, padding: 5 });
