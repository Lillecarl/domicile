/// <reference types="@domicile-desktop/sdk-react/elements" />

import type { WindowPopup } from "./popup";
import type { Point } from "./settle";

type Props = {
  /** Whether the pointer goes to what is under it, as its window's does. */
  clickThrough: boolean;
  /** Its window's client's corner in the window's contents box. */
  corner: Point;
  popup: WindowPopup;
};

/**
 * A client's popup, such as a menu or tooltip, as a bare `<app>` with no
 * frame, placed on its window's contents. `AppWindow` draws it, so it plays the window's motion.
 *
 * A press on it focuses the parent window. It shows the cursor its client
 * asks for over it.
 */
export const AppPopup = ({
  clickThrough,
  corner,
  popup: { appId, cursor, frame, rect },
}: Props) => (
  <app
    app-id={appId}
    frame={String(frame)}
    // Inline because the box and cursor are runtime values that Panda cannot
    // extract at build time.
    style={{
      blockSize: `${rect.height.toString()}px`,
      cursor,
      inlineSize: `${rect.width.toString()}px`,
      insetBlockStart: `${(corner.y + rect.y).toString()}px`,
      insetInlineStart: `${(corner.x + rect.x).toString()}px`,
      pointerEvents: clickThrough ? "none" : "auto",
      position: "absolute",
    }}
  />
);
