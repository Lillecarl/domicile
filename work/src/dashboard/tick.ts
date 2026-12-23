// Ticking one verify check in an issue body. Pure, so the server route and its
// tests share it.

const CHECK = /^(\s*[-*] \[)([ xX])(\] )(.*?)(\r?)$/;

/**
 * `body` with the check whose text is `text` set to `done`, or `undefined`
 * when no line, or more than one, carries that text. Every other line is kept
 * byte for byte.
 */
export const setCheck = (
  body: string,
  text: string,
  done: boolean,
): string | undefined => {
  const lines = body.split("\n");
  const hits = lines.flatMap((line, i) => {
    const m = CHECK.exec(line);
    return m && (m[4] ?? "").trim() === text ? [i] : [];
  });
  const [at] = hits;
  if (hits.length !== 1 || at === undefined) {
    return undefined;
  }
  lines[at] = (lines[at] ?? "").replace(
    CHECK,
    (_, open: string, _box, close: string, rest: string, cr: string) =>
      `${open}${done ? "x" : " "}${close}${rest}${cr}`,
  );
  return lines.join("\n");
};

/**
 * What an issue's edit history says about our write, from the edit ids before
 * and after it: `clean` when exactly one new edit (ours) appeared, `pending`
 * when none has yet, and `raced` when others landed too, so ours may have
 * overwritten one. GitHub can't refuse a write made against a stale body, so
 * this is how the tick route finds out. (If someone else's edit shows before
 * ours does, that reads as clean: a race and a lag at once, accepted.)
 */
export const writeOutcome = (
  before: readonly string[],
  after: readonly string[],
): "clean" | "pending" | "raced" => {
  const seen = new Set(before);
  const added = after.filter((id) => !seen.has(id)).length;
  return added === 0 ? "pending" : added === 1 ? "clean" : "raced";
};
