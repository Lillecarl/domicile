// A file's content type, by name, from shared-mime-info's `mime/globs2`. See
// https://specifications.freedesktop.org/shared-mime-info-spec/latest/.

import type { Option, Result } from "@cprussin/option-result";
import { None, Ok, Some } from "@cprussin/option-result";
import type { SystemError } from "@domicile-desktop/sdk/system";
import { FileType } from "@domicile-desktop/sdk/system";
import type { AppsDesktop } from "./apps-desktop";

import { globOf } from "./glob";
import { allOk, orAbsent } from "./results";

/** How much of a file is read to tell text from bytes. */
const SNIFFED = 4096;

/** The type shared-mime-info gives every directory. */
const DIRECTORY = "inode/directory";

/** One `globs2` line. */
type Glob = { weight: number; type: string; pattern: string; glob: RegExp };

/**
 * `path`'s content type, or nothing when no glob matches its name.
 *
 * Matches the name only; contents are not sniffed. Reads `mime/globs2` under
 * each of `dataDirs`, missing ones skipped. The heaviest match wins, then the
 * longest pattern, then the earliest directory.
 */
export const contentTypeOf = async (
  domicile: AppsDesktop,
  dataDirs: readonly string[],
  path: string,
): Promise<Result<Option<string>, SystemError>> =>
  (await domicile.files.stat(path)).andThenAsync(async ({ fileType }) =>
    fileType === FileType.Directory
      ? Ok<Option<string>, SystemError>(Some(DIRECTORY))
      : allOk(
          await Promise.all(
            dataDirs.map(async (dir) =>
              orAbsent(
                await domicile.files.readText(`${dir}/mime/globs2`),
                "",
              ).map(globsIn),
            ),
          ),
        ).map((globs) => matching(globs.flat(), nameOf(path))),
  );

/** The type of the best glob matching `name`. */
const matching = (globs: readonly Glob[], name: string): Option<string> => {
  const best = globs
    .filter(({ glob }) => glob.test(name))
    .toSorted(
      (a, b) => b.weight - a.weight || b.pattern.length - a.pattern.length,
    )[0];
  return best === undefined ? None() : Some(best.type);
};

/** The globs `text` lists: `weight:type:glob[:flags]`. */
const globsIn = (text: string): Glob[] =>
  text
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => {
      const [weight = "", type = "", pattern = "", flags = ""] =
        line.split(":");
      const glob = globOf(pattern);
      return {
        glob: flags.split(",").includes("cs")
          ? glob
          : new RegExp(glob.source, `${glob.flags}i`),
        pattern,
        type,
        weight: Number(weight),
      };
    });

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/**
 * Whether the file at `path` starts as text: UTF-8 without control
 * characters other than whitespace and backspace, as GIO guesses and
 * `domicile open` reads. An empty file is text.
 */
export const readsAsText = async (
  domicile: AppsDesktop,
  path: string,
): Promise<Result<boolean, SystemError>> =>
  (await domicile.files.read(path, { length: SNIFFED })).map(
    (start) => isUtf8(start) && start.every(isPlain),
  );

/**
 * Whether `start` is UTF-8, but for a character cut off where a full read
 * stopped.
 */
const isUtf8 = (start: Uint8Array): boolean => {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(start, {
      stream: start.length === SNIFFED,
    });
    return true;
  } catch (error) {
    // A fatal decoder throws a TypeError on bytes that are no UTF-8: the
    // answer, not a failure.
    if (error instanceof TypeError) {
      return false;
    } else {
      throw error;
    }
  }
};

/** GIO's whitespace, which counts a vertical tab, and backspace. */
const PLAIN_CONTROLS = [0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d];

/** Whether `byte` is no control character but `PLAIN_CONTROLS`'s. */
const isPlain = (byte: number): boolean =>
  (byte >= 0x20 && byte !== 0x7f) || PLAIN_CONTROLS.includes(byte);
