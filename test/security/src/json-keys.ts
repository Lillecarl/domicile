/**
 * What JSON has outside its strings: its whitespace, punctuation, numbers,
 * `true`, `false` and `null`.
 */
const JSON_OUTSIDE_STRINGS = /^[ \t\n\r{}[\],:0-9eE+\-.truefalsn]$/u;

/**
 * Whether JSON or JSONC `text` has an object with the same key twice, at any
 * depth. Parsers disagree on which one wins: bun takes the first, while
 * `JSON.parse` and `Bun.JSONC.parse` take the last, so the gate would read
 * a different file than bun installs from. Keys are compared decoded, so
 * `"a"` and `"\u0061"` are the same key. Text bun never writes throws, since
 * bun and the gate's parsers needn't agree on it: outside a string, anything
 * but JSON's own characters, such as a comment (bun ends a `//` comment at
 * more than a newline) or a single-quoted string; so does an unterminated
 * string.
 */
export const hasDuplicateKey = (text: string): boolean => {
  // One entry per open object (its keys so far) or array (`undefined`).
  const open: (Set<string> | undefined)[] = [];
  let keyNext = false;
  let at = 0;
  while (at < text.length) {
    const char = text[at];
    if (char !== '"' && !JSON_OUTSIDE_STRINGS.test(char ?? "")) {
      throw new SyntaxError(
        `${JSON.stringify(char)} at ${at}, which bun never writes outside a string`,
      );
    }
    if (char === '"') {
      const end = stringEnd(text, at, char);
      const keys = open.at(-1);
      if (keyNext && keys !== undefined) {
        const key = String(Bun.JSONC.parse(text.slice(at, end)));
        if (keys.has(key)) {
          return true;
        }
        keys.add(key);
        keyNext = false;
      }
      at = end;
      continue;
    }
    if (char === "{") {
      open.push(new Set());
      keyNext = true;
    } else if (char === "[") {
      open.push(undefined);
    } else if (char === "}" || char === "]") {
      open.pop();
    } else if (char === ",") {
      keyNext = open.at(-1) !== undefined;
    }
    at += 1;
  }
  return false;
};

/** The offset just past the string, quoted by `quote`, that starts at `start`. */
const stringEnd = (text: string, start: number, quote: string): number => {
  for (let at = start + 1; at < text.length; at += 1) {
    if (text[at] === "\\") {
      at += 1;
    } else if (text[at] === quote) {
      return at + 1;
    }
  }
  throw new SyntaxError("Unterminated string in JSON");
};
