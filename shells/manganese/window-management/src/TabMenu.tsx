import { ContextMenu } from "@domicile-desktop/sdk-component-library/ContextMenu";

import { ClosedKind } from "./recently-closed";
import type { Point } from "./settle";
import type { StripPlace, TabLayout } from "./tree/frames";
import { Layout } from "./tree/node";
import type { ShellWindow } from "./window";
import { duplicates } from "./window";

type Props = {
  /** Where the click was, in the viewport's CSS pixels. */
  at: Point;
  /** Closes each window in `ids`. */
  onClose: (ids: readonly string[]) => void;
  /** It closed: chosen from, or put away with Escape or a press outside. */
  onDismiss: () => void;
  onDuplicate: () => void;
  onReload: () => void;
  onReopen: () => void;
  /** Which kind of window `reopen` brings back, or `undefined` for none. */
  reopens: ClosedKind | undefined;
  /** The tab's place in its strip, or `undefined` for a window's own bar. */
  strip: Pick<StripPlace, "group"> | undefined;
  tabbed: TabLayout | undefined;
  /** The browser window whose tab was clicked. */
  window: ShellWindow;
};

/** A browser window's tab's context menu, as Chrome's. */
export const TabMenu = ({
  at,
  onClose,
  onDismiss,
  onDuplicate,
  onReload,
  onReopen,
  reopens,
  strip,
  tabbed,
  window,
}: Props) => {
  // In the strip's order, so what follows this window is on the tabs after it.
  const inStrip = strip?.group.windows ?? [window.id];
  const others = inStrip.filter((id) => id !== window.id);
  const after = inStrip.slice(inStrip.indexOf(window.id) + 1);
  return (
    <ContextMenu
      at={at}
      label="Tab"
      onOpenChange={(open) => {
        if (!open) {
          onDismiss();
        }
      }}
      open
    >
      <ContextMenu.Item onClick={onReload}>Reload</ContextMenu.Item>
      <ContextMenu.Item disabled={!duplicates(window)} onClick={onDuplicate}>
        Duplicate
      </ContextMenu.Item>
      <ContextMenu.Separator />
      <ContextMenu.Item
        onClick={() => {
          onClose([window.id]);
        }}
      >
        Close
      </ContextMenu.Item>
      <ContextMenu.Item
        disabled={others.length === 0}
        onClick={() => {
          onClose(others);
        }}
      >
        Close other tabs
      </ContextMenu.Item>
      <ContextMenu.Item
        disabled={after.length === 0}
        onClick={() => {
          onClose(after);
        }}
      >
        {tabbed === Layout.Stacking
          ? "Close tabs below"
          : "Close tabs to the right"}
      </ContextMenu.Item>
      <ContextMenu.Separator />
      <ContextMenu.Item disabled={reopens === undefined} onClick={onReopen}>
        {reopens === ClosedKind.App
          ? "Reopen closed window"
          : "Reopen closed tab"}
      </ContextMenu.Item>
    </ContextMenu>
  );
};
