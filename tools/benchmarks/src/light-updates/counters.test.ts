import { describe, expect, it } from "bun:test";

import { busyJiffies, energyBetween, framesIn } from "./counters";

describe("busyJiffies", () => {
  it("leaves out idle time, waiting and what is counted twice", () => {
    expect(
      busyJiffies("cpu  100 2 30 9000 500 4 5 6 70 8\ncpu0 1 1 1 1 1 1\n"),
    ).toBe(147);
  });

  it("refuses a file that is something else", () => {
    expect(() => busyJiffies("intr 1 2 3 4 5 6")).toThrow("/proc/stat");
  });
});

describe("energyBetween", () => {
  it("is the difference", () => {
    expect(
      energyBetween({ range: 1000n, used: 10n }, { range: 1000n, used: 30n }),
    ).toBe(20n);
  });

  it("goes on past the counter's end", () => {
    expect(
      energyBetween({ range: 1000n, used: 990n }, { range: 1000n, used: 5n }),
    ).toBe(15n);
  });
});

describe("framesIn", () => {
  it("counts each output's frames", () => {
    expect(
      framesIn(`# tracer: nop
 chrome-9 [001] d..1.  12.1: drm_vblank_event_delivered: file=00000000f1, crtc=0, seq=11
 chrome-9 [001] d..1.  12.2: drm_vblank_event_delivered: file=00000000f1, crtc=1, seq=40
 chrome-9 [002] d..1.  12.2: drm_vblank_event_delivered: file=00000000f1, crtc=0, seq=17
`),
    ).toEqual({ "crtc 0": 2, "crtc 1": 1 });
  });
});
