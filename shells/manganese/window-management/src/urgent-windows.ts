// The windows that want the user's attention, such as one whose page waits on
// a message out of the user's sight.

import type { ShellWindow } from "./window";
import { WindowKind } from "./window";
import type { WindowState } from "./window-state";
import { windowsOn } from "./workspace";

/** The window ids of the browser windows in `windows` that want attention. */
export const urgentWindows = (
  windows: readonly ShellWindow[],
): ReadonlySet<string> =>
  new Set(
    windows
      .filter((window) => window.kind === WindowKind.Browser && window.isUrgent)
      .map(({ id }) => id),
  );

/** The names of the workspaces with a window that wants attention. */
export const workspacesUrgent = ({
  windows,
  workspaces,
}: Pick<WindowState, "windows" | "workspaces">): readonly string[] => {
  const urgent = urgentWindows(windows);
  return workspaces
    .filter((workspace) => windowsOn(workspace).some((id) => urgent.has(id)))
    .map(({ name }) => name);
};
