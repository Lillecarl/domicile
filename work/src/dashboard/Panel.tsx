import type { ReactNode } from "react";
import { useState } from "react";

import { css } from "../../styled-system/css";
import { DoneBar } from "./DoneBar";
import { panelBodyStyles, panelHeadStyles, panelStyles } from "./panel-styles";

/** A titled card, with how much of it is done. */
export const Panel = ({
  title,
  url,
  done,
  total,
  children,
}: {
  title?: string;
  url?: string;
  done?: number;
  total?: number;
  children: ReactNode;
}) => (
  <div className={panelStyles}>
    {title === undefined ? undefined : (
      <div className={panelHeadStyles}>
        <h3 className={h3Styles}>{url ? <a href={url}>{title}</a> : title}</h3>
        {done !== undefined && total ? (
          <DoneBar done={done} total={total} />
        ) : undefined}
        {done === undefined && total !== undefined ? (
          <span className={mutedStyles}>{total} tickets</span>
        ) : undefined}
      </div>
    )}
    <div className={panelBodyStyles}>{children}</div>
  </div>
);

/** A card that starts folded shut. */
export const Fold = ({
  title,
  count,
  unit = "tickets",
  children,
}: {
  title: string;
  count: number;
  unit?: string | undefined;
  children: ReactNode;
}) => {
  const [open, setOpen] = useState(false);
  return count === 0 ? undefined : (
    <details
      className={panelStyles}
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
      }}
    >
      <summary className={foldHeadStyles}>
        {title}{" "}
        <span className={mutedStyles}>
          {count} {unit}
        </span>
      </summary>
      {/* Drawn once open, so its arrows measure laid-out cards. */}
      {open ? <div className={panelBodyStyles}>{children}</div> : undefined}
    </details>
  );
};

const h3Styles = css({ fontSize: "md", fontWeight: "bold", margin: 0 });

const mutedStyles = css({ color: "muted", fontSize: "sm", margin: 0 });

const foldHeadStyles = css({
  alignItems: "center",
  cursor: "pointer",
  display: "flex",
  fontWeight: "semibold",
  gap: 2,
  paddingBlock: 3.5,
  paddingInline: 5,
});
