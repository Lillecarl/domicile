import { runManganese } from "@domicile-desktop/manganese";

// A flat mouse, so a move of N units is N pixels.
export const input = { mouse: { accel_profile: "flat" } };
export const Shell = runManganese();
