/**
 * What the engine's C++ and GN files use (./uses). C++ is read from its syntax
 * tree; a part the grammar can't read, as macros can leave, is read by line
 * patterns, so a use there is never passed over. GN is a build file: a
 * dependency on a network target is read from its lines.
 */
import { posix } from "node:path";

import type { Node } from "web-tree-sitter";
import { lexedTo } from "./lexed-cpp";
import { includesNetwork, labelsNetwork } from "./network-code";
import { isUncounted } from "./package-of";
import { descendants, syntaxTree } from "./tree-sitter";
import type { LinePattern, Use } from "./use";
import {
  COMPUTED,
  CPP,
  CPP_ONLY,
  collapsed,
  GN,
  namesEnviron,
  patternUses,
  quoted,
  STANDARD_HEADER,
  syscallUse,
  unescaped,
} from "./use";

/** Functions that read one environment variable, named by their argument. */
const ENV_READS = new Set(["getenv", "secure_getenv", "GetVar", "HasVar"]);
/** Functions that start or become a program, by a name nobody pins. */
const STARTS =
  /^(?:LaunchProcess|GetAppOutput\w*|execl|execlp|execle|execv|execvp|execve|execveat|execvpe|fexecve|posix_spawn|posix_spawnp|pidfd_spawnp?|wordexp|system|popen|fork|vfork)$/u;

/**
 * libc's own ways onto the network, past Chromium's: a socket (of any family
 * but a local one, see `LOCAL_FAMILY`), name lookups, which send DNS
 * queries, and the BSD remote shells' (`rcmd`, `rresvport`, `rexec`), under libc's own prefixes too (`__socket`). A connection or a
 * datagram needs such a socket first, so `connect` and `sendto` don't count
 * by themselves.
 */
const NETWORK_CALLS =
  /^_*(?:libc_)?(?:socket|getaddrinfo(?:_a)?|getnameinfo|gethostbyname2?(?:_r)?|gethostbyaddr(?:_r)?|res_n?(?:query|querydomain|search|send|mkquery)|i?r(?:cmd|resvport|exec|userok)(?:_af)?)$/u;
/**
 * libc's sensitive calls: changing privilege, user, group or capabilities,
 * entering or making namespaces, mounting, loading or unloading a kernel
 * module, making memory executable or reaching another process's, signaling
 * another process, or controlling the machine. Held as native wherever an
 * engine patch or engine source adds one, since the browser process has no
 * SES membrane around it; the analog of Rust's held-by-default libc call,
 * done as a curated list because Chromium calls thousands of functions and a
 * blanket rule there would be unworkable. Matched under libc's own prefixes
 * (`__setuid`, `__libc_mount`), and only as a free function (see the call
 * site), so a C++ method of the same name (`message->clone()`) is untouched.
 */
const SENSITIVE_CALLS =
  /^(?:set(?:re|res|e)?[ug]id|setfs[ug]id|setgroups|initgroups|unshare|setns|chroot|pivot_root|mount|umount2?|mount_setattr|open_tree|fs(?:open|config|mount)|move_mount|clone3?|capset|cap_set_proc|prctl|(?:init|finit|delete|create)_module|memfd_create|p?key?_?mprotect|mprotect|pkey_mprotect|ptrace|process_vm_(?:readv|writev)|kill|killpg|t(?:g)?kill|pidfd_(?:send_signal|getfd)|reboot|swap(?:on|off)|set(?:host|domain)name|acct|settimeofday|clock_settime|adjtimex|clock_adjtime|bpf|perf_event_open|kexec_(?:file_)?load|keyctl|add_key|request_key|iopl|ioperm|personality|seccomp|mknodat?)$/u;
/** Whether a call's `function` node is a free function, not a method. */
const isFreeCall = (fn: Node | null): boolean =>
  fn?.type === "identifier" ||
  (fn?.type === "qualified_identifier" &&
    calledNode(fn)?.type === "identifier");

/** What a file whose brackets don't balance counts as. */
const UNBALANCED = "unbalanced brackets";
/**
 * The same, where nothing in the file is a word whose reading the unseen
 * scopes could change (`hidesInFragment`).
 */
export const UNBALANCED_PLAIN = "unbalanced brackets around plain code";
/** A socket's family that stays on this machine: a Unix socket. */
const LOCAL_FAMILY = /^(?:AF|PF)_(?:UNIX|LOCAL)$/u;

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

/**
 * Whether `name` is libc's raw system call (`syscall`, `__libc_syscall`):
 * any call the kernel has, by its number, so none of the names above.
 */
const callsKernel = (name: string): boolean =>
  name.replace(/^_*(?:libc_)?/u, "") === "syscall";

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
  "used",
  "visibility",
  "warn_unused_result",
]);
/**
 * Opts a function out of tagging its allocations. Any other `no_sanitize`
 * (`"cfi"`) drops a check on what the function may do.
 */
