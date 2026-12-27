// Reads the computer's counters. See the README for what needs root. Each takes
// the root directory, `/` but in tests.

import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

import type { Energy } from "./counters";
import { busyJiffies, energyBetween, framesIn } from "./counters";
import type { Clients } from "./graphics";
import { busyBetween, parseClient } from "./graphics";
import type { Sample } from "./report";

const JIFFIES_A_SECOND = 100;
const MICROJOULES = 1e6;
const NANOSECONDS = 1e9;

const POWER = "sys/class/powercap";
const TRACING = "sys/kernel/tracing/instances";
const SUPPLIES = "sys/class/power_supply";
const FIRMWARE = "sys/firmware/acpi";

/** A trace of the frames shown, apart from any other the computer runs. */
export type Frames = {
  /** Forgets the frames so far. */
  readonly clear: () => void;
  /** Each output's frames since. */
  readonly count: () => Readonly<Record<string, number>>;
  readonly stop: () => void;
};

/** Starts counting frames, or `undefined` for a user who may not. */
export const watchFrames = (root: string): Frames | undefined => {
  if (mayWrite(join(root, TRACING))) {
    const at = join(root, TRACING, "domicile-light-updates");
    // There already after an interrupted run.
    mkdirSync(at, { recursive: true });
    writeFileSync(
      join(at, "events/drm/drm_vblank_event_delivered/enable"),
      "1",
    );
    return {
      clear: () => {
        writeFileSync(join(at, "trace"), "");
      },
      count: () => framesIn(readFileSync(join(at, "trace"), "utf8")),
      stop: () => {
        // The kernel's directory: its files go with it.
        rmdirSync(at);
      },
    };
  } else {
    return undefined;
  }
};

/** The processor packages whose energy this user may read. */
export const readablePackages = (root: string): string[] =>
  listed(join(root, POWER))
    .filter((zone) => /^intel-rapl:\d+$/.test(basename(zone)))
    .filter(
      (zone) =>
        read(zone, "name").startsWith("package") &&
        mayRead(join(zone, "energy_uj")),
    );

/** Measures for `seconds`, without a wake-up of its own until the end. */
export const measure = async (
  root: string,
  seconds: number,
  packages: readonly string[],
  frames: Frames | undefined,
): Promise<Omit<Sample, "condition" | "pass">> => {
  frames?.clear();
  const before = snapshot(root, packages);
  await wait(seconds * 1000);
  const after = snapshot(root, packages);
  const shown = frames?.count();
  const nanoseconds = Number(after.at - before.at);
  const elapsed = nanoseconds / NANOSECONDS;
  return {
    cpuCores: (after.jiffies - before.jiffies) / JIFFIES_A_SECOND / elapsed,
    renderBusy: busyBetween(before.graphics, after.graphics, nanoseconds),
    ...(packages.length > 0 && {
      packageWatts: Number(energyUsed(before, after)) / MICROJOULES / elapsed,
    }),
    ...(shown !== undefined && {
      framesPerSecond: Object.fromEntries(
        Object.entries(shown).map(([crtc, count]) => [crtc, count / elapsed]),
      ),
    }),
  };
};

/** What the results depend on, besides the desktop. Names no user or host. */
export const conditions = (root: string) => ({
  kernelRelease: read(join(root, "proc/sys/kernel"), "osrelease"),
  onMains: listed(join(root, SUPPLIES))
    .filter((supply) => read(supply, "type") === "Mains")
    .some((supply) => read(supply, "online") === "1"),
  platformProfile: existsSync(join(root, FIRMWARE, "platform_profile"))
    ? read(join(root, FIRMWARE), "platform_profile")
    : undefined,
  processor: /^model name\s*: (.*)$/m.exec(
    read(join(root, "proc"), "cpuinfo"),
  )?.[1],
});

type Snapshot = {
  readonly at: bigint;
  readonly graphics: Clients;
  readonly energy: readonly Energy[];
  readonly jiffies: number;
};

const snapshot = (root: string, packages: readonly string[]): Snapshot => ({
  // After the graphics clients, which take longest to read.
  at: process.hrtime.bigint(),
  energy: packages.map((zone) => ({
    range: BigInt(read(zone, "max_energy_range_uj")),
    used: BigInt(read(zone, "energy_uj")),
  })),
  graphics: readClients(root),
  jiffies: busyJiffies(read(join(root, "proc"), "stat")),
});

const energyUsed = (before: Snapshot, after: Snapshot): bigint =>
  after.energy.reduce((sum, energy, index) => {
    const start = before.energy[index];
    if (start === undefined) {
      throw new Error("a processor package appeared while measuring");
    } else {
      return sum + energyBetween(start, energy);
    }
  }, 0n);

/** Every graphics client of the processes this user may look into. */
export const readClients = (root: string): Clients =>
  new Map(
    listed(join(root, "proc"))
      .filter((path) => /^\d+$/.test(basename(path)))
      .flatMap((directory) =>
        whileThere(() => {
          const command = read(directory, "comm");
          return readdirSync(join(directory, "fdinfo")).flatMap((fd) =>
            whileThere(() => {
              const client = parseClient(
                readFileSync(join(directory, "fdinfo", fd), "utf8"),
                command,
              );
              return client === undefined ? [] : [client];
            }),
          );
        }),
      ),
  );

/** `look`'s answer, or nothing from a process that has ended or is private. */
const whileThere = <T>(look: () => T[]): T[] => {
  try {
    return look();
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      ["EACCES", "ENOENT", "EPERM", "ESRCH"].includes(String(error.code))
    ) {
      return [];
    } else {
      throw error;
    }
  }
};

/** The paths in `directory`, none if the computer has no such directory. */
const listed = (directory: string): string[] =>
  existsSync(directory)
    ? readdirSync(directory).map((name) => join(directory, name))
    : [];

const read = (directory: string, name: string): string =>
  readFileSync(join(directory, name), "utf8").trim();

const mayRead = (path: string): boolean => may(path, constants.R_OK);

const mayWrite = (path: string): boolean => may(path, constants.W_OK);

const may = (path: string, mode: number): boolean => {
  try {
    accessSync(path, mode);
    return true;
  } catch {
    // How node says no: `accessSync` has no other answer.
    return false;
  }
};
