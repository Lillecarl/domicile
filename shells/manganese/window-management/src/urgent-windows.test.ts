import { describe, expect, it } from "bun:test";

import { urgentWindows, workspacesUrgent } from "./urgent-windows";
import { browserWindowId, ShellWindow } from "./window";
import { NO_WINDOWS, reduceWindows, WindowAction } from "./window-state";

/** Browser window `id`, wanting attention or not. */
const page = (id: string, isUrgent: boolean) => ({
  ...ShellWindow.Browser(id, "https://a.test/", "", undefined, false, false),
  isUrgent,
});

describe("urgentWindows", () => {
  it("lists the browser windows that want attention", () => {
    expect([
      ...urgentWindows([
        ShellWindow.App("kitty", "kitty"),
        page("1", false),
        page("2", true),
      ]),
    ]).toStrictEqual([browserWindowId("2")]);
  });
});

describe("workspacesUrgent", () => {
  it("names each workspace with a window that wants attention", () => {
    const state = [
      WindowAction.AppAppeared("kitty", "kitty"),
      WindowAction.WorkspaceSelected("3"),
      WindowAction.AppAppeared("foot", "foot"),
    ].reduce(reduceWindows, NO_WINDOWS);
    const { id } = ShellWindow.App("foot", "foot");

    expect(
      workspacesUrgent({
        windows: [{ ...page("1", true), id }],
        workspaces: state.workspaces,
      }),
    ).toStrictEqual(["3"]);
  });
});
