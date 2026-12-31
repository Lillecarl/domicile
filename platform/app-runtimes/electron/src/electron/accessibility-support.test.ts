import { describe, expect, it } from "bun:test";

import { createAccessibilitySupport } from "./accessibility-support.ts";

const make = (ready = true) => {
  const heard: boolean[] = [];
  const support = createAccessibilitySupport(
    () => ready,
    (enabled) => {
      heard.push(enabled);
    },
  );
  return { heard, support };
};

// Each answer is what Electron 45.2.1 gave on Linux.
describe(createAccessibilitySupport, () => {
  it("is off until the app turns it on, and says each time it's set", () => {
    const { heard, support } = make();
    expect(support.isEnabled()).toBe(false);
    expect(support.features()).toEqual([]);

    support.setEnabled(true);
    expect(support.isEnabled()).toBe(true);
    expect(support.features()).toEqual([
      "nativeAPIs",
      "webContents",
      "inlineTextBoxes",
      "extendedProperties",
    ]);

    support.setEnabled(false);
    expect(support.features()).toEqual([]);
    expect(heard).toEqual([true, false]);
  });

  it("takes features one by one, on only with all that turning it on gives", () => {
    const { support } = make();

    support.setFeatures(["screenReader", "html"]);
    expect(support.features()).toEqual(["html", "screenReader"]);
    expect(support.isEnabled()).toBe(false);

    support.setEnabled(true);
    expect(support.features()).toEqual(["html", "screenReader"]);
  });

  it("refuses a feature Electron doesn't know, and keeps what it had", () => {
    const { heard, support } = make();
    support.setFeatures(["html"]);

    expect(() => support.setFeatures(["zz"])).toThrow(
      "Unknown accessibility feature: zz",
    );
    expect(support.features()).toEqual(["html"]);
    expect(heard).toEqual([false]);
  });

  it("can't be set before the app is ready", () => {
    const { support } = make(false);

    expect(() => support.setEnabled(true)).toThrow(
      "app.setAccessibilitySupportEnabled() can only be called after app is ready",
    );
    expect(() => support.setFeatures([])).toThrow(
      "app.setAccessibilitySupportFeatures() can only be called after app is ready",
    );
  });
});
