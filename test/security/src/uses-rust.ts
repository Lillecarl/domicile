/**
 * What a Rust file uses (./uses), read from its syntax tree.
 *
 * A path is read as written after its `use` and `type` aliases, so
 * `use std::process::Command as Run; Run::new("git")` starts `git`. A name
 * counts as a literal only where the tree pins it: a string, or a `const` or
 * `static` the file binds once that holds one. Inside a macro the arguments
 * are read as code where they parse as code; where they don't, and in any
 * part of the file the grammar can't read, line patterns read it, so a use
 * there is never passed over. Test modules and tests don't ship and aren't
 * read.
 */
import type { Node } from "web-tree-sitter";
import { descendants, syntaxTree } from "./tree-sitter";
import type { LinePattern, Use } from "./use";
import { COMPUTED, patternUses } from "./use";

/** Functions that read one environment variable, named by their argument. */
const ENV_READS = new Set(["std::env::var", "std::env::var_os"]);
/** Functions that read the whole environment. */
const ENV_ALL = new Set(["std::env::vars", "std::env::vars_os"]);
/** A `Command::new`, of std's or an async runtime's. */
const COMMAND_NEW = /(?:^|::)process::Command::new$/u;
/** Functions that start or become a program, by a name nobody pins. */
const STARTS =
  /^(?:libc::(?:fork|vfork|exec\w*|posix_spawn\w*|system|popen)|nix::unistd::(?:fork|exec\w*))$/u;
/** Paths that reach the network. */
const NETWORK =
  /^(?:std::net::(?:TcpStream|TcpListener|UdpSocket)|(?:tokio|async_std|mio)::net|(?:reqwest|hyper|hyper_util|ureq|isahc|surf|tungstenite|tokio_tungstenite|socket2|quinn)(?:::|$)|libc::(?:socket|connect)$)/u;

/** Line patterns for what the grammar can't read. */
const FALLBACK: readonly LinePattern[] = [
  {
    pattern: /\benv::var(?:_os)?\s*\(\s*(?:"([^"\\]*)"\s*\))?/gu,
    use: (match, at) => ({ at, entry: match[1] ?? COMPUTED, key: "env" }),
  },
  {
    pattern: /\benv::vars(?:_os)?\b/gu,
    use: (_match, at) => ({ at, entry: COMPUTED, key: "env" }),
  },
  {
    pattern: /\bCommand::new\s*\(\s*(?:"([^"\\]*)"\s*\))?/gu,
    use: (match, at) => ({ at, entry: match[1] ?? COMPUTED, key: "programs" }),
  },
  {
    pattern:
      /\b(?:libc::(?:fork|vfork|exec\w*|posix_spawn\w*|system|popen)|unistd::(?:fork|exec\w*))\b/gu,
    use: (_match, at) => ({ at, entry: COMPUTED, key: "programs" }),
  },
  {
    pattern:
      /\b(?:TcpStream|TcpListener|UdpSocket)\b|\b(?:reqwest|hyper|ureq|isahc|surf|tungstenite|tokio_tungstenite|socket2|quinn)::|\b(?:tokio|async_std|mio)::net\b|\blibc::(?:socket|connect)\b/gu,
    use: (_match, at) => ({ at, key: "network" }),
  },
];

/** An attribute that marks the next item as a test's. */
const TEST_ONLY = /^#\[\s*(?:cfg\s*\(\s*test\s*\)|(?:\w+::)*test\s*(?:\(|\]))/u;

/** Whether `node` is an item only tests build. */
const isTestOnly = (node: Node): boolean => {
  let previous = node.previousNamedSibling;
  while (
    previous !== null &&
    (previous.type === "attribute_item" ||
      previous.type === "line_comment" ||
      previous.type === "block_comment")
  ) {
    if (previous.type === "attribute_item" && TEST_ONLY.test(previous.text)) {
      return true;
    }
    previous = previous.previousNamedSibling;
  }
  return false;
};

/** `text` as a path, without whitespace, a leading `::` or generics. */
const pathText = (text: string): string => {
  let path = text.replace(/\s+/gu, "").replace(/^::/u, "");
  for (let before = ""; before !== path; ) {
    before = path;
    path = path.replace(/(?:::)?<[^<>]*>/gu, "");
  }
  return path;
};

/** What the walk needs of the whole file, read before it. */
type Facts = {
  /** Each name a `use` or `type` brings in, and the path it stands for. */
  readonly aliases: ReadonlyMap<string, string>;
  /** Each module a `use …::*` brings everything in from. */
  readonly globs: readonly string[];
  /** The string held by the `const` or `static` bound once under `name`. */
  readonly constant: (name: string) => string | undefined;
};

