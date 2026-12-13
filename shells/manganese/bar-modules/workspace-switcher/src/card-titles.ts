// The window titles a workspace chip's card lists: all of them, or as many as
// fit with a last line for the rest.

/** The most lines of titles a card has, its "N more" line included. */
const CARD_LINES = 5;

/** The titles a card lists, and how many it leaves to its "N more" line. */
export type CardTitles<T> = {
  /** How many titles it leaves out, or `0` for none and no "N more" line. */
  more: number;
  shown: readonly T[];
};

/**
 * The first of `titles` that fit in `CARD_LINES` lines, and how many are left
 * out. A card with more keeps its last line for "N more", so it never says "1
 * more" in place of the one title that would fit there.
 */
export const cardTitles = <T>(titles: readonly T[]): CardTitles<T> => {
  if (titles.length <= CARD_LINES) {
    return { more: 0, shown: titles };
  } else {
    const shown = titles.slice(0, CARD_LINES - 1);
    return { more: titles.length - shown.length, shown };
  }
};
