import { describe, expect, it } from "bun:test";
import { renderHook } from "@testing-library/react";

import { heldBacklight } from "./held-backlight.fixture";
import { useBrightnessKeys } from "./useBrightnessKeys";

/** The keys on a backlight at `level`, with no bar showing it. */
const keysAt = (level: number) => {
  const held = heldBacklight();
  const { result } = renderHook(() => useBrightnessKeys(held.backlight));
  held.report(level);
  return {
    asked: held.asked,
    keys: result.current,
    refuse: held.refuse,
    report: held.report,
  };
};

describe("useBrightnessKeys", () => {
  it("steps the brightness by 5%", () => {
    const { asked, keys } = keysAt(0.5);

    const levels = [keys.up(), keys.down()];

    expect(asked).toEqual([0.55, 0.45]);
    expect(levels).toEqual([0.55, 0.45]);
  });

  // Such a panel rounds 45% back to 50%, and reports nothing.
  it("goes on from the level last asked for on a panel with ten steps", () => {
    const { asked, keys, report } = keysAt(0.5);

    keys.down();
    keys.down();
    report(0.4);
    keys.down();
    keys.down();

    expect(asked).toEqual([0.45, 0.4, 0.35, 0.3]);
  });

  it("never goes back while a key is held and the reports come late", () => {
    const { asked, keys, report } = keysAt(1);

    keys.down();
    keys.down();
    keys.down();
    report(0.95);
    keys.down();
    report(0.9);
    keys.down();

    expect(asked).toEqual([0.95, 0.9, 0.85, 0.8, 0.75]);
  });

  it("goes on from the level another program set", () => {
    const { asked, keys, report } = keysAt(0.5);

    keys.down();
    report(0.45);
    report(0.8);
    keys.down();

    expect(asked).toEqual([0.45, 0.75]);
  });

  it("asks for the same level again when the last one was refused", () => {
    const { asked, keys, refuse } = keysAt(0.5);

    keys.down();
    refuse();
    keys.down();

    expect(asked).toEqual([0.45, 0.45]);
  });

  it("keeps the brightness between 0 and 100%", () => {
    const bright = keysAt(0.98);
    const dim = keysAt(0.02);

    bright.keys.up();
    dim.keys.down();

    expect([...bright.asked, ...dim.asked]).toEqual([1, 0]);
  });

  it("does nothing on a machine without a backlight", () => {
    const held = heldBacklight();
    const { result } = renderHook(() => useBrightnessKeys(held.backlight));

    const level = result.current.up();

    expect(held.asked).toEqual([]);
    expect(level).toBeUndefined();
  });
});
