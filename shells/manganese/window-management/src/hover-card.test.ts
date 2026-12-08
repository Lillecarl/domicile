import { describe, expect, it } from "bun:test";

import { hoverCardDelay } from "./hover-card";

describe("hoverCardDelay", () => {
  it("opens soonest on a tab no wider than its icon", () => {
    expect(hoverCardDelay(40)).toBe(300);
    expect(hoverCardDelay(10)).toBe(300);
  });

  it("opens latest on a tab at its full width or a stack's wider bar", () => {
    expect(hoverCardDelay(240)).toBe(800);
    expect(hoverCardDelay(1200)).toBe(800);
  });

  it("opens sooner on a narrower tab", () => {
    expect(hoverCardDelay(100)).toBeGreaterThan(300);
    expect(hoverCardDelay(100)).toBeLessThan(hoverCardDelay(200));
    expect(hoverCardDelay(200)).toBeLessThan(800);
  });
});
