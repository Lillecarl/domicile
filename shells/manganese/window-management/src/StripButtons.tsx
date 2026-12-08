import type { ReactNode } from "react";
import { Children } from "react";

import { css } from "../styled-system/css";
import { hstack } from "../styled-system/patterns";
import type { Rect } from "./rect";
import { placedIn } from "./window-styles";

type Props = {
  /** The controls, `tabRail.end` of the shell's `TitleControls`. */
  controls: readonly ReactNode[];
  /** The strip's empty end, from the strip's corner. See `StripPlace.end`. */
  rect: Rect;
};

/**
 * The controls at the far end of a tabbed strip: by default, the buttons that
 * float and fullscreen its whole group.
 *
 * Drawn in the strip after its end's drag handle (`StripEnd`). Only the
 * controls take the pointer, so the new-tab button and the handle beside them
 * still get theirs.
 */
export const StripButtons = ({ controls, rect }: Props) => (
  <div className={endStyles} style={placedIn(rect)}>
    <span className={controlStyles}>{Children.toArray(controls)}</span>
  </div>
);

const endStyles = css({ pointerEvents: "none" });

/**
 * At the strip's far end, level with the new-tab button at its start (see
 * `afterTabsStyles` in `TabStrip`), and so with the tabs.
 */
const controlStyles = hstack({
  gap: 0,
  insetBlockEnd: "calc(1px + {spacing.tabInset})",
  insetBlockStart: 1,
  insetInlineEnd: 1,
  pointerEvents: "auto",
  position: "absolute",
});
