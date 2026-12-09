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
import {
  COMPUTED,
  collapsed,
  namesEnviron,
  patternUses,
  quoted,
  unescaped,
} from "./use";

/** Functions that read one environment variable, named by their argument. */
const ENV_READS = new Set([
  "libc::getenv",
  "libc::secure_getenv",
  "std::env::var",
  "std::env::var_os",
]);
/** Functions that read the whole environment. */
const ENV_ALL = new Set([
  "libc::environ",
  "std::env::vars",
  "std::env::vars_os",
]);
/**
 * Macros that read one variable of the build's environment into the code,
 * matched against the macro's path after the file's `use` aliases.
 */
const ENV_MACROS = /(?:^|::)(?:option_)?env$/u;
/**
 * Macros that read a file into the build, code or bytes: by a path the tree
 * doesn't pin, as `concat!`, any file, `/proc/self/environ` included.
 */
const INCLUDES = /(?:^|::)include(?:_bytes|_str)?$/u;
/**
 * Macros of machine code, which can make any system call. These and the two
 * above are matched by their last segment, whatever reaches them:
 * `crate::env!` and `super::asm!` are std's through another module's `use`.
 */
const ASSEMBLY = /(?:^|::)(?:asm|global_asm|naked_asm)$/u;
/** The first segments of a path that start in this crate, not another's. */
const CRATE_RELATIVE = /^(?:(?:crate|super|self|\$crate)(?:::|$))+/u;
/**
 * Where a path this crate reaches through another module of its own may
 * really lead: `crate::m::env::var` is `std::env::var` after `m`'s
 * `use std::env`, and `super::getenv` is libc's.
 */
const GATED_ROOTS = [
  "core",
  "core::arch",
  "libc",
  "libloading",
  "nix::unistd",
  "std",
  "std::arch",
  "std::env",
  "std::process",
];
/**
 * Attributes that hand code to the loader or the linker by name: a function
 * in `.init_array` runs with the environment as its third argument, and an
 * unmangled or renamed symbol can stand in for libc's own.
 */
const LINKS = /\b(?:link_section|no_mangle|export_name)\b/u;
/** Functions that load a native library: code the reader can't see. */
const LOADS =
  /^(?:libloading::(?:os::unix::)?Library::(?:new|open|this)|libc::dl(?:m?open|v?sym))$/u;
/** A `Command::new`, of std's or an async runtime's. */
const COMMAND_NEW = /(?:^|::)process::Command::new$/u;
/**
 * Types whose `new` starts a program or loads a library: named in an `impl`,
 * a `type` or a macro's arguments, `Self::new` or `<$t>::new` reaches it.
 */
const GATED_TYPE =
  /(?:^|::)process::Command$|^libloading::(?:os::unix::)?Library$/u;
/** Functions that start or become a program, by a name nobody pins. */
const STARTS =
  /^(?:libc::(?:v?fork|\w*exec\w*|posix_spawn\w*|pidfd_spawnp?|system|popen|wordexp)|nix::unistd::(?:fork|\w*exec\w*))$/u;
/** Paths that reach the network. */
const NETWORK =
  /^(?:std::net::(?:TcpStream|TcpListener|UdpSocket)|(?:tokio|async_std|mio)::net|(?:reqwest|hyper|hyper_util|ureq|isahc|surf|tungstenite|tokio_tungstenite|socket2|quinn)(?:::|$)|libc::(?:socket|connect)$)/u;

