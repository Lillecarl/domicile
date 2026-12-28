/**
 * Whether `text` holds every word of `query`, in any case: what the host's
 * file search and the application search ask of a row.
 *
 * Until a search answers, the rows of the one before stay up. Those that no
 * longer match must go, as Enter takes the first row.
 */
export const holdsEveryWord = (text: string, query: string): boolean => {
  const lowered = text.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => lowered.includes(word));
};
