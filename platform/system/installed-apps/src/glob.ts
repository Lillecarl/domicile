// Shell-style globs, as the XDG specs use them.

/**
 * `pattern` as an anchored regular expression: `*` matches any run, `?` one
 * character, `[…]` one of a set and `[!…]` one outside it. Throws on a pattern that is not a glob.
 */
export const globOf = (pattern: string): RegExp => {
  const parts = pattern.match(/\[[^\]]*\]|\*|\?|\[|[^*?[]+/g) ?? [];
  return new RegExp(
    `^${parts
      .map((part) => {
        switch (part) {
          case "*": {
            return ".*";
          }
          case "?": {
            return ".";
          }
          case "[": {
            throw new Error(
              `\`${pattern}\` is not a glob: \`[\` is not closed`,
            );
          }
          default: {
            return part.startsWith("[") ? setOf(part) : RegExp.escape(part);
          }
        }
      })
      .join("")}$`,
    "s",
  );
};

/** A glob's `[…]` as a regular expression's, which negates with `^`. */
const setOf = (part: string): string => {
  if (part.startsWith("[!")) {
    return `[^${part.slice(2)}`;
  } else if (part.startsWith("[^")) {
    return `[\\^${part.slice(2)}`;
  } else {
    return part;
  }
};
