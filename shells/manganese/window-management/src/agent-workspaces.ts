import type { Seat } from "@domicile-desktop/sdk/desktop/seats";

import { heldByAnAgent } from "./held-by-an-agent";
import { browserIdOf } from "./window";
import type { WindowState } from "./window-state";
import { windowsOn } from "./workspace";

/**
 * The names of the workspaces with a window an agent's seat holds: where an
 * agent is working, seen or not, in the order the state keeps them.
 */
export const workspacesAgentsAreOn = (
  state: Pick<WindowState, "workspaces">,
  seats: readonly Seat[] | undefined,
): readonly string[] =>
  state.workspaces
    .filter((workspace) =>
      windowsOn(workspace).some((id) => heldByAnAgent(seats, id)),
    )
    .map(({ name }) => name);

/**
 * The ids of the browser windows an agent may drive while any agent is let in
 * (`seats` lists one): those a seat holds and those an agent `opened`, which
 * a seat let in again holds none of until its keyboard is in one.
 */
export const agentsBrowserWindows = (
  state: Pick<WindowState, "workspaces">,
  seats: readonly Seat[] | undefined,
  opened: ReadonlySet<string>,
): readonly string[] =>
  seats === undefined || seats.length === 0
    ? []
    : state.workspaces.flatMap((workspace) =>
        windowsOn(workspace).filter(
          (id) =>
            browserIdOf(id) !== undefined &&
            (opened.has(id) || heldByAnAgent(seats, id)),
        ),
      );
