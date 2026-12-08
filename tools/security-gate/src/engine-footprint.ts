import type { ChangedContent } from "./changed-content";
import type { Finding } from "./finding";
import { NETWORK_FILE } from "./network-code";
import { patchedFiles, SERIES } from "./patch-code";

/**
 * Flags a changed patch that edits a Chromium directory outside `directories`
 * (engine-footprint.json), or edits network code anywhere. Paths are read from
 * the patch's own headers, as `git apply` reads them, so what it edits is exact.
 */
export const engineFootprintFindings = (
  files: readonly ChangedContent[],
  directories: readonly string[],
): Finding[] => {
  const allowed = new Set(directories);
  return files
    .filter(({ path, after }) => SERIES.match(path) && after !== undefined)
    .flatMap(({ path, after }) => {
      const edited = patchedFiles(after ?? "").flatMap(({ paths }) => paths);
      const outside = [
        ...new Set(
          edited.map(dirname).filter((directory) => !allowed.has(directory)),
        ),
      ].sort();
      return [
        ...(outside.length > 0
          ? [
              {
                path,
                rule: "engine-footprint",
                // The directories, not the patch: the patch's code is not
                // what this finding holds.
                subject: JSON.stringify(outside),
                why: "It edits a Chromium directory the series has not edited.",
              },
            ]
          : []),
        ...(edited.some((file) => NETWORK_FILE.test(file))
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