const UNTAGGED_ALLOCATIONS = /^\s*no_sanitize\s*\(\s*"alloc-token"\s*\)\s*$/u;
/** An attribute, with at most plain strings or a number as its argument. */
const PLAIN_ATTRIBUTE =
  /^\s*([\w:]+)\s*(?:\(\s*(?:\d+\s*|(?:"(?:[^"\\\n]|\\.)*"\s*)+)?\)\s*)?$/u;
/** A comment, a string or a character literal, where the search starts. */
const COMMENT_OR_STRING =
  /(?:\/\*[\s\S]*?\*\/|\/\/(?:\\\r?\n|[^\n])*|(?<!\w)(?:u8|[uUL])?R"([^()\\\s]{0,16})\([\s\S]*?\)\1"|(?<!(?<![\w.'])\.?\d[\w.']*)(?:u8|[uUL])?'(?:[^'\\\n]|\\.)+'|"(?:[^"\\\n]|\\.)*")/uy;
/** The names an attribute the reader passes is made of. */
const ATTRIBUTE_NAME = `(?:__)?(?:gnu|no_sanitize|${[...SAFE_ATTRIBUTES]
  .flatMap((name) => name.split("::"))
  .join("|")})(?:__)?`;
/**
 * A macro, or a macro's parameter, by the name of an attribute the reader
 * passes, or of a part of one, which would make that attribute any other.
 */
const ATTRIBUTE_MACRO = new RegExp(
  `^[^\\S\\n]*#[^\\S\\n]*define(?:\\s|\\\\\\r?\\n)+(?:\\w+\\([^)#]*\\b)?${ATTRIBUTE_NAME}\\b`,
  "gmu",
);
/** Where an attribute list starts: GNU's, Microsoft's or the standard's. */
const ATTRIBUTE_START =
  /\b__attribute(?:__)?\b|\b__declspec\b|\[(?:\s|\\\r?\n)*\[/gu;
/** What the compiler skips between an attribute's name and its brackets. */
const GAP = String.raw`(?:\s|\\\r?\n|/\*(?:(?!\*/)[\s\S])*\*/|//[^\n]*\n)*`;
const ATTRIBUTE_OPENER = new RegExp(`^${GAP}\\(${GAP}\\(`, "u");
const DECLSPEC_OPENER = new RegExp(`^${GAP}\\(`, "u");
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
    // libc's sockets and name lookups (`NETWORK_CALLS`), by name alone: a
    // macro's body can't show a socket's family.
    pattern:
      /\b_*(?:libc_)?(?:socket|getaddrinfo(?:_a)?|getnameinfo|gethostby(?:name2?|addr)(?:_r)?|res_n?(?:query|querydomain|search|send|mkquery)|i?r(?:cmd|resvport|exec|userok)(?:_af)?)\b/gu,
    use: (_match, at) => ({ at, key: "network" }),
  },
  {
    pattern:
      /\w*NativeLibrary\w*|\b(?:LoadSystemLibrary|LoadLibraryAndPrintError|dlm?open|dlv?sym|_*(?:libc_)?syscall)\b(?:\s*\([^)\n]*\)?)?/gu,
    use: (match, at) => ({ at, entry: collapsed(match[0]), key: "native" }),
  },
  {
    pattern:
      /\b(?:__asm__|__asm|asm)\b\s*(?:volatile|__volatile__|goto|inline\s*)*\([^\n]*/gu,
    use: (match, at) => ({ at, entry: collapsed(match[0]), key: "native" }),
  },
];

/**
 * Whether the attribute list's entry `item` is empty or one the reader
 * passes. Anything beside a plain name and argument may be a macro that adds
 * another attribute.
 */
const isSafeAttribute = (item: string): boolean =>
  item.trim() === "" ||
  UNTAGGED_ALLOCATIONS.test(item) ||
  SAFE_ATTRIBUTES.has(
    PLAIN_ATTRIBUTE.exec(item)?.[1]
      ?.replace(/^(?:gnu|__gnu__)::/u, "")
      .replace(/^__(\w+)__$/u, "$1") ?? "",
  );

/**
 * Each attribute list in `text`, one inside another too (in a macro's body
 * the outer may start in a string), that holds an attribute outside
 * `SAFE_ATTRIBUTES`, or that doesn't close where the reader can see it (a
 * macro holding only `__attribute__`, or `[[`), as a `native` use. `code` is
 * `text` with what can't start a list blanked, and `offset` where it starts
 * in its file.
 */
const attributeUses = (text: string, code: string, offset: number): Use[] => {
  const uses: Use[] = [];
  for (const match of code.matchAll(ATTRIBUTE_START)) {
    const start = match.index;
    const isDeclspec = match[0] === "__declspec";
    const opener = match[0].startsWith("[")
      ? ""
      : (isDeclspec ? DECLSPEC_OPENER : ATTRIBUTE_OPENER).exec(
          text.slice(start + match[0].length),
        )?.[0];
    let end =
      opener === undefined
        ? text.length
        : start + match[0].length + opener.length;
    let isSafe = false;
    if (opener !== undefined) {
      const list = attributeList(text, code, end);
      isSafe = list.isSafe;
      end = Math.min(list.end + (isDeclspec ? 1 : 2), text.length);
    }
    if (!isSafe) {
      uses.push({
        at: offset + start,
        entry: collapsed(text.slice(start, end)),
        key: "native",
      });
    }
  }
  return uses;
};

/**
 * The attribute list in `text` from `open`, right after its bracket: where
 * its closing bracket is (the text's end if the reader can't tell), and
 * whether it closes with only attributes the reader passes. A bracket or a
 * comma in a comment or a literal is neither.
 */
const attributeList = (
  text: string,
  code: string,
  open: number,
): { end: number; isSafe: boolean } => {
  let depth = 0;
  let end = open;
  const items: string[] = [""];
  while (end < text.length) {
    COMMENT_OR_STRING.lastIndex = end;
    const [skipped = ""] = COMMENT_OR_STRING.exec(text) ?? [];
    const char = text[end] ?? "";
    if (depth === 0 && (char === ")" || char === "]")) {
      // An `#if` in the list hides which bracket closes it.
      return /^[ \t]*(?:#|%:|\?\?=)/mu.test(code.slice(open, end))
        ? { end: text.length, isSafe: false }
        : { end, isSafe: items.every(isSafeAttribute) };
    } else if (char === "(" || char === "[") {
      depth += 1;
    } else if (char === ")" || char === "]") {
      depth -= 1;
    } else if (char === "," && depth === 0) {
      items.push("");
      end += 1;
      continue;
    }
    items[items.length - 1] += skipped.startsWith("/") ? " " : skipped || char;
    end += skipped.length || 1;
  }
  return { end, isSafe: false };
};

/**
 * Each use in `text`, C++ the grammar couldn't read or a macro's body,
 * starting at `offset`: by line patterns, and each include the reader can't
 * pass.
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
      /#[^\S\n]*(?:include_next|include|import|embed)\b(?:[^\S\n]*(?:"([^"\n]*)"|<([^>\n]*)>))?/gu,
    ),
  ]
    .filter((match) => match.index < text.length)
    .flatMap((match): Use[] => {
      const header = match[1] ?? match[2];
      const clear =
        embeds(match[0]) ||
        (header !== undefined &&
          !includesNetwork(path, header, match[1] !== undefined));
      return [
        ...(clear
          ? []
          : [{ at: offset + match.index, key: "network" as const }]),
        ...unreadInclude(
          path,
          match[0],
          header,
          match[1] !== undefined,
          offset + match.index,
        ),
      ];
    }),
];

/**
 * An include of a file the gate doesn't read as C++, as a `native` use: the
 * preprocessor compiles whatever it names, so `#include "logo.png"` or
 * `#include "x.txt"` compiles code no reader saw. Only a name the C++ reader
 * reads (`CPP`), or `<name>` for a standard library header (a file by that
 * name is read as C++ too), passes. A path a macro gives (`#include H`) can
 * be anything, so it counts. So does an `#embed`, whose bytes nothing reads,
 * and one from a file C may compile of a file only C++ does, which may hold
 * what C reads otherwise (`cReadsOtherwise`). So does one from code that
 * counts of code that doesn't (`isUncounted`: a test's), whose uses nothing
 * lists.
 */
const unreadInclude = (
  path: string,
  directive: string,
  header: string | undefined,
  isQuoted: boolean,
  at: number,
): Use[] =>
  header !== undefined &&
  !embeds(directive) &&
  (CPP_ONLY.test(path) || !CPP_ONLY.test(header)) &&
  (isUncounted(path) || !isUncounted(posix.normalize(header))) &&
  (CPP.test(header) ||
    (!isQuoted && !header.includes("/") && STANDARD_HEADER.test(header)))
    ? []
    : [{ at, entry: collapsed(directive), key: "native" }];

/** Whether `directive` is an `#embed`. */
const embeds = (directive: string): boolean => /^#\s*embed\b/u.test(directive);

/**
 * A digit separator, whose `'` C before C23 reads as a character literal's
 * start, a raw string's prefix, which C reads as a name before a plain
 * string, or a macro by a prefix's name, which lets C compile one.
 */
const C_READS_OTHERWISE =
  /(?<!\w)\.?\d[\w.]*'(?=\w)|(?<!\w)(?:u8|u|U|L)?R"|^[ \t]*#[ \t]*(?:define|undef)[ \t]+(?:u8|u|U|L)?R\b/gmu;

/**
 * Where the file under `root` has what C lexes otherwise than C++ does, so
 * that what C++ reads as a comment or a string can be code to C. `code` is
 * its text with comments and literals blanked.
 */
const cReadsOtherwise = (root: Node, code: string): number[] => [
  ...[...code.matchAll(C_READS_OTHERWISE)].map(({ index }) => index),
  ...descendants(root, () => false)
    .filter((node) => node.type === "raw_string_literal" && !stopsC(root, node))
    .map((node) => node.startIndex),
];

/**
 * Whether C can't compile a file holding the raw string `node`: it
 * initializes a declaration (`x = R"(…`, a syntax error to C) that C can't
 * skip, as one in no macro's arguments, no body and no `#if` but the include
 * guard. A file that defines the guard's name skips it all, up to an
 * `#endif`, so the string holds nothing C could read as a directive.
 */
const stopsC = (root: Node, node: Node): boolean => {
  const declaration = node.parent?.parent;
  return (
    !root.hasError &&
    !/^\s*(?:\/\*.*)?(?:#|%:|\?\?=)/mu.test(node.text) &&
    node.parent?.type === "init_declarator" &&
    declaration?.type === "declaration" &&
    outermost(declaration)
  );
};

/** Whether `node` is in nothing but namespaces and an include guard. */
const outermost = (node: Node): boolean =>
  node.parent === null ||
  ((/^(?:translation_unit|namespace_definition|declaration_list)$/u.test(
    node.parent.type,
  ) ||
    isIncludeGuard(node.parent)) &&
    outermost(node.parent));
/**
 * Whether `text`, whose brackets don't balance, could hold a use the reader
 * misses for it: the grammar gives up on part of such a text (an `ERROR`),
 * where only `FALLBACK` reads, and takes the rest out of the scopes it is
 * in. So any word a rule reads counts wherever it is, a macro where the
 * grammar gives up, and an include after a bracket left open.
 */
const hidesInFragment = (root: Node, text: string): boolean => {
  // Not a line that is all a `//` comment, however the lines above it read:
  // a string or comment they leave open goes on past it.
  const lines = text
    .split("\n")
    .filter(
      (line, index, all) =>
        !/^\s*\/\/(?!.*(?:\*\/|\)[^()\\\s"]{0,16}"))/u.test(line) ||
        /\\\s*$/u.test(all[index - 1] ?? ""),
    )
    .join("\n");
  // Escapes decoded too, which a string can spell a path with.
  const read = `${lines}\n${unescaped(lines)}`;
  return (
    LAUNCH_SWITCHES.test(read) ||
    (read.match(/\w+/gu) ?? []).some(
      (word) =>
        /^(?:extern|main|asm|__asm|__asm__)$/u.test(word) ||
        ENVIRON.test(word) ||
        readsEnv(word) ||
        startsProgram(word) ||
        loadsLibrary(word) ||
        callsKernel(word) ||
        NETWORK_CALLS.test(word) ||
        CHROMIUM_LAUNCHERS.test(word) ||
        NATIVE_LIBRARY.test(word),
    ) ||
    [...descendants(root, () => false)].some(
      (node) => node.type === "ERROR" && /#\s*define\b/u.test(node.text),
    ) ||
    // Wherever in its line: a comment can come before it.
    [...text.matchAll(/#[^\n#]*\b(?:include|import)/gu)].some((include) =>
      leavesOpen(text.slice(0, include.index)),
    )
  );
};

/** Whether `text`, read from plain code, opens a brace it doesn't close. */
const leavesOpen = (text: string): boolean => {
  let depth = 0;
  lexedTo(text, { in: "code" }, (char) => {
    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth = Math.max(0, depth - 1);
    }
  });
  return depth > 0;
};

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
  if (loadsLibrary(node.text) || callsKernel(node.text)) {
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

/** Where a name declared directly inside one of these is seen. */
const SCOPES = new Set([
  "translation_unit",
  "declaration_list",
  "compound_statement",
  "field_declaration_list",
  "if_statement",
  "for_statement",
  "for_range_loop",
  "while_statement",
  "switch_statement",
  "catch_clause",
  "lambda_expression",
  "template_declaration",
  "requires_expression",
]);

/**
 * The node a declared name (`isDeclared`) is seen in: a parameter in its own
 * function's body (only in its parameter list, for a prototype's); anything
 * else in its nearest scope (`if (int x = …)` in that `if` alone).
 */
const scopeOf = (declared: Node): Node | null => {
  let node = declared.parent;
  while (node !== null) {
    if (node.type === "parameter_list") {
      if (node.parent?.type === "catch_clause") {
        return node.parent;
      }
      // `int (*f(int a))(int socket, int, int)`: the parameters of the
      // function type `f` returns, seen in that list alone.
      const inner = node.parent?.childForFieldName("declarator");
      if (
        inner != null &&
        descendants(inner, () => false).some((around) =>
          /function_declarator$/u.test(around.type),
        )
      ) {
        return node;
      }
      let declarator = node.parent;
      while (
        declarator !== null &&
        /^(?:function|abstract_function|pointer|reference|parenthesized|attributed|qualified)_declarator$/u.test(
          declarator.type,
        )
      ) {
        const owner = declarator.parent;
        if (
          (owner?.type === "function_definition" ||
            owner?.type === "lambda_expression") &&
          owner.childForFieldName("declarator")?.equals(declarator) === true
        ) {
          return owner;
        }
        declarator = owner;
      }
      return node;
    }
    if (SCOPES.has(node.type)) {
      return node;
    }
    node = node.parent;
  }
  return null;
};

/**
 * Whether `node`, named by a statement the grammar reads as a declaration
 * with no initializer, may be an expression the compiler reads instead:
 * `opener * socket;`, `opener & socket;`, `opener (socket);` (an object's
 * operator or call) or `a < b > socket;` (a comparison), each handing
 * `socket` on. Its type is a name the reader can't see as a type.
 */
const mayBeExpression = (node: Node): boolean => {
  let declarator = node;
  while (
    declarator.parent !== null &&
    (/^(?:reference|pointer|parenthesized)_declarator$/u.test(
      declarator.parent.type,
    ) ||
      // `opener * socket[1];`: `(opener * socket)[1]`.
      (declarator.parent.type === "array_declarator" &&
        declarator.parent
          .childForFieldName("declarator")
          ?.equals(declarator) === true))
  ) {
    declarator = declarator.parent;
  }
  // `opener * socket = 0;`: `(opener * socket) = 0`.
  if (
    declarator.parent?.type === "init_declarator" &&
    declarator.parent.childForFieldName("declarator")?.equals(declarator) ===
      true
  ) {
    declarator = declarator.parent;
  }
  const statement = declarator.parent;
  const type = statement?.childForFieldName("type");
  return (
    // A block's or the file's statement, or a prototype's parameter
    // (`int v(opener & socket);` is a variable `v`, initialized).
    (statement?.type === "declaration" ||
      (statement !== null &&
        /^(?:optional_|variadic_)?parameter_declaration$/u.test(
          statement.type,
        ) &&
        statement.parent?.type === "parameter_list" &&
        scopeOf(node)?.equals(statement.parent) === true)) &&
    // `const T x`, `static T x`: no expression starts so (unlike GNU's
    // `__extension__`, which the grammar reads as a qualifier).
    !statement.namedChildren.some(
      (child) =>
        (child?.type === "type_qualifier" ||
          child?.type === "storage_class_specifier") &&
        DECLARATION_ONLY.has(child.text),
    ) &&
    // A type of the language's own (`int`, `auto`, `struct S`), which no
    // macro can be (a `#define` of a keyword counts). Any other name may be
    // a macro (`#define T opener *`), an object (`opener * socket;`) or a
    // comparison (`a < 1 > socket = 0;`).
    !languageType(type)
  );
};

/**
 * Whether `type` is the language's own, which no object or macro can be
 * (a `#define` of a keyword counts): `int`, `unsigned long`, `auto`,
 * `struct S`, `typename T::x`. The grammar's other "primitive" types
 * (`size_t`, `int8_t`) are plain names.
 */
const languageType = (type: Node | null | undefined): boolean =>
  type != null &&
  (((type.type === "primitive_type" || type.type === "sized_type_specifier") &&
    type.text
      .split(/\s+/u)
      .every((word) =>
        /^(?:bool|char|char8_t|char16_t|char32_t|wchar_t|int|float|double|void|signed|unsigned|long|short)$/u.test(
          word,
        ),
      )) ||
    /^(?:placeholder_type_specifier|struct_specifier|class_specifier|union_specifier|enum_specifier|dependent_type)$/u.test(
      type.type,
    ));

/**
 * Whether `node` is a name a declaration gives: `isDeclared`'s, or one
 * under declarators (a reference's, an array's), a member's or a range
 * `for`'s.
 */
const declaresName = (node: Node): boolean => {
  if (node.type !== "identifier" && node.type !== "field_identifier") {
    return false;
  }
  if (mayBeExpression(node)) {
    return false;
  }
  if (isDeclared(node)) {
    return true;
  }
  // `const T& socket`, `int (*socket)(int)`, `char socket[2]`: the name
  // inside the declarators that give its type.
  let declarator = node;
  let parent = node.parent;
  while (
    parent !== null &&
    /^(?:reference|pointer|array|parenthesized|attributed|function)_declarator$/u.test(
      parent.type,
    ) &&
    (parent.type === "reference_declarator" ||
      parent.type === "parenthesized_declarator" ||
      parent.childForFieldName("declarator")?.equals(declarator) === true)
  ) {
    declarator = parent;
    parent = parent.parent;
  }
  return (
    parent !== null &&
    /^(?:(?:optional_|variadic_)?parameter_declaration|declaration|field_declaration|init_declarator|for_range_loop)$/u.test(
      parent.type,
    ) &&
    parent.childForFieldName("declarator")?.equals(declarator) === true
  );
};

/**
 * Whether `node`, a declared name, is a variable whose symbol is its plain
 * name, which the linker binds to libc's function of that name
 * (`extern char socket[];` is its code): `extern` (in a block too), in an
 * `extern "C"` block, or a global variable neither `static` nor `const`.
 */
const hasLinkage = (node: Node): boolean => {
  let declaration = node.parent;
  while (declaration !== null && /declarator$/u.test(declaration.type)) {
    declaration = declaration.parent;
  }
  if (declaration?.type !== "declaration") {
    return false;
  }
  const specifiers = declaration.namedChildren.filter(
    (child) =>
      child?.type === "storage_class_specifier" ||
      child?.type === "type_qualifier",
  );
  if (specifiers.some((child) => child?.text === "extern")) {
    return true;
  }
  let around = declaration.parent;
  while (around?.type.startsWith("preproc_")) {
    around = around.parent;
  }
  for (let up = around; up !== null; up = up.parent) {
    if (up.type === "linkage_specification") {
      return true;
    }
  }
  return (
    around?.type === "translation_unit" &&
    !specifiers.some((child) =>
      /^(?:static|const|constexpr)$/u.test(child?.text ?? ""),
    )
  );
};

/**
 * Whether `node`, a declared name, names a function, or may (`int socket(int,
 * int, int);`, `friend int (socket)(…)`, `F socket;` for a function type
 * `F`): a redeclaration of libc's own, once
 * `sys/socket.h` gives it C linkage, so no local of another kind.
 */
const declaresFunction = (node: Node): boolean => {
  let parent = node.parent;
  while (
    parent?.type === "parenthesized_declarator" ||
    parent?.type === "attributed_declarator" ||
    parent?.type === "qualified_identifier"
  ) {
    parent = parent.parent;
  }
  if (parent?.type === "function_declarator" || hasLinkage(node)) {
    return true;
  }
  // `connector_factory socket;`, `decltype(f) socket;`: a type the reader
  // can't see may be a function's, which declares one by that name. Only a
  // built-in or deduced type, an initializer or a storage class below makes
  // it a variable.
  // `static` (or `thread_local`, `register`, `mutable`) declares no libc
  // function: a function so declared is a member, or the file's own.
  const type = parent?.childForFieldName("type");
  return (
    (parent?.type === "declaration" || parent?.type === "field_declaration") &&
    // (`typename T::f socket;` may name a function type.)
    !(languageType(type) && type?.type !== "dependent_type") &&
    !parent.namedChildren.some(
      (child) =>
        child?.type === "storage_class_specifier" &&
        /^(?:static|thread_local|register|mutable)$/u.test(child.text),
    )
  );
};

/**
 * Whether `node` is a header's include guard (`#ifndef A_H_` then
 * `#define A_H_`, around all else but comments): a branch the compiler
 * reads, as nothing before it can define the name, or else reads none of
 * the file. A command line's `-D`
 * or `-include` is the build's flags, read as native already.
 */
const isIncludeGuard = (node: Node): boolean => {
  const name = node.childForFieldName("name");
  const [, define] = node.namedChildren;
  return (
    node.type === "preproc_ifdef" &&
    node.child(0)?.text === "#ifndef" &&
    node.parent?.type === "translation_unit" &&
    node.parent.namedChildren
      .slice(
        0,
        node.parent.namedChildren.findIndex((c) => c?.equals(node)),
      )
      .every((before) => before?.type === "comment") &&
    define?.type === "preproc_def" &&
    define.childForFieldName("name")?.text === name?.text &&
    // The whole file: a guard the compiler drops (`#ifndef __linux__`)
    // drops every use too.
    node.parent.namedChildren
      .slice(node.parent.namedChildren.findIndex((c) => c?.equals(node)) + 1)
      .every((after) => after?.type === "comment")
  );
};

/**
 * Whether `node` sits in a branch of `#if`, `#ifdef` or `#else` other than
 * an include guard: one the compiler may drop, whose declarations can't be
 * trusted to shadow anything.
 */
const inBranch = (node: Node): boolean => {
  for (let around = node.parent; around !== null; around = around.parent) {
    if (
      /^preproc_(?:if|ifdef|else|elif|elifdef)$/u.test(around.type) &&
      !isIncludeGuard(around)
    ) {
      return true;
    }
  }
  return false;
};

/**
 * Where `node`, a declared name in `scope`, is first seen: a parameter after its whole declaration, default and all
 * (`f(int (*p)(…) = &socket, int socket)`: the default is libc's); a range
 * `for`'s name in its body alone (`for (auto socket : {&socket})`); any
 * other name, a class's member too, after itself (`int x = x;` is its own;
 * `static constexpr auto p = &socket;` before a member `socket` is libc's).
 */
const seenFrom = (node: Node): number => {
  for (let around = node.parent; around !== null; around = around.parent) {
    if (/parameter_declaration$/u.test(around.type)) {
      return around.endIndex;
    } else if (around.type === "for_range_loop") {
      return around.childForFieldName("body")?.startIndex ?? around.endIndex;
    } else if (!/_declarator$/u.test(around.type)) {
      break;
    }
  }
  return node.endIndex;
};

/** The names of the macros `root` defines. */
const macrosOf = (root: Node): Set<string> =>
  new Set(
    descendants(root, () => false)
      .filter(({ type }) => /^preproc_(?:def|function_def)$/u.test(type))
      .flatMap((macro) => macro.childForFieldName("name")?.text ?? []),
  );

/** The statement, member or parameter `node` is in. */
const statementOf = (node: Node): Node => {
  let statement = node;
  while (
    statement.parent !== null &&
    !/^(?:compound_statement|translation_unit|declaration_list|field_declaration_list|parameter_list)$/u.test(
      statement.parent.type,
    )
  ) {
    statement = statement.parent;
  }
  return statement;
};

/**
 * Whether the statement declaring `node`, or the one before it, doesn't
 * parse (`ONLY(0) int socket = 0;`, `M() else int socket = 0;`): a macro
 * there may take the declaration into a scope of its own. Or whether the
 * statement names one of the file's `macros` (`const struct S socket;`,
 * where `S` ends the declaration and hands `socket` on).
 */
const afterBrokenSyntax = (
  node: Node,
  macros: ReadonlySet<string>,
): boolean => {
  const statement = statementOf(node);
  // A directive between is gone by the time the compiler reads the
  // statements (`if (1)`, `#undef X`, `int socket = 0;`).
  let before = statement.previousNamedSibling;
  while (
    before !== null &&
    !before.hasError &&
    (before.type === "comment" || before.type.startsWith("preproc_"))
  ) {
    before = before.previousNamedSibling;
  }
  return (
    statement.hasError ||
    before?.hasError === true ||
    (macros.size > 0 &&
      descendants(statement, () => false).some(
        (part) => part.childCount === 0 && macros.has(part.text),
      ))
  );
};

/**
 * Where each name a declaration in `root` gives (`declaresName`) but a
 * function's, or one in a preprocessor branch (`inBranch`), is seen from: by its scope (`scopeOf`) and name, the first
 * place in it the name is seen (`seenFrom`).
 */
const declaredNames = (
  root: Node,
  macros: ReadonlySet<string>,
): Map<string, number> => {
  const names = new Map<string, number>();
  for (const node of descendants(root, () => false)) {
    const scope =
      declaresName(node) &&
      !declaresFunction(node) &&
      !inBranch(node) &&
      // `int S::socket = 0;`: declared in `S`, not here.
      node.parent?.type !== "qualified_identifier" &&
      !afterBrokenSyntax(node, macros)
        ? scopeOf(node)
        : null;
    if (scope !== null) {
      const key = `${scope.id}\n${node.text}`;
      const from = seenFrom(node);
      names.set(key, Math.min(names.get(key) ?? from, from));
      // That the name is declared at all, so a file that declares none
      // looks for none.
      names.set(node.text, 0);
    }
  }
  return names;
};

/**
 * Whether `use`, an unqualified name, names something this file declares
 * (`declared`, from `declaredNames`; `seen`, where blocks first name it, kept
 * between calls for one name) around it, a local, a parameter or a
 * member named `socket`, rather than libc's function: a declaration of that
 * name in the scope nearest `use`, seen where `use` is (`seenFrom`).
 */
const declaredAround = (
  declared: ReadonlyMap<string, number>,
  use: Node,
  seen: Map<number, number>,
): boolean => {
  if (!declared.has(use.text)) {
    return false;
  }
  // The scope declaring it, unless a scope in between names it before
  // `use` (`{ DECL(socket); auto p = socket; }`: a macro the reader can't
  // see as declaring libc's function there). A block that is the outermost
  // of the declaring function or statement can't: redeclaring the name
  // there is an error.
  const between: Node[] = [];
  for (let scope = use.parent; scope !== null; scope = scope.parent) {
    const from = declared.get(`${scope.id}\n${use.text}`);
    if (from !== undefined && from <= use.startIndex) {
      return !between.some(
        (block) =>
          // A namespace another block or file can add to, or a class whose
          // base can bring the name in.
          block.type === "declaration_list" ||
          (block.type === "field_declaration_list" &&
            block.parent?.namedChildren.some(
              (part) => part?.type === "base_class_clause",
            ) === true) ||
          (!(
            block.type === "compound_statement" &&
            block.parent?.equals(scope) === true &&
            OUTERMOST_BLOCK_OF.has(scope.type)
          ) &&
            firstMention(block, use.text, seen) <= use.startIndex),
      );
    }
    // `int n::A::f() { … }`, `int (*n::A::p)(…) = …`, `struct n::B { … }`:
    // after its own parameters and body, looked up in `n` and `A`, which
    // hold what the reader can't see, before what is around it.
    if (
      scope.childForFieldName("name")?.type === "qualified_identifier" ||
      (/^(?:function_definition|declaration|field_declaration|init_declarator)$/u.test(
        scope.type,
      ) &&
        declaresQualified(scope.childForFieldName("declarator")))
    ) {
      return false;
    }
    if (SCOPES.has(scope.type) || scope.type === "function_definition") {
      between.push(scope);
    }
  }
  return false;
};

/**
 * The parts of `scope` that could declare a name (statements, and an `if`'s
 * or a loop's init-statement), not its expressions (`if (F(socket))`).
 */
const statementsOf = (scope: Node): Node[] =>
  scope.children.flatMap((child): Node[] => {
    if (child === null) {
      return [];
    } else if (child.type === "condition_clause") {
      const initializer = child.childForFieldName("initializer");
      return initializer === null ? [] : [initializer];
    } else if (
      /statement|declaration|definition|^ERROR$|^preproc_|^init_statement$/u.test(
        child.type,
      ) ||
      scope.childForFieldName("initializer")?.equals(child) === true
    ) {
      return [child];
    } else {
      return [];
    }
  });

/**
 * Where the first of `block`'s statements naming `name` (as a whole word),
 * or the first directive, ends, kept in `seen` by the block.
 */
const firstMention = (
  block: Node,
  name: string,
  seen: Map<number, number>,
): number => {
  let found = seen.get(block.id);
  if (found === undefined) {
    const word = new RegExp(`(?<![\\w$])${name}(?![\\w$])`, "u");
    found =
      statementsOf(block).find(
        (statement) =>
          word.test(statement.text) ||
          // `#include "decl.h"`: a directive, which can bring in anything.
          statement.type.startsWith("preproc_"),
      )?.endIndex ?? Number.POSITIVE_INFINITY;
    seen.set(block.id, found);
  }
  return found;
};

/** Specifiers that start a declaration, never an expression. */
const DECLARATION_ONLY = new Set([
  "const",
  "volatile",
  "constexpr",
  "constinit",
  "consteval",
  "mutable",
  "static",
  "extern",
  "thread_local",
  "register",
  "inline",
]);

/** Whether a declarator names something by a qualified name. */
const declaresQualified = (declarator: Node | null): boolean => {
  for (let inner = declarator; inner !== null; ) {
    if (
      inner.type === "qualified_identifier" ||
      inner.type === "operator_name" ||
      inner.type === "destructor_name"
    ) {
      return inner.type === "qualified_identifier";
    }
    inner =
      inner.childForFieldName("declarator") ??
      inner.namedChildren.find((child) =>
        /declarator$|^qualified_identifier$/u.test(child?.type ?? ""),
      ) ??
      null;
  }
  return false;
};

/** What a block is the outermost block of, sharing its names' scope. */
const OUTERMOST_BLOCK_OF = new Set([
  "function_definition",
  "lambda_expression",
  "catch_clause",
  "if_statement",
  "for_statement",
  "for_range_loop",
  "while_statement",
  "switch_statement",
]);

/**
 * Whether `node`, a name not called here, is a function handed on: any name
 * of `ENV_READS`, `STARTS` or `LOADS`. A type is one only by a libc name, so
 * a struct such as `ChromeLineSpawn` is not a starter.
 */
const handsOn = (node: Node): boolean =>
  node.type === "identifier"
    ? readsEnv(node.text) ||
      startsProgram(node.text) ||
      loadsLibrary(node.text) ||
      callsKernel(node.text)
    : readsEnv(node.text) ||
      callsKernel(node.text) ||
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
/**
 * `text` with its comments and string and character literals blanked, or its
 * nodes of other `types`.
 */
const outsideLiterals = (
  root: Node,
  text: string,
  types: ReadonlySet<string> = LITERALS,
): string => {
  // By code unit, as nodes count.
  const chars = text.split("");
  for (const node of descendants(root, () => false).filter(({ type }) =>
    types.has(type),
  )) {
    for (let index = node.startIndex; index < node.endIndex; index += 1) {
      if (chars[index] !== "\n") {
        chars[index] = " ";
      }
    }
  }
  return chars.join("");
};
/**
 * Whether a macro's body, put before a statement, could take that statement
 * into a scope of its own (`if (x)`, `if (x) {`, `if (x) struct {}`), or
 * turn the name a declaration gives into an expression: a statement it
 * starts doesn't end in it. `do { … } while (0)` ends at the
 * caller's `;`.
 */
const leavesScopeOpen = (body: string): boolean => {
  const code = outsideLiterals(syntaxTree("cpp", body), body);
  // A bracket left open or closed: `if (x) {`, or `int u = f(0,`.
  if (
    code.split("{").length !== code.split("}").length ||
    code.split("(").length !== code.split(")").length ||
    code.split("[").length !== code.split("]").length
  ) {
    return true;
  }
  // `int u; int (*o)(int, int, int) = &`, `int u = 0 ? 0 : throw`: a
  // declaration it ends or a list it continues, left wanting a name, so
  // `static M socket;` hands libc's on (`M` from any header).
  let depth = 0;
  let outside = "";
  for (const char of code) {
    if ("([{".includes(char)) {
      depth += 1;
    } else if (")]}".includes(char)) {
      depth -= 1;
    }
    outside += depth === 0 ? char : " ";
  }
  if (
    /;|,|(?<![=!<>+\-*/%&|^])=(?!=)/u.test(outside) &&
    // `X(a) a,`: the next declarator, or the next item of a list.
    !/[;},]\s*$/u.test(code)
  ) {
    return true;
  } else if (!/\b(?:if|else|for|while|do|switch|try|catch)\b/u.test(code)) {
    return false;
  }
  // `do { … } while (0)`, one statement the caller's `;` ends.
  const loop = /^\s*do\b[\s\S]*\bwhile\s*\(\s*(?:0|false)\s*\)\s*$/u.test(code);
  const probe = syntaxTree(
    "cpp",
    `void f() {\n${body.replace(/\\\r?\n/gu, "  ")}${loop ? ";" : ""}\nint z_ = 0; }`,
  );
  const statements =
    probe.namedChildren[0]
      ?.childForFieldName("body")
      ?.namedChildren.filter((child) => child?.type !== "comment") ?? [];
  return (
    probe.hasError ||
    statements.at(-1)?.type !== "declaration" ||
    (loop &&
      (statements.length !== 2 || statements[0]?.type !== "do_statement"))
  );
};

/**
 * Whether `body`, a function-like macro's (`preproc_arg` under a
 * `preproc_function_def`), looks a parameter's name up somewhere other than
 * where the caller wrote it: global (`::x(…)`), or unqualified in a scope it
 * opens (`[] { int x(int, int, int); … }`). `Q(socket)` would reach libc's
 * function past a local named `socket` the reader trusts.
 */
const looksParameterUp = (body: Node): boolean => {
  const list = body.parent?.childForFieldName("parameters");
  if (list == null) {
    return false;
  }
  const parameters = [
    "__VA_ARGS__",
    ...descendants(list, () => false).flatMap((parameter) =>
      parameter.type === "identifier" ? [parameter.text] : [],
    ),
  ];
  const code = outsideLiterals(syntaxTree("cpp", body.text), body.text);
  const name = new RegExp(
    `(?<![\\w$])(?:${parameters.join("|")})(?![\\w$])`,
    "gu",
  );
  if (
    [...code.matchAll(name)].some((match) =>
      /(?:^|[^\w$\s])\s*::\s*$/u.test(code.slice(0, match.index)),
    )
  ) {
    return true;
  }
  // A declaration of the parameter's name (`int x(int, int, int);`), which
  // a scope the body opens holds, or which redeclares libc's function.
  const probe = syntaxTree(
    "cpp",
    `void f() {\n${body.text.replace(/\\\r?\n/gu, "  ")}\n;}`,
  );
  return descendants(probe, () => false).some(
    (node) =>
      node.type === "identifier" &&
      parameters.includes(node.text) &&
      (node.parent?.type === "lambda_capture_initializer" ||
        node.parent?.type === "structured_binding_declarator" ||
        node.parent
          ?.childrenForFieldName("declarator")
          .some((declarator) => declarator?.equals(node) === true) === true),
  );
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
  // A lone carriage return ends a line to the compiler (`// x\r#define …`).
  const text = source.replace(/[\f\v]/gu, " ").replace(/\r(?!\n)/gu, "\n");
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
  // A comment before the `#` (`/**/ #define`) hides the directive too. By
  // logical line: a `#` on a macro body's next line isn't a directive.
  for (const match of code.matchAll(
    /(?<!\\\r?\n)^(?:[^\S\n]|\\\r?\n)*(?=#)/gmu,
  )) {
    const hash = match.index + match[0].length;
    if (text.slice(match.index, hash) === match[0]) {
      continue;
    }
    lines.add(text.lastIndexOf("\n", hash) + 1);
    const end = text.indexOf("\n", hash);
    uses.push({
      at: match.index,
      entry: collapsed(text.slice(match.index, end === -1 ? undefined : end)),
      key: "native",
    });
  }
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
  if (!CPP_ONLY.test(path)) {
    for (const at of cReadsOtherwise(root, code)) {
      const end = text.indexOf("\n", at);
      uses.push({
        at,
        entry: collapsed(text.slice(at, end === -1 ? undefined : end)),
        key: "native",
      });
    }
  }
  // Attributes by the text, as the grammar takes one in some places
  // (`void* __attribute__((constructor)) f()`) for a call. A macro's body is
  // read apart, below, so a list it leaves open doesn't run on.
  uses.push(
    ...attributeUses(
      text,
      outsideLiterals(root, code, new Set(["preproc_arg"])),
      0,
    ),
  );
  // `#define unused constructor`: `__attribute__((unused))` runs code.
  for (const match of code.matchAll(ATTRIBUTE_MACRO)) {
    uses.push({
      at: match.index,
      entry: collapsed(match[0]),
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
  // `namespace n {\n#include <sys/socket.h>\n}`: a header's names under
  // another scope, which the reader can't follow (`n::socket`).
  for (const include of descendants(root, () => false).filter(
    (node) => node.type === "preproc_include",
  )) {
    for (let around = include.parent; around !== null; around = around.parent) {
      if (
        /^(?:namespace_definition|class_specifier|struct_specifier|union_specifier|compound_statement|function_definition)$/u.test(
          around.type,
        )
      ) {
        uses.push({
          at: include.startIndex,
          entry: collapsed(include.text),
          key: "native",
        });
        break;
      }
    }
  }
  // A file that leaves a bracket open or closes one it didn't open
  // (`namespace m {` in one header, `}` in another): included around a
  // declaration, it puts it in a scope the reader can't see.
  if (
    code.split("{").length !== code.split("}").length ||
    code.split("(").length !== code.split(")").length ||
    code.split("[").length !== code.split("]").length
  ) {
    uses.push({
      at: 0,
      entry: hidesInFragment(root, text) ? UNBALANCED : UNBALANCED_PLAIN,
      key: "native",
    });
  }
  // `#pragma push_macro("PF_LOCAL")` … `pop_macro`: a macro brought back to
  // an older definition, or to none, that no `#define` line shows.
  for (const match of code.matchAll(
    /^[ \t]*#(?:[ \t]|\\\r?\n)*pragma(?:[ \t]|\\\r?\n)+(?:push|pop)_macro\b[^\n]*/gmu,
  )) {
    uses.push({
      at: match.index,
      entry: collapsed(match[0]),
      key: "native",
    });
  }
  // `#define AF_UNIX AF_INET`: a family a Unix socket's name no longer
  // gives (`LOCAL_FAMILY`).
  for (const match of code.matchAll(
    /^[ \t]*#(?:[ \t]|\\\r?\n)*(?:define|undef)(?:[ \t]|\\\r?\n)+(?:AF|PF)_(?:UNIX|LOCAL)\b/gmu,
  )) {
    uses.push({ at: match.index, key: "network" });
  }
  // `#define __BITS_SOCKET_H`: a name reserved to the compiler and libc,
  // such as a system header's include guard, which keeps that header's
  // macros (`AF_UNIX`) from being defined at all. Or a keyword
  // (`#define int opener *`), which the reader takes for the language's.
  for (const match of code.matchAll(
    /^[ \t]*#(?:[ \t]|\\\r?\n)*(?:define|undef)(?:[ \t]|\\\r?\n)+(?:_[_A-Z]\w*|(?:alignas|alignof|asm|auto|bool|case|catch|char|char8_t|char16_t|char32_t|class|const|consteval|constexpr|constinit|const_cast|decltype|default|delete|do|double|dynamic_cast|else|enum|explicit|export|extern|false|float|for|friend|if|inline|int|long|mutable|namespace|new|noexcept|nullptr|operator|private|protected|public|register|reinterpret_cast|short|signed|sizeof|static|static_assert|static_cast|struct|switch|template|this|thread_local|true|try|typedef|typeid|typename|union|unsigned|using|virtual|void|volatile|wchar_t|while)\b)/gmu,
  )) {
    uses.push({
      at: match.index,
      entry: collapsed(match[0]),
      key: "native",
    });
  }
  const called = new Set<number>();
  let declared: Map<string, number> | undefined;
  let macros: Set<string> | undefined;
  let names: Set<string> | undefined;
  let socketHeader: number | undefined;
  const mentioned: Record<string, Map<number, number>> = {};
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
      // A macro's body: read by line. `##` builds a name no line shows,
      // `asm` or `main` hides where the reader looks for them (`AS volatile`,
      // `int M(…)`), and a brace left open or closed (`if (x) {`) or a
      // statement (`if (x)`) opens a scope the reader can't see, where a name
      // it trusts as a local is declared, or one it trusts as a parameter is
      // declared again.
      uses.push(
        ...unparsedUses(path, node.text, node.startIndex),
        ...attributeUses(node.text, node.text, node.startIndex),
      );
      if (
        leavesScopeOpen(node.text) ||
        node.text.includes("##") ||
        /\b(?:__asm__|__asm|asm|main)\b/u.test(node.text) ||
        // `#define T extern char`: `const T socket[];` links to libc's
        // function, by a declaration the reader takes for a local.
        /\bextern\b/u.test(node.text) ||
        looksParameterUp(node)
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
          path,
          node.text,
          named ? header.text.slice(1, -1) : undefined,
          header?.type === "string_literal",
          node.startIndex,
        ),
      );
    } else if (
      node.type === "preproc_call" &&
      /^#\s*(?:include|include_next|import|embed)$/u.test(
        node.childForFieldName("directive")?.text ?? "",
      )
    ) {
      // `#include_next`, `#import` and `#embed`, which the grammar leaves as
      // calls.
      const header = /^\s*(?:"([^"\n]*)"|<([^>\n]*)>)/u.exec(
        node.childForFieldName("argument")?.text ?? "",
      );
      if (
        !embeds(node.text) &&
        (header === null ||
          includesNetwork(
            path,
            header[1] ?? header[2] ?? "",
            header[1] !== undefined,
          ))
      ) {
        uses.push({ at: node.startIndex, key: "network" });
      }
      uses.push(
        ...unreadInclude(
          path,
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
      // `open<socket>()`: a template's argument reads as a type.
      (node.type === "identifier" || node.type === "type_identifier") &&
      NETWORK_CALLS.test(node.text) &&
      !called.has(node.startIndex) &&
      // A function's declaration of the name counts too: libc's
      // redeclared, or a call the grammar reads as one (`opener *
      // socket(f, t, p);`, an object's `operator*` given its result).
      !(
        declaresName(node) &&
        !declaresFunction(node) &&
        // `#define S A {}; auto o =`, `struct S socket;`: a use.
        !afterBrokenSyntax(node, (macros ??= macrosOf(root)))
      ) &&
      // `socket.c_str()`: an object's member, which no function has.
      !(
        node.parent?.type === "field_expression" &&
        node.parent.childForFieldName("argument")?.equals(node) === true
      ) &&
      // `&::socket`, `using ::socket;`, `n::socket` (libc's header included
      // inside `namespace n`): libc's, by any qualified name.
      ((node.parent?.type === "qualified_identifier" &&
        node.parent.childForFieldName("name")?.equals(node) === true) ||
        // `{ int socket(int, int, int); … }`: libc's, redeclared, whatever
        // local of that name is around.
        (declaresName(node) && declaresFunction(node)) ||
        // `GL socket(…);` (`#define GL ::`): a name the grammar reads as
        // declared, which may be an expression's, so no local.
        mayBeExpression(node) ||
        // `auto p = &GL socket;`: a use in a statement that doesn't parse.
        statementOf(node).hasError ||
        !declaredAround(
          (declared ??= declaredNames(root, (macros ??= macrosOf(root)))),
          node,
          (mentioned[node.text] ??= new Map()),
        ))
    ) {
      // `auto open = &socket`: libc's function handed on, to be called by
      // another name with any family. A local named `socket` is no
      // function of libc's.
      uses.push({ at: node.startIndex, key: "network" });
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
      } else if (callsKernel(name)) {
        // `syscall(SYS_execve, …)`: by its number, what it calls. Never
        // passed: a macro can rename any number (`#define SYS_getpid
        // __NR_execve`), so a call by a harmless name is still native.
        const key =
          syscallUse((argument?.text ?? "").replace(/\s+/gu, "")) ?? "native";
        uses.push(
          key === "network"
            ? { at: node.startIndex, key }
            : {
                at: node.startIndex,
                entry: key === "programs" ? COMPUTED : collapsed(node.text),
                key,
              },
        );
      } else if (
        SENSITIVE_CALLS.test(name.replace(/^_*(?:libc_)?/u, "")) &&
        isFreeCall(node.childForFieldName("function"))
      ) {
        // A sensitive libc call added to the engine: privilege, namespace,
        // mount, module-load, executable-memory, cross-process or
        // machine-control. Held so it can't reach the browser process
        // unsigned. The whole call is the entry, so a reviewer sees it.
        uses.push({
          at: node.startIndex,
          entry: collapsed(node.text),
          key: "native",
        });
      } else if (
        NETWORK_CALLS.test(name) &&
        // libc's free function (`socket(…)`, `::socket(…)`, `n::socket(…)`
        // after libc's header is included inside `namespace n`), not a
        // method (`host->socket()`).
        (node.childForFieldName("function")?.type === "identifier" ||
          (node.childForFieldName("function")?.type ===
            "qualified_identifier" &&
            calledNode(node.childForFieldName("function"))?.type ===
              "identifier")) &&
        // `socket(AF_UNIX, …)`: a Unix socket, by its family's own name.
        !(
          name.endsWith("socket") &&
          argument?.type === "identifier" &&
          LOCAL_FAMILY.test(argument.text) &&
          // After libc's own header, whose macro the name is then (a
          // template's call before it can find an `enum { AF_UNIX = 2 }`
          // of another file's).
          node.startIndex >
            (socketHeader ??=
              descendants(root, () => false).find(
                (include) =>
                  include.type === "preproc_include" &&
                  include.childForFieldName("path")?.text ===
                    "<sys/socket.h>" &&
                  // At the file's top level, not inside a namespace.
                  (include.parent?.type === "translation_unit" ||
                    (include.parent !== null &&
                      isIncludeGuard(include.parent))),
              )?.endIndex ?? Number.POSITIVE_INFINITY) &&
          // No family's name declared here (`void f(int AF_UNIX)`,
          // `enum { PF_LOCAL = 2 }`).
          !(names ??= new Set(
            descendants(root, () => false)
              .filter(
                (name) =>
                  declaresName(name) ||
                  // `enum { AF_UNIX }`, `auto [AF_UNIX] = …`,
                  // `[AF_UNIX = 2] { … }`.
                  name.parent?.type === "enumerator" ||
                  name.parent?.type === "structured_binding_declarator" ||
                  name.parent?.type === "lambda_capture_initializer",
              )
              .map((name) => name.text),
          ))
            .values()
            .some((name) => LOCAL_FAMILY.test(name))
        )
      ) {
        uses.push({ at: node.startIndex, key: "network" });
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
 * (`args = [ … ] + rebase_path(outputs, "//x")` runs on past its `]`), nor
 * a call's `(` or a block's `{` on the next line.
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
        !/^(?:[-+](?!=)|\|\||&&|[!=]=|[<>({[.])/u.test(after)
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
  // A `generated_file` writes its `contents`, and a `copy` any file, under
  // any name the build then compiles, so that code is read nowhere as code.
  // So do `target("copy", …)`, whose type can be built, Chromium's
  // `process_version` (a template filled in) and `copy_ex`, and what a
  // template passes on to one.
  for (const match of code.matchAll(
    /(?<![\w$])(?:generated_file|copy|target|process_version|copy_ex)\s*\(|(?<![\w$])(?:template_file|renaming_sources|renaming_destinations|contents)\s*[-+]?=(?!=)/gu,
  )) {
    const start = code.lastIndexOf("\n", match.index) + 1;
    follow(start, gnValueEnd(code, start));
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
 * Each string outside `spans` that is a compiler's flag (`"-include"`) or a
 * macro's definition (`"G=getenv"`): a variable, here or in a file that
 * imports this one, carries it to a `defines` or `cflags` whose own text
 * doesn't change.
 */
const gnStrayFlagUses = (
  text: string,
  spans: readonly (readonly [number, number])[],
): Use[] =>
  [
    ...gnCode(text).matchAll(
      /(?:(?<![\w.])[\w.]{1,80}\s{0,8}\+?=\s{0,8}\[?\s{0,8})?("(?:-|[A-Za-z_]\w*(?:\([^"\n]*\))?=)(?:[^"\\\n]|\\.)*")/gu,
    ),
  ]
    .filter(({ 0: match, 1: flag = "", index }) => {
      const at = index + match.length - flag.length;
      return !spans.some(([from, to]) => at >= from && at < to);
    })
    .map(({ 0: match, index }) => ({
      at: index,
      entry: collapsed(match),
      key: "native",
    }));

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
    ...gnStrayFlagUses(text, spans),
    ...(isUncounted(path) ? [] : gnTestUses(text, spans)),
  ];
};

/**
 * Whether a GN string's text names code whose uses don't count
 * (`isUncounted`), as a path or a label, its `$0xNN` escapes decoded.
 */
export const namesUncounted = (text: string): boolean => {
  const path = text
    .replace(/\$0x([\da-fA-F]{2})/gu, (_, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 16)),
    )
    .replace(/^\/+/u, "")
    .replaceAll(":", "/");
  return isUncounted(path) || isUncounted(`${path}/`);
};

/**
 * GN's own targets that build code, which take `testonly` as GN does (a
 * template may drop it), and Chromium's `test`, which is always `testonly`.
 */
const GN_TARGETS =
  "source_set|static_library|shared_library|loadable_module|executable|rust_library|group|action|action_foreach|copy|test";

/** One of `GN_TARGETS` opened, up to its `{`. */
const GN_TARGET = new RegExp(
  `(?<![\\w$.])(${GN_TARGETS})\\s*\\(\\s*"[^"\\n]*"\\s*\\)\\s*\\{`,
  "gu",
);

/**
 * A template that may take the name of one of GN's own targets, and so
 * replace it: by that name, or by one the file doesn't spell out.
 */
const GN_REPLACES = new RegExp(
  `(?<![\\w$])template\\s*\\((?!\\s*"(?!(?:${GN_TARGETS})")\\w+"\\s*\\))`,
  "gu",
);

/** Where any target, or call of a template, is opened, and its name. */
const GN_BLOCK =
  /(?<![\w$])[A-Za-z_]\w*\s*\(\s*"((?:[^"\\\n]|\\.)*)"\s*\)\s*\{/gu;

/**
 * A target's name filled in beside a letter, digit or dot, which can finish
 * a test's name that neither part spells (`x_unit$target_name.cc`).
 */
const GN_JOINED_NAME =
  /[A-Za-z0-9.]\$(?:\{target_name\}|target_name(?!\w))|\$\{target_name\}[A-Za-z0-9]/u;

/**
 * Each string in a GN file's `text` that names code whose uses don't count,
 * as a `native` use, unless a target GN lets no shipped one depend on holds
 * it (`testonly = true`): the build compiles what a shipped target names, and
 * nothing read it. So does a target's name that would be such a file's as
 * `$target_name.cc`, here or in a template it calls. A string any other
 * variable or a `+` fills in counts as network already (`labelsNetwork`). A
 * label pattern (`//a/test:*`, for `visibility`) names nothing to build.
 */
const gnTestUses = (
  text: string,
  spans: readonly (readonly [number, number])[],
): Use[] => {
  const code = gnCode(text);
  const replacing = [...code.matchAll(GN_REPLACES)];
  const blank = code.replace(
    /"(?:[^"\\\n]|\\.)*"/gu,
    (string) => `"${" ".repeat(string.length - 2)}"`,
  );
  const blocks = gnBlocks(blank);
  // A name the file builds may be any string in it.
  const isNamed =
    !/(?<![\w$.])target_name\s*\+?=(?!=)/u.test(blank) &&
    [...blocks.values()].every((block) => block.isNamed);
  const passed = [
    ...spans,
    ...(replacing.length > 0 ? [] : gnTests(code, blank, blocks)),
  ];
  return [
    ...replacing,
    ...[
      ...[...code.matchAll(/"((?:[^"\\\n]|\\.)*)"/gu)].filter(
        ([, name = ""]) =>
          !/[:/]\*$/u.test(name) &&
          (namesUncounted(name) ||
            GN_JOINED_NAME.test(name) ||
            (!isNamed && namesUncounted(`${name}.cc`))),
      ),
      ...[...code.matchAll(GN_BLOCK)].filter(
        ([, name = ""]) =>
          !namesUncounted(name) && namesUncounted(`${name}.cc`),
      ),
    ].filter(({ index }) =>
      passed.every(([from, to]) => index < from || index >= to),
    ),
  ].map(
    (match): Use => ({
      at: match.index,
      entry: collapsed(match[0]),
      key: "native",
    }),
  );
};

/**
 * Where each target GN lets no shipped one depend on is in GN `code`: one of
 * `GN_TARGETS`, in no block but an `if`'s, that is Chromium's `test` or sets
 * `testonly = true` itself, names it nowhere else and opens no block but an
 * `if`'s or a loop's.
 */
const gnTests = (
  code: string,
  blank: string,
  blocks: ReadonlyMap<number, GnBlock>,
): [number, number][] => {
  const hasTest = /^import\("\/\/testing\/test\.gni"\)/mu.test(code);
  return [...blank.matchAll(GN_TARGET)].flatMap((match): [number, number][] => {
    const block = blocks.get(match.index + match[0].length - 1);
    if (block?.end === undefined || !block.isInIf || block.opensOther) {
      return [];
    }
    const isTest =
      block.testonly.length === 0
        ? match[1] === "test" && hasTest
        : block.testonly.length === 1 &&
          block.testonly[0] !== undefined &&
          setsTrue(blank, block.testonly[0]);
    return isTest ? [[match.index, block.end]] : [];
  });
};

/** Whether GN `code` sets the variable that ends at `at` to `true` and nothing more. */
const setsTrue = (code: string, at: number): boolean => {
  const assign = /\s*=(?=\s*true(?!\w))/uy;
  assign.lastIndex = at;
  return (
    assign.test(code) &&
    code.slice(assign.lastIndex, gnValueEnd(code, assign.lastIndex)).trim() ===
      "true"
  );
};

type GnBlock = {
  /** Where the `}` that closes it is, if one does. */
  end?: number;
  /** Whether it is in no block but an `if`'s. */
  isInIf: boolean;
  /** Whether the target it opens, if it does, has a name the file spells out there. */
  isNamed: boolean;
  /** What opens it: a call's name, or `if` for an `else`. */
  kind: string;
  /** Whether it opens a block, at any depth, but an `if`'s or a loop's. */
  opensOther: boolean;
  /** Where each `testonly` in it ends; undefined for one in a block it opens. */
  testonly: (number | undefined)[];
};

/**
 * Each block GN `code`, its strings blanked, opens, by where its `{` is, in
 * one pass. None when a `}` closes nothing: what holds what isn't known.
 */
const gnBlocks = (code: string): ReadonlyMap<number, GnBlock> => {
  const blocks = new Map<number, GnBlock>();
  const open: GnBlock[] = [];
  const calls: { at: number; name: string }[] = [];
  let before = "";
  let kind = "";
  let isNamed = true;
  for (const { 0: token, index } of code.matchAll(/\w+|[^\w\s]/gu)) {
    const parent = open.at(-1);
    if (token === "(") {
      calls.push({ at: index + 1, name: /^\w/u.test(before) ? before : "" });
    } else if (token === ")") {
      const call = calls.pop();
      kind = call?.name ?? "";
      isNamed = /^\s*(?:"[^"]*"|target_name)\s*$/u.test(
        code.slice(call?.at ?? index, index),
      );
    } else if (token === "testonly") {
      parent?.testonly.push(index + token.length);
    } else if (token === "{") {
      if (before !== ")") {
        kind = before === "else" ? "if" : "";
        isNamed = true;
      }
      const block = {
        isInIf: parent === undefined || (parent.kind === "if" && parent.isInIf),
        isNamed: isNamed || ["", "foreach", "if", "template"].includes(kind),
        kind,
        opensOther: false,
        testonly: [],
      };
      blocks.set(index, block);
      open.push(block);
    } else if (token === "}") {
      const block = open.pop();
      if (block === undefined) {
        return new Map();
      }
      block.end = index;
      const outer = open.at(-1);
      if (outer !== undefined) {
        outer.opensOther ||=
          block.opensOther || !["foreach", "if"].includes(block.kind);
        // Two say as much as more do: it isn't set once, in the block itself.
        outer.testonly.push(...block.testonly.slice(0, 2).map(() => undefined));
      }
    }
    before = token;
  }
  return blocks;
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
