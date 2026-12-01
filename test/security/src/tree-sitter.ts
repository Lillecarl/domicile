/**
 * Rust and C++ syntax trees, from tree-sitter's grammars, for ./uses-rust and
 * ./uses-cpp. Loaded once, when this module is.
 */
import type { Node } from "web-tree-sitter";
import { Language, Parser } from "web-tree-sitter";

await Parser.init();

const parserFor = async (grammar: string): Promise<Parser> => {
  const parser = new Parser();
  parser.setLanguage(await Language.load(require.resolve(grammar)));
  return parser;
};

const RUST = await parserFor("tree-sitter-rust/tree-sitter-rust.wasm");
const CPP = await parserFor("tree-sitter-cpp/tree-sitter-cpp.wasm");

/** `text`'s syntax tree in `language`. */
export const syntaxTree = (language: "cpp" | "rust", text: string): Node => {
  const tree = (language === "rust" ? RUST : CPP).parse(text);
  if (tree === null) {
    throw new Error(`tree-sitter parsed no ${language} tree`);
  }
  return tree.rootNode;
};

/** Each node under `node`, `node` first, skipping those `skip` refuses. */
export const descendants = (node: Node, skip: (node: Node) => boolean) => {
  const found: Node[] = [];
  const walk = (current: Node): void => {
    if (skip(current)) {
      return;
    }
    found.push(current);
    for (const next of current.children) {
      if (next !== null) {
        walk(next);
      }
    }
  };
  walk(node);
  return found;
};
