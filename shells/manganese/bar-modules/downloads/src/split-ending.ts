/** The longest ending kept whole, dot included, so the rest keeps its room. */
const LONGEST = 12;

/**
 * `name` as its stem and its ending, dot included, such as `photo` and
 * `.png`. The ending is empty for a name without one, for a hidden name such
 * as `.bashrc`, and where what follows the last dot is too long to be one.
 */
export const splitEnding = (name: string): readonly [string, string] => {
  const dot = name.lastIndexOf(".");
  return dot > 0 && name.length - dot <= LONGEST
    ? [name.slice(0, dot), name.slice(dot)]
    : [name, ""];
};
