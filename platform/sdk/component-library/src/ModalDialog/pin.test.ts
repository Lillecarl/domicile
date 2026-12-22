import { describe, expect, it } from "bun:test";
import type { PinInputs } from "./pin";
import { pinned, UNPINNED } from "./pin";

/** A dialog open on a desk of two monitors, the keyboard on `left`. */
const DESK: PinInputs = {
  focused: "left",
  gone: false,
  open: true,
  opensOn: undefined,
  visit: undefined,
  wide: false,
};

const opened = pinned(UNPINNED, DESK);

describe(pinned, () => {
  it("opens where the keyboard is, or where it is told to", () => {
    expect(opened).toMatchObject({ away: false, screen: "left" });
    expect(pinned(UNPINNED, { ...DESK, opensOn: "right" }).screen).toBe(
      "right",
    );
  });

  it("is the same object while nothing changes", () => {
    expect(pinned(opened, DESK)).toBe(opened);
  });

  it("stays, with the keyboard, when the focus moves by itself", () => {
    // An app on the other monitor asking for the keyboard.
    expect(pinned(opened, { ...DESK, focused: "right" })).toMatchObject({
      away: false,
      screen: "left",
    });
  });

  it("stays without the keyboard while the user is on another screen", () => {
    const visit = { screen: "right", takesDialogs: false };
    const left = pinned(opened, { ...DESK, focused: "right", visit });
    expect(left).toMatchObject({ away: true, screen: "left" });

    expect(pinned(left, { ...DESK, visit })).toMatchObject({
      away: false,
      screen: "left",
    });
  });

  it("moves to the screen a visit takes it to, unless the user left it", () => {
    const leaving = { screen: "right", takesDialogs: false };
    const taking = { screen: "right", takesDialogs: true };
    expect(pinned(opened, { ...DESK, visit: taking })).toMatchObject({
      away: false,
      screen: "right",
    });

    const left = pinned(opened, { ...DESK, visit: leaving });
    expect(pinned(left, { ...DESK, visit: taking }).screen).toBe("left");
  });

  it("is never left while it covers every screen", () => {
    const visit = { screen: "right", takesDialogs: false };
    expect(pinned(opened, { ...DESK, visit, wide: true }).away).toBe(false);
  });

  it("goes to the screen in use when its own is unplugged", () => {
    const visit = { screen: "right", takesDialogs: false };
    const left = pinned(opened, { ...DESK, focused: "right", visit });
    expect(
      pinned(left, { ...DESK, focused: "right", gone: true, visit }),
    ).toMatchObject({ away: false, screen: "right" });
  });

  it("keeps its screen while it closes, and opens anew on the focused one", () => {
    const closing = pinned(opened, { ...DESK, focused: "right", open: false });
    expect(closing.screen).toBe("left");
    expect(pinned(closing, { ...DESK, focused: "right" }).screen).toBe("right");
  });

  it("does not answer a visit from before it opened", () => {
    const visit = { screen: "right", takesDialogs: false };
    expect(pinned(UNPINNED, { ...DESK, visit }).away).toBe(false);
  });
});
