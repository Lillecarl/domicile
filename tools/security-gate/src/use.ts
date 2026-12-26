/** One use of something beyond computing, as ./uses reads it. */

/** The files each reader in ./uses parses, by language. */
export const SCRIPT = /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/u;
export const RUST = /\.rs$/u;
/**
 * C, C++ and Objective-C sources and headers, by every name gcc or clang
 * compiles as one, in any case, and the names an implementation header
 * conventionally has. A name other tools read as their own language (`.inc`
 * and `.def`, which NASM reads, preprocessed `.i`) is none of these, so an
 * include of one is a use, and one in the engine's tree is held.
 */
export const CPP =
  /\.(?:c|cc|cp|cpp|cxx|c\+\+|h|hh|hp|hpp|hxx|h\+\+|inl|ipp|tcc|m|mm)$/iu;
/**
 * The names in `CPP` that only C++ code has. C may compile any other, or
 * include it.
 */
export const CPP_ONLY =
  /\.(?:cc|cp|cpp|cxx|c\+\+|hh|hp|hpp|hxx|h\+\+|ipp|tcc|mm)$/iu;
/**
 * The C++ standard library's headers, which `#include <name>` names with no
 * extension. A file of one of these names on an include path is compiled in
 * their place (`-I` comes before the system's), so it is read as C++.
 */
export const STANDARD_HEADER =
  /(?:^|\/)(?:algorithm|any|array|atomic|barrier|bit|bitset|cassert|cctype|cerrno|cfenv|cfloat|charconv|chrono|cinttypes|climits|clocale|cmath|codecvt|compare|complex|concepts|condition_variable|coroutine|csetjmp|csignal|cstdarg|cstddef|cstdint|cstdio|cstdlib|cstring|ctime|cuchar|cwchar|cwctype|deque|exception|execution|expected|filesystem|flat_map|flat_set|format|forward_list|fstream|functional|future|generator|initializer_list|iomanip|ios|iosfwd|iostream|istream|iterator|latch|limits|list|locale|map|mdspan|memory|memory_resource|mutex|new|numbers|numeric|optional|ostream|print|queue|random|ranges|ratio|regex|scoped_allocator|semaphore|set|shared_mutex|source_location|span|spanstream|sstream|stack|stacktrace|stdexcept|stdfloat|stop_token|streambuf|string|string_view|syncstream|system_error|thread|tuple|type_traits|typeindex|typeinfo|unordered_map|unordered_set|utility|valarray|variant|vector|version)$/u;

/** GN files, and anything under an args directory, which `import()` reads whatever its name. */
export const GN = /\.gni?$|(?:^|\/)build\/args\//u;

/** Whether one of the readers in ./uses parses `path`. */
export const parsed = (path: string): boolean =>
  [SCRIPT, RUST, CPP, GN].some((pattern) => pattern.test(path));

/**
 * The policy lists whose entries are code, each use's source: what runs a
 * string as code (`eval`), and the uses the gate can't follow far enough to
 * bound, by what they do.
 */
export const CODE_LISTS = [
  "eval",
  "exposesHost",
  "loadsCode",
  "native",
  "patchesShared",
  "reflection",
] as const;

/** A policy list whose entries are code. */
export type CodeList = (typeof CODE_LISTS)[number];

/** Whether `list` is one whose entries are code. */
export const isCodeList = (list: string): list is CodeList =>
  (CODE_LISTS as readonly string[]).includes(list);

/** The policy lists that name what a package uses. */
export type List = "env" | "programs" | "globals" | CodeList;

/** The entry for a name built at run time. */
export const COMPUTED = "{}";

/**
 * What a raw system call does, by the number its first argument names
 * (`SYS_execve`, `libc::SYS_socket`, `__NR_clone3`): one that starts or
 * becomes a program, one that opens a socket, one known to do neither, or,
 * for any other or a number not named, anything at all (`native`).
 */
export const syscallUse = (
  number: string | undefined,
): "native" | "network" | "programs" | undefined => {
  const name = /^(?:(?:libc|::)?(?:::)?)?(?:SYS_|__NR_)(\w+)$/u.exec(
    (number ?? "").replace(/\s+/gu, ""),
  )?.[1];
  if (name === undefined) {
    return "native";
  }
  if (/^(?:execve|execveat|fork|vfork|clone|clone3)$/u.test(name)) {
    return "programs";
  }
  if (/^(?:socket|socketcall)$/u.test(name)) {
    return "network";
  }
  // pidfd_open only makes a handle; pidfd_send_signal SENDS a signal through
  // one (like `kill`), so it is native, held like any other signal call.
  return /^(?:pidfd_open|getpid|getppid|gettid)$/u.test(name)
    ? undefined
    : "native";
};

/**
 * One use, at the offset in its file where it starts. A list's `entry` is the
 * name (or `{}`); a code list's or `globals` entry is the call or access itself,
 * its whitespace collapsed, so a formatter can't change it.
 */
export type Use =
  | { readonly key: List; readonly entry: string; readonly at: number }
  | { readonly key: "network"; readonly at: number };

/**
 * Whether a string names a file of the environment: `/proc/self/environ`,
 * `/proc/<pid>/environ`, or the `environ` a path is joined with. Reading one
 * reads every variable, as `{}`.
 */
export const namesEnviron = (text: string): boolean =>
  /(?:^|\/)environ(?!\w)/u.test(text);

/**
 * A string literal's text with its escapes decoded, as C, C++ and Rust read
 * them: a two-digit `\x` escape, `\u{72}`, `\u0072`, `\162`, `\n` and the like. Enough to
 * read a path someone spelled with escapes so a line match would miss it.
 */
export const unescaped = (body: string): string =>
  body.replace(
    /\\(?:x([\da-fA-F]{1,2})|u\{([\da-fA-F_]{1,})\}|u([\da-fA-F]{4})|U([\da-fA-F]{8})|([0-7]{1,3})|\r?\n\s*|(.))/gu,
    (
      _whole: string,
      hex?: string,
      braced?: string,
      short?: string,
      long?: string,
      octal?: string,
      other?: string,
    ) => {
      // Rust allows `_` in a braced escape: `\u{2_e}`.
      const code = Number.parseInt(
        hex ?? braced?.replaceAll("_", "") ?? short ?? long ?? "",
        16,
      );
      if (!Number.isNaN(code)) {
        return code <= 0x10_ff_ff ? String.fromCodePoint(code) : "";
      } else if (octal !== undefined) {
        return String.fromCodePoint(Number.parseInt(octal, 8));
      } else if (other === undefined) {
        // A line continuation: the break and the next line's indent go.
        return "";
      }
      return ESCAPES.get(other) ?? other;
    },
  );

/** What a one-letter escape stands for. */
const ESCAPES = new Map([
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
]);

/** A string literal's text between its quotes, whatever its prefix. */
export const quoted = (text: string): string =>
  text.slice(text.indexOf('"') + 1, text.lastIndexOf('"'));

/** `source` with its whitespace collapsed: an eval or global entry's text. */
export const collapsed = (source: string): string =>
  source.replace(/\s+/gu, " ").trim();

/** A line pattern, read where a grammar can't: what each match uses. */
export type LinePattern = {
  readonly pattern: RegExp;
  readonly use: (match: RegExpExecArray, at: number) => Use;
};

/** Each use `patterns` find in `text`, which starts at `offset` in its file. */
export const patternUses = (
  patterns: readonly LinePattern[],
  text: string,
  offset: number,
): Use[] =>
  patterns.flatMap(({ pattern, use }) =>
    [...text.matchAll(pattern)].map((match) =>
      use(match, offset + match.index),
    ),
  );
