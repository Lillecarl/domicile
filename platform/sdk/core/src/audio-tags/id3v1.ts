// An ID3v1 tag: the last 128 bytes of an MP3. https://id3.org/ID3v1

import type { Result } from "@cprussin/option-result";

import type { AudioTags } from "../file-preview";
import type { SystemError } from "../system";
import { holds, latin1 } from "./bytes";
import { audioTagsOf, NOTHING_SAID, said } from "./parsed-tags";
import type { ReadBytes } from "./read-bytes";

const TAG_BYTES = 128;

/** Each text's length. The title, artist and album follow `TAG` in order. */
const TEXT_BYTES = 30;

/** The tags of the ID3v1 tag that ends a file of `size` bytes, if one does. */
export const id3v1Tags = async (
  read: ReadBytes,
  size: number,
): Promise<Result<AudioTags, SystemError>> =>
  (await read(Math.max(0, size - TAG_BYTES), TAG_BYTES)).map((bytes) =>
    audioTagsOf(
      holds(bytes, "TAG")
        ? {
            ...NOTHING_SAID,
            album: textAt(bytes, 2),
            artist: textAt(bytes, 1),
            title: textAt(bytes, 0),
          }
        : NOTHING_SAID,
    ),
  );

/** The `nth` text, without the NULs or spaces that pad it. */
const textAt = (tag: Uint8Array, nth: number): string | undefined => {
  const at = "TAG".length + nth * TEXT_BYTES;
  return said(
    latin1(tag.subarray(at, at + TEXT_BYTES))
      .split("\0")[0]
      ?.trimEnd(),
  );
};