/** Each path `node`, a `use` argument under `prefix`, brings in, by local name. */
const importedPaths = (
  node: Node | null,
  prefix: string,
): { local?: string; path: string; glob?: boolean }[] => {
  if (node === null) {
    return [];
  }
  switch (node.type) {
    case "use_as_clause": {
      const path = pathText(
        `${prefix}${node.childForFieldName("path")?.text ?? ""}`,
      );
      const alias = node.childForFieldName("alias")?.text;
      return [{ path, ...(alias === undefined ? {} : { local: alias }) }];
    }
    case "scoped_use_list": {
      const path = node.childForFieldName("path")?.text;
      return importedPaths(
        node.childForFieldName("list"),
        path === undefined ? prefix : `${prefix}${path}::`,
      );
    }
    case "use_list":
      return node.namedChildren.flatMap((item) => importedPaths(item, prefix));
    case "use_wildcard":
      return [
        {
          glob: true,
          path: pathText(`${prefix}${node.text}`).replace(/::\*$/u, ""),
        },
      ];
    default: {
      const path = pathText(`${prefix}${node.text}`);
      const segments = path.split("::");
      const last = segments.at(-1) ?? "";
      return last === "self"
        ? [
            {
              local: segments.at(-2) ?? "",
              path: segments.slice(0, -1).join("::"),
            },
          ]
        : [{ local: last, path }];
    }
  }
};

/** The facts about the file `root` the walk reads. */
const factsOf = (root: Node): Facts => {
  const aliases = new Map<string, string>();
  const globs: string[] = [];
  const bindings = new Map<string, number>();
  const strings = new Map<string, string | undefined>();
  const bind = (name: string) => {
    bindings.set(name, (bindings.get(name) ?? 0) + 1);
  };
  for (const node of descendants(root, () => false)) {
    if (node.type === "use_declaration") {
      for (const { glob, local, path } of importedPaths(
        node.childForFieldName("argument"),
        "",
      )) {
        if (glob === true) {
          globs.push(path);
        } else if (local !== undefined) {
          aliases.set(local, path);
        }
      }
    } else if (node.type === "type_item") {
      const name = node.childForFieldName("name")?.text;
      const type = node.childForFieldName("type")?.text;
      if (name !== undefined && type !== undefined) {
        aliases.set(name, pathText(type));
      }
    } else if (node.type === "const_item" || node.type === "static_item") {
      const name = node.childForFieldName("name")?.text ?? "";
      bind(name);
      strings.set(name, literal(node.childForFieldName("value")));
    } else if (
      node.type === "let_declaration" ||
      node.type === "parameter" ||
      node.type === "closure_parameters" ||
      node.type === "for_expression" ||
      node.type === "match_arm" ||
      node.type === "let_condition"
    ) {
      const pattern =
        node.type === "closure_parameters"
          ? node
          : node.childForFieldName("pattern");
      for (const name of pattern === null
        ? []
        : descendants(pattern, () => false).filter(
            ({ type }) => type === "identifier",
          )) {
        bind(name.text);
      }
    }
  }
  return {
    aliases,
    constant: (name) =>
      bindings.get(name) === 1 ? strings.get(name) : undefined,
    globs,
  };
};

