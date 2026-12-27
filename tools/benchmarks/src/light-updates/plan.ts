/** Which terminals, counted from 1, change a character. None in the baseline. */
export type Condition = readonly number[];

/**
 * What to measure, in order: nothing changing, then each terminal alone, then
 * all of them, then the same backwards. Each condition so runs as early as
 * late, and a machine that warms up favors none.
 */
export const passes = (terminals: number, rounds: number): Condition[][] => {
  const each = Array.from({ length: terminals }, (_, index) => [index + 1]);
  const all = terminals > 1 ? [each.flat()] : [];
  const forward: Condition[] = [[], ...each, ...all];
  return Array.from({ length: rounds }, () => [
    forward,
    forward.toReversed(),
  ]).flat();
};

/** What `condition` is called in the results. */
export const nameOf = (condition: Condition): string =>
  condition.length === 0
    ? "static"
    : `terminal ${condition.map(String).join(" + ")}`;
