import { describe, expect, it } from "bun:test";

import type { Client } from "./graphics";
import { busyBetween, parseClient } from "./graphics";

const INTEL = `pos:	0
flags:	02100002
drm-driver:	i915
drm-client-id:	7
drm-pdev:	0000:00:02.0
drm-engine-render:	9288864723 ns
drm-engine-copy:	2035071108 ns
`;

describe("parseClient", () => {
  it("reads the render engine's time from Intel's older driver", () => {
    expect(parseClient(INTEL, "chrome")).toEqual([
      "0000:00:02.0 7",
      { command: "chrome", spent: 9_288_864_723n },
    ]);
  });

  it("reads AMD's, which it calls gfx", () => {
    expect(
      parseClient(
        "drm-client-id:	3\ndrm-pdev:	0000:c1:00.0\ndrm-engine-gfx:	12 ns\ndrm-engine-dec:	5 ns\n",
        "sway",
      ),
    ).toEqual(["0000:c1:00.0 3", { command: "sway", spent: 12n }]);
  });

  it("reads cycles from Intel's newer driver", () => {
    expect(
      parseClient(
        "drm-client-id:	3\ndrm-pdev:	0000:00:02.0\ndrm-cycles-rcs:	25\ndrm-total-cycles-rcs:	100\n",
        "sway",
      ),
    ).toEqual(["0000:00:02.0 3", { command: "sway", spent: 25n, total: 100n }]);
  });

  it("passes over a file that is no graphics card's", () => {
    expect(parseClient("pos:	0\nflags:	02\n", "bash")).toBeUndefined();
  });

  it("passes over a card with no render engine, such as a virtual one", () => {
    expect(
      parseClient("drm-driver:	virtio_gpu\ndrm-client-id:	1\n", "sway"),
    ).toBeUndefined();
  });
});

const clients = (of: Record<string, Client>) => new Map(Object.entries(of));

describe("busyBetween", () => {
  it("adds up each command's share of the time", () => {
    expect(
      busyBetween(
        clients({
          a: { command: "chrome", spent: 100n },
          b: { command: "chrome", spent: 0n },
          c: { command: "foot", spent: 50n },
        }),
        clients({
          a: { command: "chrome", spent: 200n },
          b: { command: "chrome", spent: 100n },
          c: { command: "foot", spent: 50n },
        }),
        1000,
      ),
    ).toEqual({ chrome: 0.2, foot: 0 });
  });

  it("counts a client that came after the start from nothing", () => {
    expect(
      busyBetween(
        clients({}),
        clients({ a: { command: "foot", spent: 100n } }),
        1000,
      ),
    ).toEqual({ foot: 0.1 });
  });

  it("takes cycles out of the card's own total", () => {
    expect(
      busyBetween(
        clients({ a: { command: "sway", spent: 10n, total: 100n } }),
        clients({ a: { command: "sway", spent: 60n, total: 300n } }),
        1000,
      ),
    ).toEqual({ sway: 0.25 });
  });
});
