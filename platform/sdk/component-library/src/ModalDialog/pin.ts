/** A screen the user went to on purpose, by a press or a key. */
export type Visit = {
  readonly screen: string;
  /** Whether the open dialogs come along. */
  readonly takesDialogs: boolean;
};

export type PinInputs = {
  /** The screen with keyboard focus. */
  readonly focused: string | undefined;
  /** Whether the dialog's screen has been unplugged. */
  readonly gone: boolean;
  readonly open: boolean;
  /** The screen it opens on, instead of `focused`. */
  readonly opensOn: string | undefined;
  /** The last visit. A new object is a new visit. */
  readonly visit: Visit | undefined;
  /** Whether it covers every screen, which leaves the user no other. */
  readonly wide: boolean;
};

export type Pin = {
  /** Whether the user is working on another screen. */
  readonly away: boolean;
  /** The screen the dialog is on. */
  readonly screen: string | undefined;
  /** What the pin last answered. */
  readonly seen: Pick<PinInputs, "focused" | "open" | "visit">;
};

/** The pin of a dialog that has not opened. */
export const UNPINNED: Pin = {
  away: false,
  screen: undefined,
  seen: { focused: undefined, open: false, visit: undefined },
};

/**
 * Where a dialog is after `inputs`: on the screen it opened on, until that is
 * unplugged or a visit takes it along. The same object when nothing changed.
 */
export const pinned = (pin: Pin, inputs: PinInputs): Pin => {
  const { focused, open, visit } = inputs;
  const { away, screen } = placed(pin, inputs);
  return away === pin.away &&
    screen === pin.screen &&
    focused === pin.seen.focused &&
    open === pin.seen.open &&
    visit === pin.seen.visit
    ? pin
    : { away, screen, seen: { focused, open, visit } };
};

const placed = (
  { away, screen, seen }: Pin,
  { focused, gone, open, opensOn, visit, wide }: PinInputs,
): Pick<Pin, "away" | "screen"> => {
  if (!open) {
    return { away, screen };
  } else if (!seen.open) {
    return { away: false, screen: opensOn ?? focused };
  } else if (gone) {
    return { away: false, screen: focused };
  } else if (visit !== undefined && visit !== seen.visit) {
    return visit.takesDialogs && !away
      ? { away, screen: visit.screen }
      : { away: !wide && visit.screen !== screen, screen };
  } else if (focused !== seen.focused && focused === screen) {
    return { away: false, screen };
  } else {
    return { away, screen };
  }
};
