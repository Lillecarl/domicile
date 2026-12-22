// Pictures of the desk: a screenshot or a screen recording through the shell's
// dialog, and a window's last frame for a picker.

import type { System } from "./system-calls";

export type Capture = {
  /**
   * Take a screenshot as an application's Screenshot portal call does: the desk
   * freezes, `<PortalDialogs />` draws the dialog, and the area picked is saved
   * under `$XDG_PICTURES_DIR/Screenshots/`, or copied to the clipboard when the
   * user presses Ctrl+C. Resolves with where it went. A call while the dialog is
   * up resolves as that dialog does.
   */
  screenshot: System["screenshot"];
  /**
   * Record the screen: `<PortalDialogs />` draws the picker, and what is picked
   * is recorded, with its sound, until its toolbar stops it. Resolves with the
   * WebM under `$XDG_VIDEOS_DIR/Screen recordings/`, or fails
   * `SystemErrorKind.Canceled` when the picker is dismissed or the recording
   * discarded.
   */
  screenRecord: System["screenRecord"];
  /**
   * Draw `window` as it last drew itself, as a `data:` URL of a PNG, for a
   * picker to preview a window that is not on screen. A browser window's page
   * draws while it is captured, so a hidden one draws too.
   */
  preview: System["previewWindow"];
};

export const capture = (
  calls: Pick<System, "previewWindow" | "screenRecord" | "screenshot">,
): Capture => ({
  preview: (window) => calls.previewWindow(window),
  screenRecord: () => calls.screenRecord(),
  screenshot: () => calls.screenshot(),
});
