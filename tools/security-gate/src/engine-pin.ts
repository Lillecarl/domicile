import type { ChangedContent } from "./changed-content";
import type { Finding } from "./finding";

export const PIN = "platform/core/engine/CHROMIUM_PIN";
export const VERSION = "platform/core/engine/CHROMIUM_VERSION";

/**
 * Holds a change of the Chromium pin that doesn't move Chromium forward. CI
 * builds the pin only from a commit on Chromium's main (engine-reset.sh), and
 * checks CHROMIUM_VERSION is that commit's version
 * (test-the-chromium-version-is-the-pins.sh), so a pin whose version doesn't
 * rise is one that goes back to an older Chromium, with the fixes made since
 * taken out.
 */
export const enginePinFindings = (
  files: readonly ChangedContent[],
): Finding[] => {
  const pin = files.find(({ path }) => path === PIN);
  if (pin === undefined || pin.before === pin.after) {
    return [];
  }
  const version = files.find(({ path }) => path === VERSION);
  const before = parse(version?.before);
  const after = parse(version?.after);
  if (
    pin.before !== undefined &&
    PLAIN.test(pin.after ?? "") &&
    before !== undefined &&
    after !== undefined &&
    later(after, before)
  ) {
    return [];
  }
  return [
    {
      path: PIN,
      rule: "engine-pin",
      subject: JSON.stringify({
        pin: { after: pin.after, before: pin.before },
        version: { after: version?.after, before: version?.before },
      }),
      why: "It moves the Chromium the engine builds on without raising CHROMIUM_VERSION: back to an older Chromium, to one whose version can't be read, with the pin added or removed, or not written as comment lines and then one commit id (which every reader reads the same way).",
    },
  ];
};

/**
 * A pin as every reader of it reads the same commit: comment lines, then one
 * commit id. CI's scripts drop the comments and join the rest, but the
 * version check reads the last line, so a pin split across lines, or with a
 * comment after it, could be one commit to the build and another to the check.
 */
const PLAIN = /^(?:#[^\n]*\n)*[0-9a-f]{40}\n$/;

/** A Chromium version (`161.0.8206.0`) as its four numbers. */
const parse = (text: string | undefined): number[] | undefined => {
  const match = /^(\d+)\.(\d+)\.(\d+)\.(\d+)\n?$/.exec(text ?? "");
  return match === null ? undefined : match.slice(1).map(Number);
};

/** Whether version `a` is later than `b`. */
const later = (a: readonly number[], b: readonly number[]): boolean => {
  const at = a.findIndex((part, index) => part !== b[index]);
  return at !== -1 && (a[at] ?? 0) > (b[at] ?? 0);
};
