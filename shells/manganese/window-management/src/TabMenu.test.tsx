import { describe, expect, it, mock } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { ClosedKind } from "./recently-closed";
import { TabMenu } from "./TabMenu";
import { Layout } from "./tree/node";
import type { ShellWindow } from "./window";
import { WindowKind } from "./window";

const nothing = () => undefined;

const page = (
  fields: Partial<Extract<ShellWindow, { kind: WindowKind.Browser }>> = {},
): ShellWindow => ({
  appId: "",
  appStart: undefined,
  barHiddenAt: undefined,
  description: undefined,
  extensionWindow: undefined,
  icon: undefined,
  id: "b",
  isApp: false,
  isHidden: false,
  isPrivate: false,
  isUrgent: false,
  kind: WindowKind.Browser,
  popupWindow: undefined,
  profile: "default",
  title: "B",
  url: "https://b.example/",
  ...fields,
});

const stripOf = (...windows: readonly string[]) => ({
  group: {
    moves: { id: "a", up: 1 },
    node: { id: "a", up: 1 },
    wells: 0,
    windows,
  },
});

const menu = (overrides: Partial<ComponentProps<typeof TabMenu>> = {}) => (
  <TabMenu
    at={{ x: 10, y: 10 }}
    onClose={nothing}
    onDismiss={nothing}
    onDuplicate={nothing}
    onReload={nothing}
    onReopen={nothing}
    reopens={ClosedKind.Browser}
    strip={stripOf("a", "b", "c", "d")}
    tabbed={Layout.Tabbed}
    window={page()}
    {...overrides}
  />
);

const item = (name: string) => screen.findByRole("menuitem", { name });

const isDisabled = async (name: string): Promise<boolean> =>
  (await item(name)).getAttribute("aria-disabled") === "true";

describe("a tab's menu", () => {
  it("closes the tab, the others, or those after it", async () => {
    for (const [name, closed] of [
      ["Close", ["b"]],
      ["Close other tabs", ["a", "c", "d"]],
      ["Close tabs to the right", ["c", "d"]],
    ] as const) {
      const onClose = mock((_ids: readonly string[]) => undefined);
      const { unmount } = render(menu({ onClose }));
      await userEvent.click(await item(name));
      expect(onClose.mock.calls).toEqual([[closed]]);
      unmount();
    }
  });

  it("reloads, duplicates and reopens", async () => {
    for (const [name, prop] of [
      ["Reload", "onReload"],
      ["Duplicate", "onDuplicate"],
      ["Reopen closed tab", "onReopen"],
    ] as const) {
      const chosen = mock(nothing);
      const { unmount } = render(menu({ [prop]: chosen }));
      await userEvent.click(await item(name));
      expect(chosen).toHaveBeenCalledTimes(1);
      unmount();
    }
  });

  it("offers nothing that would do nothing", async () => {
    render(menu({ reopens: undefined, strip: undefined }));
    expect(await isDisabled("Close")).toBe(false);
    expect(await isDisabled("Close other tabs")).toBe(true);
    expect(await isDisabled("Close tabs to the right")).toBe(true);
    expect(await isDisabled("Reopen closed tab")).toBe(true);
  });

  it("does not duplicate an app's window or one of an extension's", async () => {
    for (const window of [page({ isApp: true }), page({ popupWindow: 3 })]) {
      const { unmount } = render(menu({ window }));
      expect(await isDisabled("Duplicate")).toBe(true);
      unmount();
    }
  });

  it("says where a stack's later tabs are, and what reopens", async () => {
    render(menu({ reopens: ClosedKind.App, tabbed: Layout.Stacking }));
    expect(await item("Close tabs below")).toBeVisible();
    expect(await item("Reopen closed window")).toBeVisible();
  });
});
