/**
 * What the engine's C++ and GN files use (./uses). C++ is read from its syntax
 * tree; a part the grammar can't read, as macros can leave, is read by line
 * patterns, so a use there is never passed over. GN is a build file: a
 * dependency on a network target is read from its lines.
 */
import type { Node } from "web-tree-sitter";
import { includesNetwork, labelsNetwork } from "./network-code";
import { descendants, syntaxTree } from "./tree-sitter";
import type { LinePattern, Use } from "./use";
import {
  COMPUTED,
  CPP,
  collapsed,
  GN,
  namesEnviron,
  patternUses,
  quoted,
  STANDARD_HEADER,
  unescaped,
} from "./use";

/** Functions that read one environment variable, named by their argument. */
const ENV_READS = new Set(["getenv", "secure_getenv", "GetVar", "HasVar"]);
/** Functions that start or become a program, by a name nobody pins. */
const STARTS =
  /^(?:LaunchProcess|GetAppOutput\w*|execl|execlp|execle|execv|execvp|execve|execveat|execvpe|fexecve|posix_spawn|posix_spawnp|pidfd_spawnp?|wordexp|system|popen|fork|vfork)$/u;

/**
 * Whether `name` reads one environment variable: `getenv` under any prefix
 * or case (`__libc_secure_getenv`, `uv_os_getenv`, `PR_GetEnv`), or
 * Chromium's `GetVar`/`HasVar`.
 */
const readsEnv = (name: string): boolean =>
  ENV_READS.has(name) || /getenv/iu.test(name);

/**
 * Starters by a library's name: GLib's spawn, subprocess and app launchers,
 * NSPR's `PR_CreateProcess`, and Chromium's `LaunchXdgUtility`, whose argv[0]
 * is any program.
 */
const LIBRARY_STARTS =
  /spawn|^g_subprocess_|^g_app_info_launch|_from_commandline$|^PR_CreateProcess|^LaunchXdgUtility$/iu;

/**
 * Whether `name` starts or becomes a program: one of `STARTS` under libc's
 * own prefix (`__libc_system`), or any `LIBRARY_STARTS` name, which takes in
 * `spawn` anywhere in a name (`uv_spawn`, `g_spawn_sync`).
 */
const startsProgram = (name: string): boolean =>
  STARTS.test(name.replace(/^_*(?:libc_)?/u, "")) || LIBRARY_STARTS.test(name);

/**
 * Chromium's ways to start a program as a child process: a switch that
 * prefixes or replaces every child's command line (a renderer's, a
 * utility's, the GPU's), and the hosts that launch a command line of their
 * own. A launcher by its switch's text is in `LAUNCH_SWITCHES`.
 */
const CHROMIUM_LAUNCHERS =
  /^(?:k\w*CmdPrefix|kGpuLauncher|kBrowserSubprocessPath|BrowserChildProcessHost|ChildProcessLauncher|ChildProcessLauncherHelper)$/u;
const LAUNCH_SWITCHES = /cmd-prefix|gpu-launcher|browser-subprocess-path/u;

/** Functions that load a native library: code the reader can't see. */
const LOADS = new Set([
  "GetFunctionPointerFromNativeLibrary",
  "LoadLibraryAndPrintError",
  "LoadNativeLibrary",
  "LoadNativeLibraryWithOptions",
  "LoadSystemLibrary",
  "dlmopen",
  "dlopen",
  "dlsym",
  "dlvsym",
]);
/**
 * Whether `name` loads a native library: one of `LOADS`, any `dlopen`
 * (`uv_dlopen`), GLib's `g_module_open` or NSPR's `PR_LoadLibrary`.
 */
const loadsLibrary = (name: string): boolean =>
  LOADS.has(name) || /dlopen|^g_module_open|^PR_LoadLibrary/u.test(name);

/** Chromium's native library types, which load code by any name. */
const NATIVE_LIBRARY = /NativeLibrary/u;
/**
 * The only attributes the reader passes: ones that change no symbol and run
 * nothing. Any other (`constructor`, `section`, `weakref("system")`,
 * `alias`, `ifunc`, `cleanup`) can run code before `main`, with the
 * environment as its third argument, or stand one function in for another.
 */
