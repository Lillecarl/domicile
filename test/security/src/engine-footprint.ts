import type { ChangedContent } from "./changed-content";
import type { Finding } from "./finding";

const SERIES = new Bun.Glob("platform/core/engine/patches/*.patch");

/** Chromium's network, sync, crash, metrics, update and sign-in code: where the browser talks to servers. */
const NETWORK =
  /^(?:net|google_apis|services\/network|content\/browser\/(?:loader|network)|components\/(?:sync|crash|metrics|update_client|safe_browsing|variations|signin)|chrome\/browser\/(?:net|sync|metrics|updates|safe_browsing|signin))\//u;

/**
 * Flags a changed patch that edits a Chromium directory outside `directories`
 * (engine-footprint.json), or edits network code anywhere. Paths are read from
 * the patch's own `diff --git` headers, so what it edits is exact.
 */
export const engineFootprintFindings = (
  files: readonly ChangedContent[],
  directories: readonly string[],
): Finding[] => {
  const allowed = new Set(directories);
  return files
    .filter(({ path, after }) => SERIES.match(path) && after !== undefined)
    .flatMap(({ path, after }) => {
      const edited = [
        ...(after ?? "").matchAll(/^diff --git a\/(\S+) /gmu),
      ].map(([, file]) => `${file}`);
      return [
        ...(edited.some((file) => !allowed.has(dirname(file)))
          ? [
              {
                path,
                rule: "engine-footprint",
                why: "It edits a Chromium directory the series has not edited.",
              },
            ]
          : []),
        ...(edited.some((file) => NETWORK.test(file))
          ? [
              {
                path,
                rule: "engine-network",
                why: "It edits Chromium's network, sync, crash, metrics or update code.",
              },
            ]
          : []),
      ];
    });
};

const dirname = (file: string): string =>
  file.slice(0, Math.max(file.lastIndexOf("/"), 0)) || ".";
