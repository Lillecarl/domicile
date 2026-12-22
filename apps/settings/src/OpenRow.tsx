import { CaretRightIcon } from "@phosphor-icons/react/dist/ssr/CaretRight";
import type { ReactNode } from "react";
import { useId } from "react";

import { css } from "../styled-system/css";
import { flex } from "../styled-system/patterns";
import type { PageId } from "./pages";

type Props = {
  icon?: ReactNode;
  title: string;
  hint?: string | undefined;
  /** What it says at its end, such as how many it opens onto. */
  detail?: string | undefined;
  /** The page it opens. */
  page: PageId;
  onOpen: (page: PageId) => void;
};

/** A row that opens another page. */
export const OpenRow = ({ detail, hint, icon, onOpen, page, title }: Props) => {
  const id = useId();
  return (
    <button
      aria-describedby={`${id}-hint ${id}-detail`}
      aria-labelledby={`${id}-title`}
      className={rowStyles}
      data-opens={page}
      data-row=""
      onClick={() => {
        onOpen(page);
      }}
      type="button"
    >
      {icon}
      <span className={textStyles}>
        <span className={titleStyles} id={`${id}-title`}>
          {title}
        </span>
        {hint !== undefined && (
          <span className={detailStyles} id={`${id}-hint`}>
            {hint}
          </span>
        )}
      </span>
      {detail !== undefined && (
        <span className={detailStyles} id={`${id}-detail`}>
          {detail}
        </span>
      )}
      <CaretRightIcon className={caretStyles} size={14} />
    </button>
  );
};

// Fills its group from edge to edge, so the wash under the pointer does too.
const rowStyles = flex({
  _focusVisible: {
    outline: "{spacing.0.5} solid {colors.accent}",
    outlineOffset: -0.5,
  },
  _hover: { backgroundColor: "fillSubtle" },
  "&:first-child": {
    borderBlockStart: "none",
    borderStartEndRadius: "xl",
    borderStartStartRadius: "xl",
    marginBlockStart: -4,
  },
  "&:last-child": {
    borderEndEndRadius: "xl",
    borderEndStartRadius: "xl",
    marginBlockEnd: -4,
  },
  align: "center",
  backgroundColor: "transparent",
  border: "none",
  borderBlockStart: "1px solid {colors.divider}",
  color: "inherit",
  cursor: "pointer",
  font: "inherit",
  gap: 3,
  marginInline: -4,
  minBlockSize: 13,
  paddingBlock: 2.5,
  paddingInline: 4,
  textAlign: "start",
});

const textStyles = flex({
  direction: "column",
  flexGrow: 1,
  gap: 0.5,
  minInlineSize: 0,
});

const titleStyles = css({ fontSize: "sm" });

const detailStyles = css({
  color: "muted",
  fontSize: "ui",
  lineHeight: "normal",
});

const caretStyles = css({ color: "muted", flexShrink: 0 });
