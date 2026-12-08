import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, renderHook } from "@testing-library/react";
import type { HeldTabs } from "./tree/frames";
import { useHeldTabs } from "./useHeldTabs";
import { WindowAction } from "./window-state";
import type { Workspace } from "./workspace";
import { emptyWorkspace } from "./workspace";

/** A strip under the top bar, held at a crowded width. */
const HELD: HeldTabs = {
  box: { height: 30, width: 1000, x: 0, y: 40 },
  tabs: 8,
  widened: 116,
  width: 116,
};

/** Every action the hook took while watching `workspaces`. */
const watching = (workspaces: readonly Workspace[]) => {
  const acted: WindowAction[] = [];
  renderHook(() => {
    useHeldTabs({ act: (action) => acted.push(action), workspaces });
  });
  return acted;
};

afterEach(() => {
  document.body.replaceChildren();
});

describe("useHeldTabs", () => {
  it("lets go once the pointer leaves the strip", () => {
    const acted = watching([{ ...emptyWorkspace("1"), heldTabs: HELD }]);

    fireEvent.pointerMove(document.body, { clientX: 500, clientY: 200 });

    expect(acted).toEqual([WindowAction.TabStripLeft()]);
  });

  // A pointer that slips just off the strip while closing the next tab.
  it("keeps the hold within reach of the strip", () => {
    const acted = watching([{ ...emptyWorkspace("1"), heldTabs: HELD }]);

    fireEvent.pointerMove(document.body, { clientX: 500, clientY: 80 });

    expect(acted).toEqual([]);
  });

  it("watches nothing while no strip is held", () => {
    const acted = watching([emptyWorkspace("1")]);

    fireEvent.pointerMove(document.body, { clientX: 500, clientY: 900 });

    expect(acted).toEqual([]);
  });
});
