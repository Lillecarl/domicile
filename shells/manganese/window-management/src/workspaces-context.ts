// The workspaces, for the bar's switcher, its overview button and the binding
// mode.

import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import { useProvided } from "@domicile-desktop/sdk-react/use-provided";
import { createContext } from "react";
import { useShared } from "./screens/useShared";
import { useSharedWindows, workspacesShared } from "./shared-windows";
import { workspacesUrgent } from "./urgent-windows";
import type { ListedTitle, WindowState } from "./window-state";

export type Workspaces = {
  /** The workspaces an agent is working on, by name. */
  agents: readonly string[];
  /** The workspace each screen shows, by screen name. */
  current: Readonly<Record<string, string>>;
  /** The screen with keyboard focus. */
  focused: string;
  /** The screen each workspace lives on. */
  homes: WindowState["homes"];
  /** The current binding mode. */
  mode: string;
  /** Whether the overview is open. */
  overviewOpen: boolean;
  /** Show workspace `name`. */
  select: (name: string) => void;
  /** The workspaces with a window shared, as on a call, by name. */
  shared: readonly string[];
  /**
   * The titles of each workspace's windows, by workspace name, for its card
   * in the bar.
   */
  titles: Readonly<Partial<Record<string, readonly ListedTitle[]>>>;
  /** Open or close the overview. */
  toggleOverview: () => void;
  /** The workspaces with a window that wants attention, by name. */
  urgent: readonly string[];
};

/**
 * The names of the workspaces in `state` with a window shared, as on a call.
 * Kept while they are the same ones, though `state` changes with every window.
 */
export const useSharedWorkspaces = (
  domicile: Pick<Domicile, "browser" | "portals">,
  state: Pick<WindowState, "workspaces">,
): readonly string[] =>
  useShared(workspacesShared(state, useSharedWindows(domicile)));

/**
 * The names of the workspaces in `state` with a window that wants the user's
 * attention. Kept while they are the same ones, as
 * {@link useSharedWorkspaces}'s are.
 */
export const useUrgentWorkspaces = (
  state: Pick<WindowState, "windows" | "workspaces">,
): readonly string[] => useShared(workspacesUrgent(state));

export const WorkspacesContext = createContext<Workspaces | undefined>(
  undefined,
);

/** The workspaces from {@link WorkspacesContext}. */
export const useWorkspaces = (): Workspaces =>
  useProvided(WorkspacesContext, "the workspaces (WorkspacesContext)");
