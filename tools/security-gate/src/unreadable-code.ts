import type { AddedLine } from "./added-line";
import type { Finding } from "./finding";
import { isGenerated } from "./generated";
import { parsed } from "./use";

/** Images, videos and fonts: binary, but read only by their decoders. */
const MEDIA = new Bun.Glob(
  "**/*.{png,jpg,jpeg,webp,gif,ico,mp4,webm,woff,woff2,ttf,otf}",
);

const DOCS = new Bun.Glob("**/*.md");

const SCRIPT = new Bun.Glob("**/*.{ts,tsx,js,jsx,mjs,cjs}");

/**
 * A grit condition's tag, which grit reads in any file its preprocessor
 * takes, in a comment too. Its `expr` can be on a later line.
 */
export const GRIT_CONDITION = /<if\b/iu;

/** A rule over added lines: a file gets one finding per rule, at its first match. */
const LINE_RULES: readonly {
  readonly applies: (path: string) => boolean;
  readonly pattern: RegExp;
  readonly rule: string;
  readonly why: string;
}[] = [
  {
    // A parsed file's code run from a string is a policy `eval` entry.
    applies: (path) => !parsed(path),
    // And a shell's `eval`, as a command.
    pattern: /\beval\s*\(|\bnew\s+Function\s*\(|(?:^|[;&|(]\s*)eval\s/u,
    rule: "dynamic-code",
    why: "It runs code built at runtime, which no check can read.",
  },
  {
    applies: (path) => path.startsWith("platform/core/engine/src/"),
    pattern: GRIT_CONDITION,
    rule: "dynamic-code",
    why: "It holds a grit `<if expr=…>`, which grit runs as Python on the build host.",
  },
  {
    applies: (path) => SCRIPT.match(path),
    pattern: /String\.fromCharCode|\batob\s*\(|\\x[0-9a-fA-F]{2}/u,
    rule: "encoded-text",
    why: "It spells text in a form a reader or a check does not see as text.",
  },
  {
    applies: () => true,
    pattern: /[A-Za-z0-9+/]{200,}={0,2}|[0-9a-fA-F]{128,}/u,
    rule: "encoded-blob",
    why: "It carries a long base64 or hex string, which can hide a payload.",
  },
  {
    applies: (path) => SCRIPT.match(path),
    pattern: /^.{1001,}$/u,
    rule: "minified",
    why: "A line over 1000 characters is minified or generated, and unreadable in review.",
  },
];

// Control characters, which can make a name read as something it is not.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching them is the point.
const CONTROL = /[\u0000-\u001f\u007f]/u;
// What a name's bytes decode to when they aren't UTF-8: the gate would look
// for a file by another name, and find nothing to read.
const UNDECODED = /\ufffd/u;

/** Flags what a person or a check cannot read: binaries, runtime-built code, encoded payloads, minified lines and disguised names. */
export const unreadableCodeFindings = ({
  added,
  binaries,
}: {
  readonly added: readonly AddedLine[];
  readonly binaries: readonly string[];
}): Finding[] => {
  const binaryFindings = binaries
    .filter((path) => !MEDIA.match(path))
    .map((path) => ({
      path,
      rule: "binary-file",
      why: "A binary file cannot be read in review.",
    }));
  const nameFindings = [...new Set([...binaries, ...added.map((a) => a.path)])]
    .filter((path) => CONTROL.test(path) || UNDECODED.test(path))
    .map((path) => ({
      path,
      rule: "unusual-name",
      why: "Its name holds a control character, or bytes that aren't UTF-8.",
    }));
  // Docs are read, not run; a command in them is shown to a person. A
  // generated file is made from its source instead (generated.ts).
  const source = added.filter(
    (a) => !isGenerated(a.path) && !DOCS.match(a.path),
  );
  const lineFindings = LINE_RULES.flatMap(({ applies, pattern, rule, why }) =>
    [
      ...new Set(
        source
          .filter((a) => applies(a.path) && pattern.test(a.line))
          .map((a) => a.path),
      ),
    ].map((path) => ({ path, rule, why })),
  );
  return [...binaryFindings, ...nameFindings, ...lineFindings];
};
