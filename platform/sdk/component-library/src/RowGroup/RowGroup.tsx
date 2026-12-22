import type { ReactNode } from "react";
import { useId } from "react";

import { css } from "../../styled-system/css";
import { flex, stack } from "../../styled-system/patterns";
import type { ExtendProps } from "../extend-props";
import "../stylesheet";

type Props = ExtendProps<
  "section",
  {
    /** A control for the whole group, beside its title. */
    end?: ReactNode;
    /** A line under the rows that holds for all of them. */
    note?: ReactNode;
    title?: string | undefined;
  }
>;

/**
 * A raised surface for a group of rows, with its heading above it. Stands on
 * the `page` color.
 *
 * Renders a `<section>`. A `title` labels it, which makes it a `region`
 * landmark for screen readers.
 */
export const RowGroup = ({ children, end, note, title, ...props }: Props) => {
  const headingId = useId();
  return (
    <section
      aria-labelledby={title === undefined ? undefined : headingId}
      {...props}
      className={groupStyles}
    >
      {(title !== undefined || end !== undefined) && (
        <div className={headStyles}>
          {title !== undefined && (
            <h2 className={headingStyles} id={headingId}>
              {title}
            </h2>
          )}
          {end}
        </div>
      )}
      <div className={surfaceStyles}>{children}</div>
      {note !== undefined && <p className={noteStyles}>{note}</p>}
    </section>
  );
};

const groupStyles = stack({ gap: 2.5 });

const headStyles = flex({ align: "center", gap: 3, minBlockSize: 7 });

const headingStyles = css({
  color: "foreground",
  flexGrow: 1,
  fontSize: "md",
  fontWeight: "semibold",
  letterSpacing: "tight",
  margin: 0,
  minInlineSize: 0,
});

// Rows marked `data-row` space themselves and draw the rule between them; other
// children stand apart. `stack` leaves `alignItems` unset, so all stretch to
// the group's width.
const surfaceStyles = stack({
  "& > * + *:not([data-row])": { marginBlockStart: 3 },
  backgroundColor: "raised",
  border: "1px solid {colors.divider}",
  borderRadius: "xl",
  color: "foreground",
  gap: 0,
  padding: 4,
});

const noteStyles = css({
  color: "muted",
  fontSize: "ui",
  lineHeight: "normal",
  margin: 0,
  paddingInline: 4,
});
