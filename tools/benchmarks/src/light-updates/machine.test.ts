import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  conditions,
  measure,
  readablePackages,
  readClients,
  watchFrames,
} from "./machine";

const client = (id: number, spent: number) =>
  `drm-client-id:	${id.toString()}\ndrm-pdev:	0000:00:02.0\ndrm-engine-render:	${spent.toString()} ns\n`;

/** A computer's files, which `write` changes. */
const computer = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "light-updates-"));
  const write = (changed: Record<string, string>) => {
    for (const [path, text] of Object.entries(changed)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
  };
  write(files);
  return { root, write };
};

const LAPTOP = {
  "proc/7/comm": "chrome\n",
  "proc/7/fdinfo/10": client(3, 1000),
  "proc/7/fdinfo/11": client(3, 1000),
  "proc/7/fdinfo/12": "pos:	0\n",
  "proc/cpuinfo": "processor	: 0\nmodel name	: A Processor\n",
  "proc/stat": "cpu  100 0 0 900 0 0 0 0 0 0\n",
  "proc/sys/kernel/osrelease": "7.3.4\n",
  "sys/class/power_supply/AC/online": "0\n",
  "sys/class/power_supply/AC/type": "Mains\n",
  "sys/class/power_supply/BAT0/type": "Battery\n",
  "sys/class/powercap/intel-rapl:0:0/name": "core\n",
  "sys/class/powercap/intel-rapl:0/energy_uj": "5000000\n",
  "sys/class/powercap/intel-rapl:0/max_energy_range_uj": "9000000\n",
  "sys/class/powercap/intel-rapl:0/name": "package-0\n",
  "sys/class/powercap/intel-rapl:1/name": "psys\n",
  "sys/firmware/acpi/platform_profile": "quiet\n",
};

describe("readClients", () => {
  it("counts a graphics client that two files share once", () => {
    const { root } = computer(LAPTOP);

    expect([...readClients(root).values()]).toEqual([
      { command: "chrome", spent: 1000n },
    ]);
  });
});

describe("measure", () => {
  it("measures what changed", async () => {
    const { root, write } = computer(LAPTOP);
    const packages = readablePackages(root);
    const measuring = measure(root, 0.2, packages, undefined);
    write({
      "proc/7/fdinfo/10": client(3, 20_001_000),
      "proc/7/fdinfo/11": client(3, 20_001_000),
      "proc/stat": "cpu  120 0 0 980 0 0 0 0 0 0\n",
      "sys/class/powercap/intel-rapl:0/energy_uj": "1000000\n",
    });
    const { cpuCores, framesPerSecond, packageWatts, renderBusy } =
      await measuring;

    // Each is per second, over at least 0.2 s: 20 ms of rendering, 5 J past
    // the counter's end, and 0.2 s of processor time.
    const seconds = 5 / (packageWatts ?? 0);
    expect(seconds).toBeGreaterThanOrEqual(0.19);
    expect((renderBusy.chrome ?? 0) * seconds).toBeCloseTo(0.02);
    expect(cpuCores * seconds).toBeCloseTo(0.2);
    expect(framesPerSecond).toBeUndefined();
  });

  it("measures no power where it can't be read", async () => {
    const { root } = computer({
      ...LAPTOP,
      "sys/class/power_supply/x/type": "",
    });

    expect(await measure(root, 0.01, [], undefined)).not.toHaveProperty(
      "packageWatts",
    );
  });
});

describe("watchFrames", () => {
  it("counts none where the kernel can't be asked", () => {
    expect(watchFrames(computer(LAPTOP).root)).toBeUndefined();
  });
});

describe("conditions", () => {
  it("says what the results depend on", () => {
    expect(conditions(computer(LAPTOP).root)).toEqual({
      kernelRelease: "7.3.4",
      onMains: false,
      platformProfile: "quiet",
      processor: "A Processor",
    });
  });
});