/** The string a literal `node` holds, if it holds one without escapes. */
const literal = (node: Node | null): string | undefined => {
  if (node?.type === "string_literal") {
    return node.namedChildren.every(({ type }) => type === "string_content")
      ? node.text.slice(1, -1)
      : undefined;
  } else if (node?.type === "raw_string_literal") {
    return /^r(#*)"([\s\S]*)"\1$/u.exec(node.text)?.[2];
  } else {
    return undefined;
  }
};

/** Each use in the Rust `text` of a file, `path` naming it in errors. */
export const rustUses = (_path: string, text: string): Use[] => {
  const root = syntaxTree("rust", text);
  return readTree(root, 0, factsOf(root));
};

/** The paths `text` can stand for, after the file's aliases and globs. */
const resolved = (text: string, facts: Facts): string[] => {
  const [first = "", ...rest] = pathText(text).split("::");
  const alias = facts.aliases.get(first);
  if (alias !== undefined) {
    return [[alias, ...rest].join("::")];
  }
  return [
    [first, ...rest].join("::"),
    ...facts.globs.map((glob) => [glob, first, ...rest].join("::")),
  ];
};

/** Each use under `root`, a tree whose text starts at `offset` in the file. */
const readTree = (root: Node, offset: number, facts: Facts): Use[] => {
  const uses: Use[] = [];
  const counted = new Set<number>();
  const at = (node: Node) => offset + node.startIndex;

  /** The string an argument pins, if it pins one. */
  const stringOf = (node: Node | null | undefined): string | undefined => {
    if (
      node?.type === "reference_expression" ||
      node?.type === "parenthesized_expression"
    ) {
      return stringOf(node.childForFieldName("value") ?? node.namedChildren[0]);
    } else if (node?.type === "identifier") {
      return facts.constant(node.text);
    } else {
      return literal(node ?? null);
    }
  };

  const skip = (node: Node): boolean =>
    node.type === "line_comment" ||
    node.type === "block_comment" ||
    isTestOnly(node);

  for (const node of descendants(root, (node) => {
    if (skip(node)) {
      return true;
    }
    if (node.type === "ERROR") {
      uses.push(...patternUses(FALLBACK, node.text, at(node)));
      return true;
    }
    if (node.type === "token_tree" && node.parent?.type !== "token_tree") {
      uses.push(...macroUses(node, offset, facts));
      return true;
    }
    if (node.type === "use_declaration") {
      networkImported(node, uses, at);
      return true;
    }
    return false;
  })) {
    if (node.type === "call_expression") {
      const function_ = node.childForFieldName("function");
      const paths = function_ === null ? [] : resolved(function_.text, facts);
      const argument = node
        .childForFieldName("arguments")
        ?.namedChildren.find(
          ({ type }) => type !== "line_comment" && type !== "block_comment",
        );
      if (paths.some((path) => ENV_READS.has(path))) {
        uses.push({
          at: at(node),
          entry: stringOf(argument) ?? COMPUTED,
          key: "env",
        });
        counted.add(function_?.startIndex ?? -1);
      } else if (paths.some((path) => COMMAND_NEW.test(path))) {
        uses.push({
          at: at(node),
          entry: stringOf(argument) ?? COMPUTED,
          key: "programs",
        });
        counted.add(function_?.startIndex ?? -1);
      }
    } else if (
      (node.type === "scoped_identifier" ||
        node.type === "scoped_type_identifier" ||
        node.type === "identifier" ||
        node.type === "type_identifier") &&
      !(
        node.parent?.type === "scoped_identifier" ||
        node.parent?.type === "scoped_type_identifier"
      ) &&
      !counted.has(node.startIndex)
    ) {
      const isScoped = node.type.startsWith("scoped");
      if (
        !isScoped &&
        !facts.aliases.has(node.text) &&
        facts.globs.length === 0
      ) {
        continue;
      }
      const paths = resolved(node.text, facts);
      if (paths.some((path) => ENV_READS.has(path) || ENV_ALL.has(path))) {
        uses.push({ at: at(node), entry: COMPUTED, key: "env" });
      } else if (
        paths.some((path) => STARTS.test(path) || COMMAND_NEW.test(path))
      ) {
        uses.push({ at: at(node), entry: COMPUTED, key: "programs" });
      } else if (paths.some((path) => NETWORK.test(path))) {
        uses.push({ at: at(node), key: "network" });
      }
    }
  }
  return uses;
};

/** The network a `use` brings in: counted where it is imported. */
const networkImported = (
  node: Node,
  uses: Use[],
  at: (node: Node) => number,
): void => {
  for (const { path } of importedPaths(
    node.childForFieldName("argument"),
    "",
  )) {
    if (NETWORK.test(path)) {
      uses.push({ at: at(node), key: "network" });
    }
  }
};

/** Shapes a macro's arguments are tried as, around their text. */
const SHAPES = [
  ["fn __gate() { __gate(", "); }"],
  ["fn __gate() { ", " }"],
  ["fn __gate() { [", "]; }"],
] as const;

/**
 * Each use in a macro's arguments, `tree`: read as code in the first shape
 * they parse in, or by line patterns when none fits.
 */
const macroUses = (tree: Node, offset: number, facts: Facts): Use[] => {
  const inner = tree.text.slice(1, -1);
  const start = offset + tree.startIndex + 1;
  for (const [before, after] of SHAPES) {
    const root = syntaxTree("rust", `${before}${inner}${after}`);
    if (!root.hasError) {
      return readTree(root, start - before.length, facts).filter(
        (use) => use.at >= start && use.at < start + inner.length,
      );
    }
  }
  return patternUses(FALLBACK, inner, start);
};
