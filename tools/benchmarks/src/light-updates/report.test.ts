import { describe, expect, it } from "bun:test";

import type { Sample } from "./report";
import { markdown, rowsOf } from "./report";

const sample = (
  pass: number,
  condition: readonly number[],
  packageWatts: number,
): Sample => ({
  condition,
  cpuCores: 0.05,
  framesPerSecond: { "crtc 0": 10, "crtc 1": 0.5 },
  packageWatts,
  pass,
  renderBusy: { chrome: 0.02, foot: 0.01 },
});

describe("rowsOf", () => {
  it("compares power with the static sample of the same pass", () => {
    // The machine warmed up by 1 W between the passes, which is no cost of
    // the terminal's.
    const [baseline, one] = rowsOf([
      sample(0, [], 4),
      sample(0, [1], 6),
      sample(1, [1], 7),
      sample(1, [], 5),
    ]);

    expect(baseline?.condition).toBe("static");
    expect(baseline?.wattsOverStatic).toEqual({ max: 0, median: 0, min: 0 });
    expect(one?.packageWatts).toEqual({ max: 7, median: 6.5, min: 6 });
    expect(one?.wattsOverStatic).toEqual({ max: 2, median: 2, min: 2 });
  });

  it("adds up the processes and the outputs", () => {
    const [row] = rowsOf([sample(0, [], 4)]);

    expect(row?.renderBusy.median).toBeCloseTo(0.03);
    expect(row?.framesPerSecond?.median).toBe(10.5);
  });

  it("leaves out what any sample lacks", () => {
    const { packageWatts: _, ...without } = sample(1, [], 4);
    const [row] = rowsOf([sample(0, [], 4), without]);

    expect(row).not.toHaveProperty("packageWatts");
    expect(row).not.toHaveProperty("wattsOverStatic");
  });

  it("refuses a pass with nothing to compare with", () => {
    expect(() => rowsOf([sample(0, [1], 4)])).toThrow("no static sample");
  });
});

describe("markdown", () => {
  it("writes each middle value and its range", () => {
    const { framesPerSecond: _, ...without } = sample(0, [], 4);

    expect(markdown(rowsOf([without]))).toContain(
      "| static | 3.00% (3.00% to 3.00%) | 4.00 W (4.00 W to 4.00 W) | 0.00 W (0.00 W to 0.00 W) | not measured | 5.0% (5.0% to 5.0%) |",
    );
  });
});
