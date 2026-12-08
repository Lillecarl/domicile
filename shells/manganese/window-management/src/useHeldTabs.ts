import { useEffect } from "react";
import type { HeldTabs } from "./tree/frames";
import { WindowAction } from "./window-state";
import type { Workspace } from "./workspace";

/** How far past a held strip the pointer may stray before its tabs let go. */
const REACH = 16;

type Options = {
  act: (action: WindowAction) => void;
  /** Every workspace, any of which may hold a strip (see `heldOnClose`). */
  workspaces: readonly Workspace[];
};

/**
 * Lets go of a held tab strip (see `HeldTabs`) once the pointer leaves it, so
 * its tabs share the strip out again, as Chrome's do after closing tabs in a
 * row.
 */
export const useHeldTabs = ({ act, workspaces }: Options): void => {
  const held = workspaces.find(
    ({ heldTabs }) => heldTabs !== undefined,
  )?.heldTabs;
  useEffect(() => {
    if (held === undefined) {
      return undefined;
    } else {
      const moved = (event: PointerEvent) => {
        if (!reaches(held, event.clientX, event.clientY)) {
          act(WindowAction.TabStripLeft());
        }
      };
      // On the document, like `useScreenFollowsPointer`: a pointer over a
      // window is still this page's pointer.
      document.addEventListener("pointermove", moved);
      return () => {
        document.removeEventListener("pointermove", moved);
      };
    }
  }, [act, held]);
};

/** Whether `x`, `y` is on the held strip or within {@link REACH} of it. */
const reaches = ({ box }: HeldTabs, x: number, y: number): boolean =>
  x >= box.x - REACH &&
  x <= box.x + box.width + REACH &&
  y >= box.y - REACH &&
  y <= box.y + box.height + REACH;