const SAFE_ATTRIBUTES = new Set([
  "always_inline",
  "clang::lifetimebound",
  "cold",
  "deprecated",
  "fallthrough",
  "hot",
  "likely",
  "maybe_unused",
  "no_unique_address",
  "nodiscard",
  "noinline",
  "noreturn",
  "unlikely",
  "unused",
  "visibility",
  "warn_unused_result",
]);
/** Where an attribute list starts: GNU's, Microsoft's or the standard's. */
const ATTRIBUTE_START = /\b__attribute__\b|\b__declspec\b|\[\[/gu;
/** C's array of the whole environment, by each name libc gives it. */
const ENVIRON = /^(?:\w+_)?_{0,2}environ$/u;

/** Line patterns for what the grammar can't read. */
const FALLBACK: readonly LinePattern[] = [
  {
    pattern:
      /\w*[Gg][Ee][Tt][Ee][Nn][Vv]\w*(?:\s*\(\s*(?:"([^"\\]*)"\s*\))?)?|\b(?:GetVar|HasVar)\b(?:\s*\(\s*(?:"([^"\\]*)")?)?/gu,
    use: (match, at) => ({
      at,
      entry: match[1] ?? match[2] ?? COMPUTED,
      key: "env",
    }),
  },
  {
    // By its whole line, so a name only listed (`X(system, System)`) is
    // passed as that line, never as any start of a program.
    pattern:
      /[^\n]*\b(?:_*(?:libc_)?(?:LaunchProcess|GetAppOutput\w*|f?exec[lv]p?e?|execveat|posix_spawnp?|pidfd_spawnp?|wordexp|system|popen|v?fork)|\w*spawn\w*|g_subprocess_\w*|g_app_info_launch\w*|\w+_from_commandline|PR_CreateProcess\w*|LaunchXdgUtility)\b(?!\s*")[^\n]*/gu,
    use: (match, at) => ({
      at,
      entry: collapsed(match[0]),
      key: "programs",
    }),
  },
  {
    pattern:
      /"(?:[^"\n]*\/)?environ(?!\w)[^"\n]*"|\b(?:\w+_)?_{0,2}environ\b(?!")/gu,
    use: (_match, at) => ({ at, entry: COMPUTED, key: "env" }),
  },
  {
    pattern:
      /\w*NativeLibrary\w*|\b(?:LoadSystemLibrary|LoadLibraryAndPrintError|dlm?open|dlv?sym)\b(?:\s*\([^)\n]*\)?)?/gu,
    use: (match, at) => ({ at, entry: collapsed(match[0]), key: "native" }),
  },
  {
    pattern:
      /\b(?:__asm__|__asm|asm)\b\s*(?:volatile|__volatile__|goto|inline\s*)*\([^\n]*/gu,
    use: (match, at) => ({ at, entry: collapsed(match[0]), key: "native" }),
  },
];

/**
 * Each attribute list in `text` that holds an attribute outside
 * `SAFE_ATTRIBUTES`, or that doesn't close where the reader can see it (a
 * macro holding only `__attribute__`, or `[[`), by where it starts.
 */
const unsafeAttributes = (text: string): { at: number; text: string }[] =>
  [...text.matchAll(ATTRIBUTE_START)].flatMap((match) => {
    const start = match.index;
    let open = start + match[0].length;
    if (match[0] === "__attribute__") {
      const rest = /^\s*\(\(/u.exec(text.slice(open));
      if (rest === null) {
        return [{ at: start, text: match[0] }];
      }
      open += rest[0].length;
    } else if (match[0] === "__declspec") {
      const rest = /^\s*\(/u.exec(text.slice(open));
      if (rest === null) {
        return [{ at: start, text: match[0] }];
      }
      open += rest[0].length;
    }
    // The list, to the bracket that closes it, in pieces at its commas.
    let depth = 0;
    let end = open;
    const items: string[] = [""];
    for (; end < text.length; end += 1) {
      const char = text[end] ?? "";
      if (depth === 0 && (char === ")" || char === "]")) {
        break;
      } else if (char === "(" || char === "[") {
        depth += 1;
      } else if (char === ")" || char === "]") {
        depth -= 1;
      } else if (char === "," && depth === 0) {
        items.push("");
        continue;
      }
      items[items.length - 1] += char;
    }
    const names = items.map(
      (item) =>
        /^\s*([\w:]+)/u
          .exec(item)?.[1]
          ?.replace(/^(?:gnu|__gnu__)::/u, "")
          .replace(/^__(\w+)__$/u, "$1") ?? "",
    );
    const closed = end < text.length;
    return closed &&
      names.every((name) => name === "" || SAFE_ATTRIBUTES.has(name))
      ? []
      : [
          {
            at: start,
            text: text.slice(start, Math.min(end + 2, text.length)),
          },
        ];
  });

/**
 * Each use in `text`, C++ the grammar couldn't read or a macro's body,
 * starting at `offset`: by line patterns, and each attribute list the
 * reader can't pass.
 */
const unparsedUses = (
  path: string,
  text: string,
  offset: number,
  following = "",
): Use[] => [
  ...patternUses(FALLBACK, text, offset),
  // An include, in any form a preprocessor reads one: counted unless a path
  // right after it is one `includesNetwork` clears (a macro's name, a
  // comment or a line splice before the path all count).
  // `following` is the rest of the line after `text`: an ERROR can hold just
  // `#include`, its path parsed apart (an include inside an initializer).
  ...[
    ...`${text}${following}`.matchAll(
      /#[^\S\n]*(?:include_next|include|import)\b(?:[^\S\n]*(?:"([^"\n]*)"|<([^>\n]*)>))?/gu,
    ),
  ]
    .filter((match) => match.index < text.length)
    .flatMap((match): Use[] => {
      const header = match[1] ?? match[2];
      const clear =
        header !== undefined &&
        !includesNetwork(path, header, match[1] !== undefined);
      return [
        ...(clear
          ? []
          : [{ at: offset + match.index, key: "network" as const }]),
        ...unreadInclude(
          match[0],
          header,
          match[1] !== undefined,
          offset + match.index,
        ),
      ];
    }),
  ...unsafeAttributes(text).map(
    (attribute): Use => ({
      at: offset + attribute.at,
      entry: collapsed(attribute.text),
      key: "native",
    }),
  ),
];

/**
 * An include of a file the gate doesn't read as C++, as a `native` use: the
 * preprocessor compiles whatever it names, so `#include "logo.png"` or
 * `#include "x.txt"` compiles code no reader saw. Only a name the C++ reader
 * reads (`CPP`), or `<name>` for a standard library header (a file by that
 * name is read as C++ too), passes. A path a macro gives (`#include H`) can
 * be anything, so it counts.
 */
const unreadInclude = (
  directive: string,
  header: string | undefined,
  isQuoted: boolean,
  at: number,
): Use[] =>
  header !== undefined &&
  (CPP.test(header) ||
    (!isQuoted && !header.includes("/") && STANDARD_HEADER.test(header)))
    ? []
    : [{ at, entry: collapsed(directive), key: "native" }];

/** The name a call's function has, without its object or namespace. */
const calledName = (node: Node | null): string | undefined => {
  switch (node?.type) {
    case "identifier":
    case "field_identifier":
      return node.text;
    case "qualified_identifier":
      return calledName(node.childForFieldName("name"));
    case "field_expression":
      return calledName(node.childForFieldName("field"));
    case "template_function":
      return calledName(node.childForFieldName("name"));
    default:
      return undefined;
  }
};

/** The identifier naming a call's function, without its object or namespace. */
const calledNode = (node: Node | null): Node | null => {
  switch (node?.type) {
    case "qualified_identifier":
    case "template_function":
      return calledNode(node.childForFieldName("name"));
    case "field_expression":
      return calledNode(node.childForFieldName("field"));
    default:
      return node ?? null;
  }
};

/** Whether `node`, an identifier, is the name a declaration gives. */
const isDeclared = (node: Node): boolean => {
  const parent = node.parent;
  if (
    // `void Host::Spawn(...)`: the name a qualified definition declares.
    parent?.type === "qualified_identifier" &&
    parent.childForFieldName("name")?.equals(node) === true
  ) {
    return isDeclared(parent);
  }
  return (
    (parent?.type === "function_declarator" ||
      parent?.type === "init_declarator" ||
      parent?.type === "field_declaration" ||
      parent?.type === "declaration" ||
      parent?.type === "parameter_declaration" ||
      parent?.type === "pointer_declarator" ||
      parent?.type === "reference_declarator") &&
    parent.childForFieldName("declarator")?.equals(node) === true
  );
};

/** The use a function of `ENV_READS`, `STARTS` or `LOADS` handed on makes. */
const handedOn = (node: Node): Use => {
  if (loadsLibrary(node.text)) {
    return {
      at: node.startIndex,
      entry: collapsed(node.parent?.text ?? node.text),
      key: "native",
    };
  }
  return {
    at: node.startIndex,
    entry: COMPUTED,
    key: startsProgram(node.text) ? "programs" : "env",
  };
};

/**
 * Whether `node`, a name not called here, is a function handed on: any name
 * of `ENV_READS`, `STARTS` or `LOADS`. A type is one only by a libc name, so
 * a struct such as `ChromeLineSpawn` is not a starter.
 */
const handsOn = (node: Node): boolean =>
  node.type === "identifier"
    ? readsEnv(node.text) || startsProgram(node.text) || loadsLibrary(node.text)
    : readsEnv(node.text) ||
      STARTS.test(node.text.replace(/^_*(?:libc_)?/u, "")) ||
      LOADS.has(node.text);

/**
 * The name of the function `declaration` declares with C linkage, inside an
 * `extern "C"` block or after `extern "C"`, without defining it.
 */
const cDeclared = (declaration: Node): string | undefined => {
  let declarator = declaration.childForFieldName("declarator");
  while (
    declarator !== null &&
    declarator.type !== "function_declarator" &&
    (declarator.type === "pointer_declarator" ||
      declarator.type === "reference_declarator" ||
      declarator.type === "parenthesized_declarator")
  ) {
    declarator = declarator.childForFieldName("declarator") ?? null;
  }
  if (declarator?.type !== "function_declarator") {
    return undefined;
  }
  for (let at: Node | null = declaration.parent; at !== null; at = at.parent) {
    if (at.type === "linkage_specification") {
      return at.childForFieldName("value")?.text === '"C"'
        ? // Its last name: `EXPORT Type\nname(…)` can read as one declarator.
          (/\w+$/u.exec(
            declarator.childForFieldName("declarator")?.text.trim() ?? "",
          )?.[0] ?? "")
        : undefined;
    }
  }
  return undefined;
};

/** The string a C++ string literal holds, if it holds one without escapes. */
const literal = (node: Node | null | undefined): string | undefined =>
  node?.type === "string_literal" &&
  node.namedChildren.every(({ type }) => type === "string_content")
    ? node.text.slice(1, -1)
    : undefined;

/** Each use in the C++ `text` of a file. */
/** `text` with its comments and string and character literals blanked. */
const outsideLiterals = (root: Node, text: string): string => {
  const chars = [...text];
  for (const node of descendants(root, () => false).filter(({ type }) =>
    LITERALS.has(type),
  )) {
    for (let index = node.startIndex; index < node.endIndex; index += 1) {
      if (chars[index] !== "\n") {
        chars[index] = " ";
      }
    }
  }
  return chars.join("");
};
const LITERALS = new Set([
  "char_literal",
  "comment",
  "raw_string_literal",
  "string_literal",
  "system_lib_string",
]);

export const cppUses = (path: string, source: string): Use[] => {
  // A form feed or vertical tab is whitespace to the preprocessor
  // (`#\finclude`), which the grammar doesn't take; a space reads the same
  // and keeps every offset.
  const text = source.replace(/[\f\v]/gu, " ");
  const root = syntaxTree("cpp", text);
  const bindings = new Map<string, number>();
  const strings = new Map<string, string | undefined>();
  for (const node of descendants(root, () => false)) {
    if (node.type === "init_declarator") {
      let declarator = node.childForFieldName("declarator");
      while (
        declarator !== null &&
        declarator.type !== "identifier" &&
        declarator.childForFieldName("declarator") !== null
      ) {
        declarator = declarator.childForFieldName("declarator");
      }
      if (declarator?.type === "identifier") {
        bindings.set(declarator.text, (bindings.get(declarator.text) ?? 0) + 1);
        strings.set(declarator.text, literal(node.childForFieldName("value")));
      }
    } else if (
      node.type === "parameter_declaration" ||
      node.type === "declaration"
    ) {
      const declarator = node.childForFieldName("declarator");
      if (declarator?.type === "identifier") {
        bindings.set(declarator.text, (bindings.get(declarator.text) ?? 0) + 1);
      }
    }
  }
  const stringOf = (node: Node | undefined): string | undefined =>
    node?.type === "identifier" && bindings.get(node.text) === 1
      ? strings.get(node.text)
      : literal(node);

  // A line splice between two tokens' characters (`get\⏎env`, `*\⏎/`)
  // joins them before the compiler reads them, but not before the grammar
  // does, so a name or a comment's end only the compiler sees: refused,
  // whatever it spells. A splice after a space, as macros end their lines,
  // joins nothing.
  // So does one between a directive's `#` and its name (`#  \⏎define`).
  const uses: Use[] = [
    ...text.matchAll(/(?:\w+|[^\s\\])(?:\\\r?\n)+(?:\w+|\S)/gu),
    ...text.matchAll(/^[ \t]*#(?:[ \t]*\\\r?\n)+[ \t]*\w*/gmu),
    // A backslash with spaces or tabs after it splices too, in gcc and clang
    // alike (with a warning a pragma can silence), where the grammar sees
    // none.
    ...text.matchAll(/\\[ \t]+\r?\n/gu),
    // A comment there (`#/**/define`) hides the directive from the grammar.
    ...text.matchAll(/^[ \t]*(?:#|%:)[ \t]*\/[*/][^\n]*/gmu),
  ].map(
    (match): Use => ({
      at: match.index,
      entry: collapsed(match[0]),
      key: "native",
    }),
  );
  // Digraphs and trigraphs (`%:define`, `<:<:gnu::constructor:>:>`) are
  // tokens the compiler reads and the grammar doesn't: refused outside
  // strings and comments. `<::` is `<` then `::`.
  const code = outsideLiterals(root, text);
  const lines = new Set<number>();
  for (const match of code.matchAll(
    /%:|<%|%>|<:(?!:[^:>])|:>|\?\?[=/'()!<>-]/gu,
  )) {
    const start = text.lastIndexOf("\n", match.index) + 1;
    if (lines.has(start)) {
      continue;
    }
    lines.add(start);
    const end = text.indexOf("\n", match.index);
    uses.push({
      at: match.index,
      entry: collapsed(text.slice(match.index, end === -1 ? undefined : end)),
      key: "native",
    });
  }
  // `_Pragma("redefine_extname harmless getenv")`: a pragma no directive
  // line shows, which can rename any function to any other.
  for (const match of code.matchAll(/\b_Pragma\b/gu)) {
    const end = text.indexOf("\n", match.index);
    uses.push({
      at: match.index,
      entry: collapsed(text.slice(match.index, end === -1 ? undefined : end)),
      key: "native",
    });
  }
  // Base's `Environment::Create()` and `GetXDGDirectory(env, "ANY", …)` read
  // any variable, named at run time; so does an `Environment` under another
  // name (`using E = base::Environment;`). Each by its own text, not `{}`,
  // so its entry can't be spent on another read.
  for (const match of code.matchAll(
    /\bEnvironment\s*::\s*Create\b|\bGetXDG\w*Directory\b|\b(?:using\s+\w+\s*=|typedef\b|#\s*define\s+\w+)[^;\n]*\bEnvironment\b(?!\s*::)/gu,
  )) {
    uses.push({ at: match.index, entry: collapsed(match[0]), key: "env" });
  }
  const called = new Set<number>();
  for (const node of descendants(root, (node) => {
    if (node.type === "comment") {
      return true;
    } else if (node.type === "ERROR") {
      const lineEnd = text.indexOf("\n", node.endIndex);
      uses.push(
        ...unparsedUses(
          path,
          node.text,
          node.startIndex,
          text.slice(node.endIndex, lineEnd === -1 ? text.length : lineEnd),
        ),
      );
      return true;
    } else if (node.type === "preproc_arg") {
      // A macro's body: read by line. `##` builds a name no line shows, and
      // `asm` or `main` hides where the reader looks for them (`AS volatile`,
      // `int M(…)`).
      uses.push(...unparsedUses(path, node.text, node.startIndex));
      if (
        node.text.includes("##") ||
        /\b(?:__asm__|__asm|asm|main)\b/u.test(node.text)
      ) {
        uses.push({
          at: node.startIndex,
          entry: collapsed(node.parent?.text ?? node.text),
          key: "native",
        });
      }
      return true;
    } else {
      return false;
    }
  })) {
    if (node.type === "preproc_include") {
      const header = node.childForFieldName("path");
      // A path given by a macro (`#include H`) counts, as the reader can't
      // see where it points.
      const named =
        header?.type === "string_literal" ||
        header?.type === "system_lib_string";
      if (
        header === null ||
        !named ||
        includesNetwork(
          path,
          header.text.slice(1, -1),
          header.type === "string_literal",
        )
      ) {
        uses.push({ at: node.startIndex, key: "network" });
      }
      uses.push(
        ...unreadInclude(
          node.text,
          named ? header.text.slice(1, -1) : undefined,
          header?.type === "string_literal",
          node.startIndex,
        ),
      );
    } else if (
      node.type === "preproc_call" &&
      /^#\s*(?:include|include_next|import)$/u.test(
        node.childForFieldName("directive")?.text ?? "",
      )
    ) {
      // `#include_next` and `#import`, which the grammar leaves as calls.
      const header = /^\s*(?:"([^"\n]*)"|<([^>\n]*)>)/u.exec(
        node.childForFieldName("argument")?.text ?? "",
      );
      if (
        header === null ||
        includesNetwork(
          path,
          header[1] ?? header[2] ?? "",
          header[1] !== undefined,
        )
      ) {
        uses.push({ at: node.startIndex, key: "network" });
      }
      uses.push(
        ...unreadInclude(
          node.text,
          header?.[1] ?? header?.[2],
          header?.[1] !== undefined,
          node.startIndex,
        ),
      );
    } else if (node.type === "gnu_asm_expression") {
      uses.push({
        at: node.startIndex,
        entry: collapsed(node.text),
        key: "native",
      });
    } else if (
      (node.type === "attribute_specifier" ||
        node.type === "attribute_declaration" ||
        node.type === "ms_declspec_modifier") &&
      unsafeAttributes(node.text).length > 0
    ) {
      uses.push({
        at: node.startIndex,
        entry: collapsed(node.text),
        key: "native",
      });
    } else if (
      node.type === "declaration" &&
      cDeclared(node) !== undefined &&
      !/^domicile_/u.test(cDeclared(node) ?? "")
    ) {
      // `extern "C" int __libc_system(const char*);`: a C function the
      // reader has no list for, which links to any symbol by its name. The
      // engine's own C ABI (`domicile_*`) is defined in its own code.
      uses.push({
        at: node.startIndex,
        entry: collapsed(node.text),
        key: "native",
      });
    } else if (
      node.type === "function_declarator" &&
      node.childForFieldName("declarator")?.text.replace(/[()\s]/gu, "") ===
        "main" &&
      ((node.childForFieldName("parameters")?.namedChildren.length ?? 0) >= 3 ||
        node.childForFieldName("parameters")?.text.includes("...") === true)
    ) {
      // `main(argc, argv, envp)`, or `main(argc, argv, ...)`: the whole
      // environment as its third argument.
      uses.push({ at: node.startIndex, entry: COMPUTED, key: "env" });
    } else if (
      ((node.type === "identifier" ||
        node.type === "type_identifier" ||
        node.type === "namespace_identifier") &&
        CHROMIUM_LAUNCHERS.test(node.text)) ||
      (node.type === "string_content" && LAUNCH_SWITCHES.test(node.text))
    ) {
      // `switches::kRendererCmdPrefix`, `"utility-cmd-prefix"`,
      // `BrowserChildProcessHost::Create(…)->Launch(…)`: Chromium starts the
      // program they name for each child process.
      uses.push({ at: node.startIndex, entry: COMPUTED, key: "programs" });
    } else if (
      (node.type === "identifier" ||
        node.type === "type_identifier" ||
        node.type === "field_identifier" ||
        node.type === "namespace_identifier") &&
      NATIVE_LIBRARY.test(node.text) &&
      !called.has(node.startIndex)
    ) {
      uses.push({
        at: node.startIndex,
        entry: collapsed(node.parent?.text ?? node.text),
        key: "native",
      });
    } else if (
      (node.type === "identifier" || node.type === "type_identifier") &&
      !called.has(node.startIndex) &&
      !isDeclared(node) &&
      handsOn(node)
    ) {
      // `auto load = &dlopen`: the function handed on, to be called by
      // another name.
      uses.push(handedOn(node));
    } else if (node.type === "call_expression") {
      called.add(
        calledNode(node.childForFieldName("function"))?.startIndex ?? -1,
      );
      const name = calledName(node.childForFieldName("function")) ?? "";
      const [argument] =
        node.childForFieldName("arguments")?.namedChildren ?? [];
      if (readsEnv(name)) {
        uses.push({
          at: node.startIndex,
          entry: stringOf(argument ?? undefined) ?? COMPUTED,
          key: "env",
        });
      } else if (startsProgram(name)) {
        // libc's starters run any program, as `{}`; a library's, by the call
        // itself, so a pin on one can't be spent on another.
        uses.push({
          at: node.startIndex,
          entry: STARTS.test(name.replace(/^_*(?:libc_)?/u, ""))
            ? COMPUTED
            : collapsed(node.text),
          key: "programs",
        });
      } else if (loadsLibrary(name)) {
        uses.push({
          at: node.startIndex,
          entry: collapsed(node.text),
          key: "native",
        });
      }
    } else if (
      // `extern char** environ`, or a path to /proc/<pid>/environ: every
      // variable at once.
      (node.type === "identifier" && ENVIRON.test(node.text)) ||
      ((node.type === "string_literal" || node.type === "raw_string_literal") &&
        namesEnviron(literal(node) ?? unescaped(quoted(node.text))))
    ) {
      uses.push({ at: node.startIndex, entry: COMPUTED, key: "env" });
    }
  }
  return uses;
};

/**
 * GN variables that hand the compiler or the linker flags: a define can
 * rename `getenv` (`H=getenv`), `-include` adds a header to every file, and
 * `--defsym` or `--wrap` stands one symbol in for another. A Rust crate's
 * `aliased_deps` or `externs` names one crate as another (`harmless` for
 * `libc`), and an `action`'s `script` and `args` run a program at build
 * time.
 */
const GN_FLAG_NAMES =
  "defines|cflags\\w*|asmflags|ldflags|libs|lib_dirs|ldscript|rustflags|rustenv|precompiled_header|precompiled_source|swiftflags|arflags|aliased_deps|externs|script|args|command|include_dirs|sysroot";
/** An assignment to one of `GN_FLAG_NAMES`, a scope's (`x.defines`) too. */
const GN_FLAGS = new RegExp(
  `(?<![\\w$])(?:${GN_FLAG_NAMES})\\s*[-+]?=(?!=)`,
  "gu",
);

/** The name of one of `GN_FLAGS`, whose own assignments are read already. */
const GN_FLAGS_NAME = new RegExp(`^(?:${GN_FLAG_NAMES})$`, "u");

/**
 * Whether the `crate_root = …` assignment `assignment`, in the GN file at
 * `path` with comment-blanked `code`, builds the crate's own code: a path
 * inside its directory, or Chromium's vendored copy of the crate the
 * directory and `crate_name` both name (`third_party/rust/rand/v0_8` and
 * `vendor/rand-v0_8`). Any other root builds another crate's code under
 * this name.
 */
const ownCrateRoot = (
  path: string,
  code: string,
  assignment: string,
): boolean => {
  const root = /"([^"$]*)"\s*$/u.exec(assignment)?.[1];
  if (root === undefined) {
    return false;
  } else if (!root.startsWith("/") && !root.split("/").includes("..")) {
    return true;
  }
  const vendored =
    /^\/\/third_party\/rust\/chromium_crates_io\/vendor\/([\w-]+)-v(\w+)\//u.exec(
      root,
    );
  const directory =
    /(?:^|\/)third_party\/rust\/(\w+)\/v(\w+)\/BUILD\.gn$/u.exec(path);
  const names = [
    ...code.matchAll(/(?<![\w$])crate_name\s*=\s*"([^"]*)"/gu),
  ].map((match) => match[1]);
  const crate = vendored?.[1]?.replaceAll("-", "_");
  return (
    vendored !== null &&
    directory !== null &&
    crate === directory[1] &&
    vendored[2] === directory[2] &&
    names.every((name) => name === crate)
  );
};

/** GN `text` with each comment blanked, every offset kept. */
const gnCode = (text: string): string =>
  text.replace(/"(?:[^"\\\n]|\\.)*"|#[^\n]*/gu, (piece) =>
    piece.startsWith("#") ? " ".repeat(piece.length) : piece,
  );

/**
 * Where the value assigned at `start` in GN `code` ends: the first line end
 * outside brackets, strings and parentheses that no operator continues
 * (`args = [ … ] + rebase_path(outputs, "//x")` runs on past its `]`).
 */
const gnValueEnd = (code: string, start: number): number => {
  let depth = 0;
  for (let index = start; index < code.length; index += 1) {
    const char = code[index] ?? "";
    if (char === '"') {
      const close = /"(?:[^"\\\n]|\\.)*"/uy;
      close.lastIndex = index;
      index = close.exec(code) === null ? index : close.lastIndex - 1;
    } else if ("[{(".includes(char)) {
      depth += 1;
    } else if ("]})".includes(char)) {
      depth -= 1;
      if (depth < 0) {
        return index;
      }
    } else if (char === "\n" && depth === 0) {
      const before = code.slice(start, index).trimEnd();
      const after = code.slice(index).trimStart();
      if (
        !/[-+=|&!<>,]$/u.test(before) &&
        !/^(?:[-+](?!=)|\|\||&&)/u.test(after)
      ) {
        return index;
      }
    }
  }
  return code.length;
};

/**
 * Each GN flags assignment, and each assignment and `foreach` of the file's
 * variables it names (`ldflags += [ "--wrap=$f" ]` with `foreach(f,
 * _wrapped)` and `_wrapped = [ … ]`), as eval by its whole text, so any
 * change to one is a new entry.
 */
const gnFlagSpans = (path: string, text: string): [number, number][] => {
  const code = gnCode(text);
  const spans: [number, number][] = [];
  const seen = new Set<string>();
  const follow = (start: number, end: number) => {
    if (spans.some(([from, to]) => start >= from && start < to)) {
      // Inside a span already read whole.
      return;
    }
    spans.push([start, end]);
    const span = code.slice(start, end);
    // Each variable it reads: `$f` or `${f}` in a string, or a bare name.
    const names = [
      ...[...span.matchAll(/\$\{?([A-Za-z_]\w*)/gu)].map((match) => match[1]),
      ...[
        ...span
          .replace(/"(?:[^"\\\n]|\\.)*"/gu, '""')
          .matchAll(/[A-Za-z_]\w*/gu),
      ].map((match) => match[0]),
    ];
    for (const name of names) {
      if (
        name === undefined ||
        seen.has(name) ||
        /^(?:true|false|if|else|foreach)$/u.test(name) ||
        GN_FLAGS_NAME.test(name)
      ) {
        continue;
      }
      seen.add(name);
      for (const assigned of code.matchAll(
        new RegExp(`(?<![\\w$])${name}\\s*[-+]?=(?!=)`, "gu"),
      )) {
        const from = assigned.index;
        follow(from, gnValueEnd(code, from + assigned[0].length));
      }
      for (const loop of code.matchAll(
        new RegExp(`\\bforeach\\s*\\(\\s*${name}\\s*,`, "gu"),
      )) {
        const from = loop.index;
        const close = code.indexOf(")", from);
        follow(from, close === -1 ? code.length : close + 1);
      }
    }
  };
  // The line `at` is on, and on through any value an operator carries onto
  // the next (`x = read_file(…) +` then `"//net"`).
  const followLine = (at: number) => {
    const start = code.lastIndexOf("\n", at) + 1;
    const end = code.indexOf("\n", at);
    follow(
      start,
      Math.max(end === -1 ? code.length : end, gnValueEnd(code, start)),
    );
  };
  for (const match of code.matchAll(GN_FLAGS)) {
    follow(match.index, gnValueEnd(code, match.index + match[0].length));
  }
  for (const match of code.matchAll(/(?<![\w$])crate_root\s*=/gu)) {
    const end = gnValueEnd(code, match.index + match[0].length);
    if (!ownCrateRoot(path, code, code.slice(match.index, end))) {
      follow(match.index, end);
    }
  }
  // Code or variables from a file or program the reader doesn't see:
  // `read_file(…, "scope")` forwarded into a target brings its `defines`.
  // `getenv` brings a variable of the build host's into the build, and
  // `write_file` can write it into code that's compiled.
  for (const match of code.matchAll(
    /(?<![\w$])(?:exec_script|read_file|getenv|write_file)\s*\(|(?<![\w$])forward_variables_from\s*\(\s*(?!invoker\b)/gu,
  )) {
    followLine(match.index);
  }
  // `import()` reads a file as GN whatever its name, but the gate reads only
  // GN files by their names: an import of any other name, or of a name it
  // builds, is read whole here.
  for (const match of code.matchAll(/(?<![\w$])import\s*\(/gu)) {
    const named = /^\s*"([^"$\\\n]*)"\s*\)/u.exec(
      code.slice(match.index + match[0].length),
    )?.[1];
    if (named === undefined || !GN.test(named)) {
      followLine(match.index);
    }
  }
  // A toolchain's tools run any `command` they're given at build time.
  for (const match of code.matchAll(/(?<![\w$])(?:toolchain|tool)\s*\(/gu)) {
    const start = code.lastIndexOf("\n", match.index) + 1;
    follow(start, gnValueEnd(code, start));
  }
  if (
    /(?:^|\/)build\/args\//u.test(path) ||
    !/(?:^|\/)BUILD\.gn$|\.gni$/u.test(path)
  ) {
    // An args file (`build/args/*`, or any other `.gn` but BUILD.gn): every
    // statement, as `cc_wrapper = …`, which runs any command around each
    // compile, or an `if` or `import()` that sets one.
    for (const match of code.matchAll(/^[ \t]*(?=\S)/gmu)) {
      const start = match.index + match[0].length;
      follow(start, gnValueEnd(code, start));
    }
  }
  return spans;
};

/** What `gnFlagSpans` holds, each span once, by its text. */
const gnFlagUses = (text: string, spans: [number, number][]): Use[] => {
  const code = gnCode(text);
  const starts = new Set<number>();
  return spans.flatMap(([start, end]): Use[] => {
    if (starts.has(start)) {
      return [];
    }
    starts.add(start);
    return [
      { at: start, entry: collapsed(code.slice(start, end)), key: "native" },
    ];
  });
};

/**
 * Each use in a GN file's `text`: a dependency on a network target, and
 * each line of a flags assignment (`GN_FLAGS`).
 */
export const gnUses = (path: string, text: string): Use[] => {
  const spans = gnFlagSpans(path, text);
  return [
    // A string inside a span held whole (a flag, `-Wl,--wrap=$f`) is held
    // by its text already, and is no label.
    ...gnNetworkUses(path, text).filter(
      ({ at }) => !spans.some(([from, to]) => at >= from && at < to),
    ),
    ...gnFlagUses(text, spans),
  ];
};

/**
 * The variables GN `code` sets, once and only once, to another toolchain's
 * output directory (`get_label_info(":x($host_toolchain)", "root_out_dir")`):
 * output directories as much as GN's own. The label asked about is a string
 * read like any other.
 */
const gnOutputVariables = (code: string): ReadonlySet<string> =>
  new Set(
    [
      ...code.matchAll(
        /(?<![\w$.])([A-Za-z_]\w*)\s*=\s*get_label_info\s*\(\s*"(?:[^"\\\n]|\\.)*"\s*,\s*"(?:root_out_dir|root_gen_dir|target_gen_dir|target_out_dir)"\s*\)[^\S\n]*(?=\n|$)/gu,
      ),
    ]
      .map((match) => match[1] ?? "")
      // Named nowhere else outside a string (no second assignment, loop or
      // scope reading it in), and in a file that forwards no variables in.
      .filter(
        (name) =>
          !/(?<![\w$])forward_variables_from\s*\(/u.test(code) &&
          [
            ...code
              .replace(/"(?:[^"\\\n]|\\.)*"/gu, '""')
              .matchAll(new RegExp(`(?<![\\w$])${name}(?!\\w)`, "gu")),
          ].length === 1,
      ),
  );

/**
 * GN functions that make a string or list from pieces, so a label they make
 * is spelled whole nowhere in the file.
 */
const GN_BUILDERS =
  /(?<![\w$])(?:string_replace|string_join|string_split|process_file_template)\s*\(/gu;

/** The arguments, as written, of the call whose `(` is at `open` in GN `code`. */
const gnArguments = (code: string, open: number): string[] => {
  let depth = 0;
  let from = open + 1;
  const found: string[] = [];
  for (let at = open; at < code.length; at++) {
    const char = code[at];
    if (char === '"') {
      // A string: skip it, escapes and all.
      const string = /"(?:[^"\\\n]|\\.)*"?/uy;
      string.lastIndex = at;
      at += (string.exec(code)?.[0].length ?? 1) - 1;
    } else if (char === "(" || char === "[" || char === "{") {
      depth++;
    } else if (char === ")" || char === "]" || char === "}") {
      depth--;
      if (depth === 0) {
        found.push(code.slice(from, at));
        break;
      }
    } else if (char === "," && depth === 1) {
      found.push(code.slice(from, at));
      from = at + 1;
    }
  }
  return found;
};

