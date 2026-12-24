import type { AudioDevice } from "@domicile-desktop/system-audio/audio";

/** How far one step of the wheel moves the volume. */
const WHEEL_STEP = 0.05;

/** The output's volume after one wheel step, rounded and clamped to 0–1. */
export const stepped = (output: AudioDevice, direction: -1 | 1) =>
  Math.min(
    1,
    Math.max(
      0,
      Math.round((output.volume + direction * WHEEL_STEP) * 100) / 100,
    ),
  );
