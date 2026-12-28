// What went wrong with the scanner, in the user's words.

import type { Trouble } from "./scanner-service";
import { troubleOf } from "./scanner-service";

/** What to tell the user, and the service's own words. */
export type Failure = {
  title: string;
  hint: string;
  detail: string;
};

/**
 * `error` as the user reads it. `doing` says what failed otherwise, and `hint`
 * what to do. The error itself is logged.
 */
export const failureOf = (
  error: unknown,
  doing: string,
  hint = "Try again. If it keeps happening, restart it.",
): Failure => {
  const trouble = troubleOf(error);
  // biome-ignore lint/suspicious/noConsole: the app carries on; say why it failed
  console.error(doing, error);
  return {
    detail: error instanceof Error ? error.message : String(error),
    hint,
    title: doing,
    ...(trouble === undefined || trouble === "other"
      ? undefined
      : WORDS[trouble]),
  };
};

/** Without a title, the user reads what failed. */
const WORDS: Record<
  Exclude<Trouble, "other">,
  Pick<Failure, "hint"> & Partial<Pick<Failure, "title">>
> = {
  access_denied: {
    hint: "Add your user to the group that may use scanners, often “scanner”, then sign in again.",
    title: "You can't use this scanner",
  },
  busy: {
    hint: "Another app may be using it. Close that app, then try again.",
    title: "The scanner is busy",
  },
  card_amiss: {
    hint: "Drag the corners until each box sits inside one color, and check that the data file is this card's.",
    title: "The card's colors aren't in the boxes",
  },
  card_too_bright: {
    hint: "Turn off automatic exposure in the driver's options, then scan the card again.",
    title: "The scan is too bright to measure",
  },
  cover_open: {
    hint: "Close it, then try again.",
    title: "The scanner's cover is open",
  },
  disk_full: {
    hint: "Free some space, then try again. Files can also be saved to another disk.",
    title: "There isn't enough room on the disk",
  },
  folder_closed: {
    hint: "Choose another folder.",
    title: "You can't save in this folder",
  },
  jammed: {
    hint: "Take the paper out of the feeder, put it back, then try again.",
    title: "Paper is jammed",
  },
  no_sane: {
    hint: "Install SANE, the scanner drivers, from your system's packages.",
    title: "Scanning isn't set up on this computer",
  },
  not_a_card_file: {
    hint: "Choose the text file that came with your IT8 card, or from its maker's site.",
    title: "That file doesn't list a card's colors",
  },
  not_a_picture: {
    hint: "It has to be a PDF, or a PNG, JPEG, WebP or TIFF picture, that isn't damaged or locked.",
  },
  unreachable: {
    hint: "Check that it is on and connected, then try again.",
    title: "The scanner doesn't answer",
  },
  unsupported: {
    hint: "Change the settings, then try again.",
    title: "The scanner can't scan with these settings",
  },
};
