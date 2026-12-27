/** A `/proc/stat`'s busy time, all processors together, in hundredths. */
export const busyJiffies = (stat: string): number => {
  const [name, ...times] = (stat.split("\n")[0] ?? "").split(/\s+/);
  if (name === "cpu" && times.length >= 5) {
    // The fourth and fifth are idle and waiting for a disk; the ones after the
    // eighth are in the first two already.
    return times
      .slice(0, 8)
      .filter((_, index) => index !== 3 && index !== 4)
      .reduce((sum, time) => sum + Number(time), 0);
  } else {
    throw new Error("/proc/stat doesn't start with every processor's times");
  }
};

/** An energy counter in microjoules, which starts again after `range`. */
export type Energy = { readonly used: bigint; readonly range: bigint };

/** The microjoules used from `before` to `after`. */
export const energyBetween = (before: Energy, after: Energy): bigint =>
  after.used >= before.used
    ? after.used - before.used
    : after.used + after.range - before.used;

/** The frames each output was told it had shown, in a kernel trace. */
export const framesIn = (trace: string): Readonly<Record<string, number>> =>
  Object.fromEntries(
    Object.entries(
      Object.groupBy(
        trace.matchAll(/drm_vblank_event_delivered:.*\bcrtc=(\d+)/g),
        ([, crtc = ""]) => `crtc ${crtc}`,
      ),
    ).map(([crtc, frames = []]) => [crtc, frames.length]),
  );