/**
 * What `get_label_info` or `get_path_info` returns that can't be a bare
 * name: a directory or label as absolute as its input, or an output
 * directory. Any other (`"name"`, `"file"`, `"extension"`) turns a string
 * naming no network code (`":sync"`) into a relative label that can.
 */
const GN_INFO_KEPT =
  /^\s*"(?:dir|abspath|root_out_dir|root_gen_dir|target_gen_dir|target_out_dir|out_dir|gen_dir|label_no_toolchain|label_with_toolchain|toolchain)"\s*$/u;

/**
 * A GN file's dependencies on network code: each string, outside comments,
 * that names a label or file in it (`"//net"`, or `"../net"` beside
 * `chrome/browser/x`), however it is spelled (see `labelsNetwork`). A string
 * joined to another with `+`, one a builder function makes, and a
 * `rebase_path` onto any base but the file's own directory each count, since the label they make is in no one string.
 */
const gnNetworkUses = (path: string, text: string): Use[] => {
  const code = gnCode(text);
  const outputs = gnOutputVariables(code);
  // Every name the file sets, which no builtin's reading can then trust.
  const assigned = new Set(
    [
      ...code
        .replace(/"(?:[^"\\\n]|\\.)*"/gu, '""')
        .matchAll(/(?<![\w$])([A-Za-z_]\w*)\s*(?:[-+]?=(?!=)|,)/gu),
    ].map((match) => match[1] ?? ""),
  );
  return [
    ...[
      ...code.matchAll(/(\+\s*)?"((?:[^"\\\n]|\\.)*)"(?=(\s*\+(?!=))?)/gu),
    ].flatMap((match): Use[] => {
      const label = match[2] ?? "";
      const joined = match[1] !== undefined || match[3] !== undefined;
      return joined ||
        (label !== "" && labelsNetwork(path, label, outputs, assigned))
        ? [{ at: match.index, key: "network" }]
        : [];
    }),
    ...[...code.matchAll(/(?<![\w$])get_(?:label|path)_info\s*\(/gu)]
      .filter(
        (match) =>
          !GN_INFO_KEPT.test(
            gnArguments(code, match.index + match[0].length - 1)[1] ?? "",
          ),
      )
      .map((match): Use => ({ at: match.index, key: "network" })),
    // A target's (or template invocation's) name that could hold a path:
    // `:$target_name` is trusted as a name, so the name must be one.
    ...[
      ...code.matchAll(
        /(?<![\w$])[A-Za-z_]\w*\s*\(\s*"((?:[^"\\\n]|\\.)*)"\s*\)\s*\{/gu,
      ),
    ]
      .filter(([, name = ""]) =>
        /[/\\]|\$0x|^\.{1,2}$|\$(?!target_name\b|\{target_name\})/u.test(name),
      )
      .map((match): Use => ({ at: match.index, key: "network" })),
    ...[...code.matchAll(GN_BUILDERS)].map(
      (match): Use => ({ at: match.index, key: "network" }),
    ),
    ...[...code.matchAll(/(?<![\w$])rebase_path\s*\(/gu)]
      .filter((match) => {
        // One argument rebases onto the file's own directory. Any other base
        // (the build directory included) can be deeper or shallower than the
        // file, and GN reads the relative path it makes from the file's own
        // directory, so it can reach one the input never named.
        return gnArguments(code, match.index + match[0].length - 1).length > 1;
      })
      .map((match): Use => ({ at: match.index, key: "network" })),
  ].sort((one, other) => one.at - other.at);
};
