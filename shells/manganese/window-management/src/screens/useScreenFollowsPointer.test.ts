import { afterEach, describe, expect, it } from "bun:test";
import type { Display } from "@domicile-desktop/sdk-component-library/display-source";
import { fireEvent, renderHook } from "@testing-library/react";
import { GRABBING_SHEET } from "../GrabbingSheet";
import { WINDOW_FRAME } from "../WindowFrame";
import { WindowAction } from "../window-state";
import { useScreenFollowsPointer } from "./useScreenFollowsPointer";

const LEFT: Display = {
  name: "left",
  position: [0, 0],
  scale: 1,
  size: [1920, 1080],
};
const RIGHT: Display = { ...LEFT, name: "right", position: [1920, 0] };

/** The keyboard on the left screen, and every action the hook took. */
const followingFromLeft = () => followingFrom("left");

const followingFrom = (focused: string | undefined) => {
  const acted: WindowAction[] = [];
  renderHook(() => {
    useScreenFollowsPointer({
      act: (action) => acted.push(action),
      displays: [LEFT, RIGHT],
      focused,
    });
  });
  return acted;
};

afterEach(() => {
  document.body.replaceChildren();
});

describe("useScreenFollowsPointer", () => {
  it("takes the keyboard to a screen the pointer moves onto", () => {
    const acted = followingFromLeft();

    fireEvent.pointerMove(document.body, { clientX: 2000, clientY: 500 });

    expect(acted).toEqual([WindowAction.ScreenHovered("right")]);
  });

  it("says every screen the pointer is on with none focused", () => {
    const acted = followingFrom(undefined);

    fireEvent.pointerMove(document.body, { clientX: 100, clientY: 500 });

    expect(acted).toEqual([WindowAction.ScreenHovered("left")]);
  });

  it("leaves the keyboard alone over a window that spills onto that screen", () => {
    const acted = followingFromLeft();
    const frame = document.createElement("div");
    frame.setAttribute(WINDOW_FRAME, "");
    const app = document.createElement("span");
    frame.append(app);
    document.body.append(frame);

    fireEvent.pointerMove(app, { clientX: 2000, clientY: 500 });

    expect(acted).toEqual([]);
  });

  it("leaves the keyboard alone over the sheet a moving window puts over the desk", () => {
    const acted = followingFromLeft();
    const sheet = document.createElement("div");
    sheet.setAttribute(GRABBING_SHEET, "");
    document.body.append(sheet);

    fireEvent.pointerMove(sheet, { clientX: 2000, clientY: 500 });

    expect(acted).toEqual([]);
  });

  it("leaves the keyboard alone over a window's grab or border on that screen", () => {
    const acted = followingFromLeft();
    const grab = document.createElement("div");
    grab.setAttribute("data-window", "float");
    document.body.append(grab);

    fireEvent.pointerMove(grab, { clientX: 2000, clientY: 500 });

    expect(acted).toEqual([]);
  });
});
