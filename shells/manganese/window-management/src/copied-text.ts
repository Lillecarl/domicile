import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";

/**
 * How many characters of a copy the compositor hands the shell: of text, and
 * of a web address. Its `PREVIEW_CHARACTERS` and `ADDRESS_CHARACTERS`, in
 * `platform/core/host/src/clipboard.rs`.
 */
const CUT_LENGTHS: readonly number[] = [480, 16_384];

/**
 * The text on the clipboard, or `undefined` when the shell can't have all of
 * it: an image, a copy cut short, or one its app marks as a password.
 */
export const copiedText = (
  domicile: Pick<Domicile, "clipboard">,
): string | undefined => {
  const copy = domicile.clipboard.entries?.find(({ current }) => current);
  return copy === undefined ||
    copy.image ||
    CUT_LENGTHS.includes([...copy.preview].length)
    ? undefined
    : copy.preview;
};
