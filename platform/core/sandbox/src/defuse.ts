// Rewrites text SES's evaluator refuses, though it is not code: `import(`,
// `import.`, `eval(`, `<!--` and `-->` in a string, a template, a regular
// expression, a comment or a method's name. SES tests a module's whole text
// for them (ses/src/transforms.js), since it can't tell them from the code
// they would be. The rewrite keeps every value and every line where it was.

import { parse } from "@babel/parser";

import type { SyntaxNode } from "./syntax.ts";
import { nodesUnder, positionOf } from "./syntax.ts";

/** How a module's text parses: ES module or CommonJS script. */
export type SourceType = "module" | "script";

/** `code` with each string, template, regular expression, comment and method name SES would refuse rewritten so it doesn't. */
export const defuse = (code: string, sourceType: SourceType): string => {
  if (RISKY.test(code)) {
    const file = parse(code, { allowReturnOutsideFunction: true, sourceType });
    const nodes = nodesUnder(file.program);
    const tagged = new Set(
      nodes.flatMap((node) =>
        node.type === "TaggedTemplateExpression"
          ? (node.quasi?.quasis ?? [])
          : [],
      ),
    );
    const edits = [
      ...(file.comments ?? []).map((comment) => blankComment(code, comment)),
      ...nodes.flatMap((node) => editOf(node, code, tagged)),
    ];
    return edits
      .toSorted((a, b) => b.start - a.start)
      .reduce(
        (text, edit) =>
          `${text.slice(0, edit.start)}${edit.text}${text.slice(edit.end)}`,
        code,
      );
  } else {
    return code;
  }
};

/** Whether SES's evaluator refuses `code`, by the tests it runs on a module's text. */
export const refusedBySes = (code: string): boolean =>
  SES_REFUSES.some((pattern) => pattern.test(code));

/** Any text SES might refuse; the rewrite only runs when some is there. */
const RISKY = /<!--|-->|\bimport\s*(?:\(|\.|\/[/*])|\beval\s*\(/;

/** SES's own tests, from ses/src/transforms.js. */
const SES_REFUSES = [
  /<!--|-->/,
  /(^|[^.]|\.\.\.)\bimport(\s*(?:\(|\.|\/[/*]))/m,
  /(^|[^.])\beval(\s*\()/m,
];

/** A replacement of the text from `start` to `end`. */
type Edit = {
  readonly end: number;
  readonly start: number;
  readonly text: string;
};

/** A comment as spaces, keeping its line breaks. */
const blankComment = (
  code: string,
  comment: Pick<SyntaxNode, "end" | "start">,
): Edit => {
  const start = positionOf(comment.start);
  const end = positionOf(comment.end);
  return {
    end,
    start,
    text: code.slice(start, end).replace(/[^\n\r\u2028\u2029]/g, " "),
  };
};

/** The edit `node` itself needs, if any. */
const editOf = (
  node: SyntaxNode,
  code: string,
  tagged: ReadonlySet<SyntaxNode>,
): Edit[] => {
  switch (node.type) {
    case "StringLiteral":
    case "RegExpLiteral":
      return escapeIn(node, code);
    case "TemplateElement":
      if (tagged.has(node) && RISKY.test(sourceOf(node, code))) {
        // A tag reads the raw text (`String.raw`, `Bun.$`), which an escape
        // would change.
        throw new Error(
          `a tagged template holds text SES refuses (${sourceOf(node, code).trim()}): build that text outside the template`,
        );
      }
      return escapeIn(node, code);
    case "ObjectMethod":
    case "ClassMethod":
      return node.computed !== true &&
        node.key?.type === "Identifier" &&
        (node.key.name === "import" || node.key.name === "eval")
        ? [
            {
              end: positionOf(node.key.end),
              start: positionOf(node.key.start),
              text: `[${JSON.stringify(node.key.name)}]`,
            },
          ]
        : [];
    default:
      return [];
  }
};

/** A literal's text with what SES refuses written as escapes of the same characters. */
const escapeIn = (node: SyntaxNode, code: string): Edit[] => {
  const text = sourceOf(node, code);
  return RISKY.test(text)
    ? [
        {
          end: positionOf(node.end),
          start: positionOf(node.start),
          text:
            node.type === "RegExpLiteral"
              ? asRegExpCall(node)
              : escapedText(text),
        },
      ]
    : [];
};

/**
 * A regular expression as its constructor called on a string with the same pattern,
 * since an escape in the pattern itself can change what it means (a `-` in a
 * class, `(?<!`).
 */
const asRegExpCall = (node: SyntaxNode) => {
  const pattern = typeof node.pattern === "string" ? node.pattern : "";
  const flags = typeof node.flags === "string" ? node.flags : "";
  // A literal's own constructor, which no binding in the module can shadow.
  return `(new (/(?:)/.constructor)(${escapedText(JSON.stringify(pattern))}, ${JSON.stringify(flags)}))`;
};

/** A string or template's text, each refused text's first character escaped, until none is left. */
const escapedText = (text: string): string => {
  const escaped = text.replace(ESCAPED, (found, offset: number) => {
    if (/(?:^|[^\\])\\(?:\\\\)*$/.test(text.slice(0, offset))) {
      // `\import(` is `import(` already escaped once: another escape would
      // change the value.
      throw new Error(
        `an escaped ${JSON.stringify(found)} in ${text}, which SES refuses: write it without the backslash`,
      );
    }
    return ESCAPES[found.slice(0, 3)] + found.slice(1);
  });
  return RISKY.test(escaped) ? escapedText(escaped) : escaped;
};

const sourceOf = (node: SyntaxNode, code: string) =>
  code.slice(positionOf(node.start), positionOf(node.end));

/** What SES refuses in a literal: the first character of each is escaped. */
const ESCAPED = /<!--|-->|\bimport(?=\s*(?:\(|\.|\/[/*]))|\beval(?=\s*\()/g;

/** The escape of each refused text's first character, by its first three. */
const ESCAPES: Record<string, string> = {
  "-->": "\\x2D",
  "<!-": "\\x3C",
  eva: "\\x65",
  imp: "\\x69",
};