/** Line patterns for what the grammar can't read. */
const FALLBACK: readonly LinePattern[] = [
  {
    pattern: /\benv\s*::\s*var(?:_os)?\s*\(\s*(?:"([^"\\]*)"\s*\))?/gu,
    use: (match, at) => ({ at, entry: match[1] ?? COMPUTED, key: "env" }),
  },
  {
    pattern: /\benv\s*::\s*vars(?:_os)?\b/gu,
    use: (_match, at) => ({ at, entry: COMPUTED, key: "env" }),
  },
  {
    pattern: /\b(?:secure_)?getenv\s*\(/gu,
    use: (_match, at) => ({ at, entry: COMPUTED, key: "env" }),
  },
  {
    // libc's `environ` by any path, as C++'s fallback reads it.
    pattern: /\b_{0,2}environ\b/gu,
    use: (_match, at) => ({ at, entry: COMPUTED, key: "env" }),
  },
  {
    // The whole block where it closes in what the grammar couldn't read,
    // comments left out, or only its opening where it doesn't.
    pattern: /\bextern\s*(?:"[^"\n]*"\s*)?\{(?:[^{}]*\})?/gu,
    use: (match, at) => ({
      at,
      entry: collapsed(match[0].replace(/\/\/[^\n]*/gu, "")),
      key: "native",
    }),
  },
  {
    pattern: /\b(?:option_)?env\s*!\s*[([{]\s*(?:"([^"\\]*)")?/gu,
    use: (match, at) => ({ at, entry: match[1] ?? COMPUTED, key: "env" }),
  },
  {
    pattern: /"(?:[^"\n]*\/)?environ(?!\w)[^"\n]*"/gu,
    use: (_match, at) => ({ at, entry: COMPUTED, key: "env" }),
  },
  {
    // A macro named by a `macro_rules!` metavariable or repetition, `$x!(…)`
    // or `$($p)::*!(…)`: any macro, `env!` or `asm!` as well.
    pattern: /(?:\$\s*\w*|[)*+?])\s*!\s*[([{]/gu,
    use: (match, at) => ({ at, entry: collapsed(match[0]), key: "native" }),
  },
  {
    // A path built from a metavariable or a repetition, `std::$m::$f` or
    // `std::$($t)*`: any path, `env::var` as well.
    pattern:
      /::\s*\$(?!crate\b)|\$(?!crate\b)\w+\s*::|\)\s*[^\w\s()]?\s*[*+?]\s*::/gu,
    use: (match, at) => ({ at, entry: collapsed(match[0]), key: "native" }),
  },
  {
    pattern: /\b(?:asm|global_asm|naked_asm)\s*!\s*[([{][^\n]*/gu,
    use: (match, at) => ({ at, entry: collapsed(match[0]), key: "native" }),
  },
  {
    pattern:
      /\binclude(?:_bytes|_str)?\s*!\s*[([{]\s*(?!"[^"\\]*"\s*[)\]}])[^\n]*/gu,
    // Source or text from a path the tree doesn't pin is `loadsCode`; bytes
    // may be machine code.
    use: (match, at) => ({
      at,
      entry: collapsed(match[0]),
      key: /^include_bytes/u.test(match[0]) ? "native" : "loadsCode",
    }),
  },
  {
    // Wherever it stands: an attribute can span lines or hold a `]` in a
    // string, and one built from a metavariable shows only its words.
    pattern: /[^\n]*\b(?:link_section|no_mangle|export_name)\b[^\n]*/gu,
    use: (match, at) => ({ at, entry: collapsed(match[0]), key: "native" }),
  },
  {
    pattern:
      /\b(?:Library::(?:new|open|this)|dlm?open|dlv?sym)\s*\([^)\n]*\)?/gu,
    use: (match, at) => ({ at, entry: collapsed(match[0]), key: "native" }),
  },
  {
    pattern: /\bCommand::new\s*\(\s*(?:"([^"\\]*)"\s*\))?/gu,
    use: (match, at) => ({ at, entry: match[1] ?? COMPUTED, key: "programs" }),
  },
  {
    pattern:
      /\b(?:libc::(?:v?fork|\w*exec\w*|posix_spawn\w*|pidfd_spawnp?|system|popen|wordexp)|unistd::(?:fork|\w*exec\w*))\b/gu,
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

/**
 * `text` as a path, without whitespace, a leading `::`, generics or the `r#`
 * of a raw identifier (`std::env::r#var` is `std::env::var`).
 */
const pathText = (text: string): string => {
  let path = qualifiedSelf(text.trim().replace(/^::\s*/u, ""))
    .replace(/\s+/gu, "")
    .replace(/\br#(?=[A-Za-z_])/gu, "")
    .replace(/^::/u, "");
  for (let before = ""; before !== path; ) {
    before = path;
    path = path.replace(/(?:::)?<[^<>]*>/gu, "");
  }
  return path;
};

/**
 * `text` with a leading qualified self type, `<T>::new` or `<T as Tr>::new`,
 * read as `T::new`: the function is `T`'s.
 */
const qualifiedSelf = (text: string): string => {
  if (!text.startsWith("<")) {
    return text;
  }
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "<") {
      depth += 1;
    } else if (text[index] === ">" && text[index - 1] !== "-") {
      depth -= 1;
      if (depth === 0) {
        const inner = text.slice(1, index).split(/\s+as\s+/u)[0] ?? "";
        return `${qualifiedSelf(inner.trim())}${text.slice(index + 1)}`;
      }
    }
  }
  return text;
};

/** What the walk needs of the whole file, read before it. */
type Facts = {
  /** Each name a `use` or `type` brings in, and the path it stands for. */
  readonly aliases: ReadonlyMap<string, readonly string[]>;
  /** Each module a `use …::*` brings everything in from. */
  readonly globs: readonly string[];
  /** The string held by the `const` or `static` bound once under `name`. */
  readonly constant: (name: string) => string | undefined;
  /** Whether the file binds `name` itself: a local, parameter or item. */
  readonly bound: (name: string) => boolean;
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
      // `use std::env::{self as e}` names `std::env` itself.
      const path = pathText(
        `${prefix}${node.childForFieldName("path")?.text ?? ""}`,
      ).replace(/::self$/u, "");
      const raw = node.childForFieldName("alias")?.text;
      const alias = raw === undefined ? undefined : pathText(raw);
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
  // Every path a name is bound to anywhere in the file, in any module: one
  // module's `use core::fmt as env` doesn't hide another's `use std::env`.
  const aliases = new Map<string, string[]>();
  const alias = (name: string, path: string) => {
    aliases.set(name, [...(aliases.get(name) ?? []), path]);
  };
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
          alias(local, path);
        }
      }
    } else if (node.type === "type_item") {
      const name = node.childForFieldName("name")?.text;
      const type = node.childForFieldName("type")?.text;
      if (name !== undefined && type !== undefined) {
        alias(name, pathText(type));
      }
    } else if (
      node.type === "function_item" ||
      node.type === "struct_item" ||
      node.type === "enum_item" ||
      node.type === "union_item" ||
      node.type === "mod_item" ||
      node.type === "trait_item"
    ) {
      bind(node.childForFieldName("name")?.text ?? "");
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
  // `use std::env; use env::var;`, `type C = Command;`: an alias of an
  // alias, read to the end of the chain.
  // `use std::env; use env::var;`, `type C = Command;`: an alias of an
  // alias, read to the end of each chain.
  for (const [name, paths] of aliases) {
    const ends = new Set<string>();
    let frontier = paths;
    for (let step = 0; step < 16 && frontier.length > 0; step += 1) {
      const next: string[] = [];
      for (const path of frontier) {
        const [first = "", ...rest] = path.split("::");
        const further = first === name ? undefined : aliases.get(first);
        ends.add(path);
        for (const target of further ?? []) {
          const joined = [target, ...rest].join("::");
          if (!ends.has(joined)) {
            next.push(joined);
          }
        }
      }
      frontier = next;
    }
    aliases.set(name, [...ends]);
  }
  return {
    aliases,
    bound: (name) => bindings.has(name),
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
  // The grammar predates Rust 2024's `unsafe extern` blocks and reads one as
  // an error, its declarations as loose items. Without the `unsafe`, blanked
  // to keep every offset, it reads the block as the block it is.
  const root = syntaxTree(
    "rust",
    text.replace(/\bunsafe(?=\s+extern\s*(?:"|\{))/gu, "      "),
  );
  return readTree(root, 0, factsOf(root));
};

/** The paths `text` can stand for, after the file's aliases and globs. */
const resolved = (text: string, facts: Facts): string[] => {
  const [first = "", ...rest] = pathText(text).split("::");
  const aliases = facts.aliases.get(first);
  if (aliases !== undefined) {
    // Each path the name is bound to, and the path as written: a `type std`
    // or `use … as std` elsewhere leaves `std::env::var` std's here.
    return [
      ...aliases.flatMap((alias) => crateRelative([alias, ...rest].join("::"))),
      ...crateRelative([first, ...rest].join("::")),
    ];
  }
  // Through a glob of this crate's own module, only a name the file doesn't
  // bind itself: `use super::*` brings in what that module's `use` did.
  const globbed = facts.globs.map((glob) => [glob, first, ...rest].join("::"));
  return [
    ...crateRelative([first, ...rest].join("::")),
    ...(facts.bound(first)
      ? globbed
      : globbed.flatMap((path) => crateRelative(path, false))),
  ];
};

/** The paths `text` stands for after the file's aliases, as written. */
const aliased = (text: string, facts: Facts): string[] => {
  const [first = "", ...rest] = pathText(text).split("::");
  return [
    ...(facts.aliases.get(first) ?? []).map((alias) =>
      [alias, ...rest].join("::"),
    ),
    [first, ...rest].join("::"),
  ];
};

/**
 * `path`, and when it starts in this crate (`crate::`, `super::`), each
 * gated path its tail could be after another module's `use`: that module
 * isn't read with this file, so the reader assumes the worst of it.
 */
const crateRelative = (path: string, deep = true): string[] => {
  const tail = path.replace(CRATE_RELATIVE, "");
  if (tail === path) {
    return [path];
  }
  const segments = tail.split("::");
  // Written out, any module along the way may be another's `use`; through a
  // glob, only the module globbed.
  return [
    path,
    ...(deep ? segments : segments.slice(0, 1)).flatMap((_segment, index) =>
      GATED_ROOTS.map((root) => [root, ...segments.slice(index)].join("::")),
    ),
  ];
};

/** Whether `path`, resolved, is a function or macro the gate reads. */
const isGated = (path: string): boolean =>
  ENV_READS.has(path) ||
  ENV_ALL.has(path) ||
  STARTS.test(path) ||
  LOADS.test(path) ||
  COMMAND_NEW.test(path) ||
  ENV_MACROS.test(path) ||
  INCLUDES.test(path) ||
  ASSEMBLY.test(path) ||
  /(?:^|::)process::Command$/u.test(path);

/** Each use under `root`, a tree whose text starts at `offset` in the file. */
const readTree = (
  root: Node,
  offset: number,
  facts: Facts,
  inMacro = false,
): Use[] => {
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

  /** The use naming a gated type, `type`, at `node` makes. */
  const typeUse = (
    node: Node,
    type: Node | null,
    paths = type === null ? [] : resolved(type.text, facts),
  ) => {
    if (paths.some((path) => /(?:^|::)process::Command$/u.test(path))) {
      // By the type as written, not `{}`: what it starts is read nowhere,
      // and an entry of its own can't be spent on a `Command::new`.
      uses.push({
        at: at(node),
        entry: collapsed(type?.text ?? ""),
        key: "programs",
      });
    } else if (paths.some((path) => GATED_TYPE.test(path))) {
      uses.push({
        at: at(node),
        entry: collapsed(type?.text ?? ""),
        key: "native",
      });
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
      uses.push(...unparsedUses(node.text, at(node)));
      return true;
    }
    if (node.type === "token_tree" && node.parent?.type !== "token_tree") {
      uses.push(...macroUses(node, offset, facts));
      // `paste! { [<e nv>]!(…) }`: a name built from pieces, any name.
      for (const pasted of descendants(node, () => false).filter(
        (tree) => tree.type === "token_tree" && /^\[\s*</u.test(tree.text),
      )) {
        uses.push({
          at: at(pasted),
          entry: collapsed(pasted.text),
          key: "native",
        });
      }
      return true;
    }
    if (node.type === "use_declaration") {
      networkImported(node, uses, at);
      renamedGated(node, uses, at);
      reexportedGated(node, uses, at);
      return true;
    }
    return false;
  })) {
    if (node.type === "type_item" || node.type === "impl_item") {
      // `type C = Command;` (another module's `m::C::new`), `impl T for
      // Command { … Self::new(p) … }`.
      typeUse(node, node.childForFieldName("type"));
    }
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
      } else if (paths.some((path) => LOADS.test(path))) {
        uses.push({ at: at(node), entry: collapsed(node.text), key: "native" });
        counted.add(function_?.startIndex ?? -1);
      }
    } else if (
      node.type === "macro_invocation" &&
      resolved(node.childForFieldName("macro")?.text ?? "", facts).some(
        (path) => ASSEMBLY.test(path),
      )
    ) {
      uses.push({ at: at(node), entry: collapsed(node.text), key: "native" });
    } else if (
      node.type === "macro_invocation" &&
      resolved(node.childForFieldName("macro")?.text ?? "", facts).some(
        (path) => INCLUDES.test(path),
      ) &&
      literal(
        node.namedChildren.find(({ type }) => type === "token_tree")
          ?.namedChildren[0] ?? null,
      ) === undefined
    ) {
      // `include!(concat!(…))`: a file the tree can't name, read in, as
      // source or text; bytes may be machine code.
      uses.push({
        at: at(node),
        entry: collapsed(node.text),
        key: resolved(node.childForFieldName("macro")?.text ?? "", facts).some(
          (path) => /(?:^|::)include_bytes$/u.test(path),
        )
          ? "native"
          : "loadsCode",
      });
    } else if (
      (node.type === "attribute_item" ||
        node.type === "inner_attribute_item") &&
      /\$(?!crate\b)/u.test(node.text.replace(/"(?:[^"\\]|\\.)*"/gu, '""'))
    ) {
      // `#[$m]` in a `macro_rules!` body: any attribute, `link_section` too.
      uses.push({ at: at(node), entry: collapsed(node.text), key: "native" });
    } else if (
      node.type === "macro_invocation" &&
      /\$(?!crate\b)/u.test(node.childForFieldName("macro")?.text ?? "")
    ) {
      // `$x!(…)`: any macro, `env!` or `asm!` as well.
      uses.push({ at: at(node), entry: collapsed(node.text), key: "native" });
    } else if (
      (node.type === "attribute_item" ||
        node.type === "inner_attribute_item") &&
      LINKS.test(node.text)
    ) {
      const item = node.nextNamedSibling;
      const name = item?.childForFieldName("name")?.text;
      uses.push({
        at: at(node),
        entry: collapsed(`${node.text}${name === undefined ? "" : ` ${name}`}`),
        key: "native",
      });
    } else if (
      node.type === "macro_invocation" &&
      resolved(node.childForFieldName("macro")?.text ?? "", facts).some(
        (path) => ENV_MACROS.test(path),
      )
    ) {
      const [name] =
        node.namedChildren.find(({ type }) => type === "token_tree")
          ?.namedChildren ?? [];
      uses.push({
        at: at(node),
        entry: literal(name ?? null) ?? COMPUTED,
        key: "env",
      });
    } else if (
      (node.type === "string_literal" || node.type === "raw_string_literal") &&
      namesEnviron(literal(node) ?? unescaped(quoted(node.text)))
    ) {
      uses.push({ at: at(node), entry: COMPUTED, key: "env" });
    } else if (node.type === "foreign_mod_item") {
      // An `extern "C" { … }` block: what it declares is called or read with
      // nothing the reader follows, by any name, `dlopen` or `environ` as well.
      uses.push({ at: at(node), entry: externEntry(node), key: "native" });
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
        inMacro &&
        aliased(node.text, facts).some((path) => GATED_TYPE.test(path))
      ) {
        // `mk!(std::process::Command)`, for a `<$t>::new(…)` inside. As
        // written or aliased, not through another module of this crate: a
        // module re-exporting `Command` is counted at its `pub use`.
        typeUse(node, node, aliased(node.text, facts));
        continue;
      }
      if (
        !isScoped &&
        !facts.aliases.has(pathText(node.text)) &&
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
      } else if (paths.some((path) => LOADS.test(path))) {
        uses.push({ at: at(node), entry: collapsed(node.text), key: "native" });
      }
    }
  }
  return uses;
};

/**
 * An `extern` block as an entry: the attributes on it, its ABI, then each
 * attribute, macro and the name of each function and static it declares, so
 * `#[link(name = "c")]`, `#[link_name = "system"]` and `include!` all show.
 */
const externEntry = (node: Node): string => {
  const abi = node.namedChildren.find(({ type }) => type === "extern_modifier");
  const outer: string[] = [];
  for (
    let sibling = node.previousNamedSibling;
    sibling?.type === "attribute_item" ||
    sibling?.type === "line_comment" ||
    sibling?.type === "block_comment";
    sibling = sibling.previousNamedSibling
  ) {
    if (sibling.type === "attribute_item") {
      outer.unshift(collapsed(sibling.text));
    }
  }
  const items = (node.childForFieldName("body")?.namedChildren ?? []).flatMap(
    (item) => {
      const name = item.childForFieldName("name")?.text ?? "";
      if (item.type === "attribute_item" || item.type === "macro_invocation") {
        return [collapsed(item.text)];
      } else if (item.type === "function_signature_item") {
        return [`fn ${name}`];
      } else if (item.type === "static_item") {
        return [`static ${name}`];
      }
      return [];
    },
  );
  const head = [...outer, collapsed(abi?.text ?? "extern")].join(" ");
  return `${head} { ${items.join(", ")} }`;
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

/**
 * A `use` that gives a gated function or macro another name: another module
 * can reach it by that name (`super::zz!`), which the reader can't follow.
 */
const renamedGated = (
  node: Node,
  uses: Use[],
  at: (node: Node) => number,
): void => {
  for (const { local, path } of importedPaths(
    node.childForFieldName("argument"),
    "",
  )) {
    if (
      local !== undefined &&
      local !== path.split("::").at(-1) &&
      crateRelative(path).some(isGated)
    ) {
      uses.push({ at: at(node), entry: collapsed(node.text), key: "native" });
    }
  }
};

/**
 * The modules a `pub use` hands on to every other module by its own name
 * (`m::env::var`), which the reader can't follow from there.
 */
const REEXPORTED =
  /^(?:(?:std|core)$|std::(?:env|process|arch|os)(?:::|$)|core::arch(?:::|$)|(?:libc|libloading|nix)(?:::|$))/u;

/**
 * A `pub use` (any visibility) of a gated function or module: another
 * module, or crate, reaches it as `m::env::var`, a path the reader takes
 * for that module's own.
 */
const reexportedGated = (
  node: Node,
  uses: Use[],
  at: (node: Node) => number,
): void => {
  if (
    !node.namedChildren.some(({ type }) => type === "visibility_modifier") ||
    uses.some((use) => use.at === at(node))
  ) {
    // Not handed on, or counted already as a rename.
    return;
  }
  for (const { path } of importedPaths(
    node.childForFieldName("argument"),
    "",
  )) {
    if (crateRelative(path).some(isGated) || REEXPORTED.test(path)) {
      uses.push({ at: at(node), entry: collapsed(node.text), key: "native" });
      return;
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
      return readTree(root, start - before.length, facts, true).filter(
        (use) => use.at >= start && use.at < start + inner.length,
      );
    }
  }
  return unparsedUses(inner, start);
};

/**
 * Each use in `text`, Rust the grammar couldn't read, starting at `offset`:
 * by line patterns, comments blanked so a comment between `env` and `!` hides nothing, and an
 * attribute that holds a metavariable (`#[$m]`), which can be any attribute,
 * `link_section` as well.
 */
const unparsedUses = (text: string, offset: number): Use[] => {
  const { code, bare } = blanked(unraw(text));
  return [
    ...patternUses(FALLBACK, code, offset),
    ...[...bare.matchAll(/#\s*!?\s*\[[^;{}]*?\$/gu)].map(
      (match): Use => ({
        at: offset + match.index,
        entry: collapsed(
          text.slice(match.index, match.index + match[0].length),
        ),
        key: "native",
      }),
    ),
  ];
};

/** A char literal, as opposed to a lifetime: `'a'`, `'\n'`, `'\u{1F600}'`. */
const CHAR = /'(?:\\(?:x[0-9A-Fa-f]{2}|u\{[0-9A-Fa-f]+\}|.)|[^\\'\n])'/uy;
/** A raw string's opening, `r#"` or `br##"`: its hashes. */
const RAW_OPEN = /b?r(#*)"/uy;

/**
 * Rust `text` with its comments blanked (`code`), and also the inside of
 * each string and char literal (`bare`), every offset kept.
 */
const blanked = (text: string): { code: string; bare: string } => {
  let code = "";
  let bare = "";
  const keep = (piece: string) => {
    code += piece;
    bare += piece;
  };
  const blank = (piece: string) => piece.replace(/[^\n]/gu, " ");
  let index = 0;
  while (index < text.length) {
    const rest = text.slice(index);
    RAW_OPEN.lastIndex = index;
    CHAR.lastIndex = index;
    const raw = /\w/u.test(text[index - 1] ?? "") ? null : RAW_OPEN.exec(text);
    const char = CHAR.exec(text);
    if (rest.startsWith("//")) {
      const end = rest.indexOf("\n");
      const piece = end === -1 ? rest : rest.slice(0, end);
      code += blank(piece);
      bare += blank(piece);
      index += piece.length;
    } else if (rest.startsWith("/*")) {
      // Block comments nest.
      let depth = 0;
      let end = 0;
      do {
        if (rest.startsWith("/*", end)) {
          depth += 1;
          end += 2;
        } else if (rest.startsWith("*/", end)) {
          depth -= 1;
          end += 2;
        } else {
          end += 1;
        }
      } while (depth > 0 && end < rest.length);
      code += blank(rest.slice(0, end));
      bare += blank(rest.slice(0, end));
      index += end;
    } else if (raw !== null) {
      const close = `"${raw[1]}`;
      const end = text.indexOf(close, index + raw[0].length);
      const stop = end === -1 ? text.length : end + close.length;
      code += text.slice(index, stop);
      bare += raw[0] + blank(text.slice(index + raw[0].length, stop));
      index = stop;
    } else if (text[index] === '"') {
      let end = index + 1;
      while (end < text.length && text[end] !== '"') {
        end += text[end] === "\\" ? 2 : 1;
      }
      const stop = Math.min(end + 1, text.length);
      code += text.slice(index, stop);
      bare += `"${blank(text.slice(index + 1, stop))}`;
      index = stop;
    } else if (char === null) {
      keep(text[index] ?? "");
      index += 1;
    } else {
      code += char[0];
      bare += blank(char[0]);
      index += char[0].length;
    }
  }
  return { bare, code };
};

/**
 * `text` with each raw identifier's `r#` moved after it, as blanks, so line
 * patterns read `env::r#var` as `env::var` and every offset after it stays.
 */
const unraw = (text: string): string =>
  text.replace(/\br#([A-Za-z_]\w*)/gu, "$1  ");
