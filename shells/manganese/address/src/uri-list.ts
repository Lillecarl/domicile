/**
 * The first address in a drag's `text/uri-list` (RFC 2483), past its
 * comments, or `undefined` when it has none.
 */
export const firstUri = (uriList: string): string | undefined =>
  uriList
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== "" && !line.startsWith("#"));
