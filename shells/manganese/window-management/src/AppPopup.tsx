/// <reference types="@domicile-desktop/sdk-react/elements" />

import type { WindowPopup } from "./popup";

type Props = {
  /** Whether the pointer goes to what is under it, as its window's does. */
  clickThrough: boolean;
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
      insetBlockStart: `${rect.y.toString()}px`,
      insetInlineStart: `${rect.x.toString()}px`,
      pointerEvents: clickThrough ? "none" : "auto",
      position: "absolute",
    }}
  />
);
