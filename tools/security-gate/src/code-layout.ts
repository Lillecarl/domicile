import { parseSync } from "oxc-parser";

import type { Lexed } from "./lexed-cpp";
import { lexedTo } from "./lexed-cpp";
import { descendants, syntaxTree } from "./tree-sitter";
import { CPP, RUST, SCRIPT } from "./use";

/** Which lines of a file are only comments, and where its calls end. */
export type CodeLayout = {
  /** Each line, from 1, that holds nothing but a comment, or nothing. */
  readonly aside: ReadonlySet<number>;
  /** The last line of the longest call that starts on each line. */
  readonly callEnds: ReadonlyMap<number, number>;
};

/**
 * The layout of the file at `path`, from its syntax tree, so text in a string
 * is never read as a comment. A file no parser here reads whole has no line
 * set aside.
 */
export const codeLayout = (path: string, text: string): CodeLayout => {
  const parsed = parse(path, text);
  if (parsed === undefined) {
    return { aside: new Set(), callEnds: new Map() };
  }
  const starts = [
    0,
    ...[...text.matchAll(/\n/gu)].map(({ index }) => index + 1),
  ];
  const lineOf = (at: number): number => {
    let low = 0;
    let high = starts.length;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if ((starts[middle] ?? 0) <= at) {
        low = middle;
      } else {
        high = middle;
      }
    }
    return low + 1;
  };
  const callEnds = new Map<number, number>();
  for (const { end, start } of parsed.calls) {
    const line = lineOf(start);
    callEnds.set(line, Math.max(callEnds.get(line) ?? 0, lineOf(end - 1)));
  }
  // What is left of the text without its comments, but for one a tool reads.
  let code = "";
  let at = 0;
  for (const { end, start } of parsed.comments) {
    const comment = text.slice(start, end);
    code += text.slice(at, start);
    code += FOR_TOOLS.test(comment) ? comment : comment.replace(/[^\n]+/gu, "");
    at = end;
  }
  code += text.slice(at);
  const lexed = CPP.test(path) ? cppComments(text) : undefined;
  return {
    aside: new Set(
      code
        .split("\n")
        .flatMap((line, index) =>
          /^[ \t]*$/u.test(line) && lexed?.has(index + 1) !== false
            ? [index + 1]
            : [],
        ),
    ),
    callEnds,
  };
};

/** A comment that can change how a tool reads or runs the code. */
const FOR_TOOLS = /[@#<]|-ignore|-disable|-expect/u;

/**
 * The lines of C++ that hold no code as the compiler lexes them. Tree-sitter
 * reads the `/*` in `#define A "/*"` as a comment's start, so a line is set
 * aside only when both agree. None is in a file with a line that a `\` (or
 * its trigraph) joins to the next, a carriage return or a NUL: each can end or
 * start a comment where neither reader sees it.
 */
const cppComments = (text: string): Set<number> => {
  const comments = new Set<number>();
  if (!/(?:\\|\?\?\/)[ \t\f\v]*$|\r|\0/mu.test(text)) {
    let state: Lexed = { in: "code" };
    for (const [index, line] of text.split("\n").entries()) {
      const isComment =
        state.in === "block" || /^[ \t]*(?:\/[/*]|$)/u.test(line);
      let code = "";
      state = lexedTo(`${line}\n`, state, (character) => {
        code += character;
      });
      if (isComment && code.trim() === "") {
        comments.add(index + 1);
      }
    }
  }
  return comments;
};

type Span = { readonly start: number; readonly end: number };
type Parsed = {
  readonly calls: readonly Span[];
  readonly comments: readonly Span[];
};

/** A file's calls and comments, in order, or `undefined` if none parses it. */
const parse = (path: string, text: string): Parsed | undefined => {
  if (SCRIPT.test(path)) {
    return parseScript(path, text);
  } else if (RUST.test(path) || CPP.test(path)) {
    const root = syntaxTree(RUST.test(path) ? "rust" : "cpp", text);
    const spans = (type: RegExp) =>
      descendants(root, () => false)
        .filter((node) => type.test(node.type))
        .map(({ endIndex, startIndex }) => ({
          end: endIndex,
          start: startIndex,
        }));
    return root.hasError
      ? undefined
      : {
          calls: spans(/^(?:call_expression|macro_invocation)$/u),
          comments: spans(/^(?:line_|block_)?comment$/u),
        };
  } else {
    return undefined;
  }
};

const parseScript = (path: string, text: string): Parsed | undefined => {
  const { comments, errors, program } = parseSync(path, text);
  const calls: Span[] = [];
  const left: unknown[] = [program];
  while (left.length > 0) {
    const node = left.pop();
    if (typeof node === "object" && node !== null) {
      const { end, start, type } = node as Partial<Span> & { type?: unknown };
      if (
        /^(?:Call|New|Import)Expression$/u.test(String(type)) &&
        start !== undefined &&
        end !== undefined
      ) {
        calls.push({ end, start });
      }
      for (const child of Object.values(node)) {
        left.push(child);
      }
    }
  }
  return errors.length > 0 ? undefined : { calls, comments };
};
