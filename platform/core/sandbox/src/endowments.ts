// What a compartment gets in place of the host's powers: the same objects,
// each use of what a policy names checked against that compartment's grants
// (`process.env`, a program started, the network, code run from a string or
// loaded natively), so the report says which package used it. See
// docs/architecture/RUNTIME-SANDBOX.md.

import { accessSync, constants, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { fileURLToPath, urlToHttpOptions } from "node:url";
import { fixedTraps, listOf } from "./bound.ts";
import {
  builtinCodeList,
  bunMemberCodeList,
  HARMLESS_BUILTINS,
  HARMLESS_PROCESS_MEMBERS,
  NETWORK_BUILTINS,
  PROCESS_EMITTER_METHODS,
} from "./builtin-modules.ts";
import {
  badDescriptor,
  FILE_DESCRIPTORS,
  fileCall,
  filePinner,
  HARMLESS_FS,
  isPinned,
  pinsFiles,
} from "./files.ts";
import type { Allows, Use } from "./grants.ts";
import { COMPUTED, parseUrl } from "./grants.ts";
import {
  clonesAs,
  removesListeners,
  sealedPrototype,
  sourceOf,
} from "./membrane.ts";

/**
 * Checks `use`: one not granted is reported and, in refuse mode, refused,
 * unless `quietly` (a read that answers as if unset instead).
 */
export type Check = (use: Use, quietly?: boolean) => void;

type AnyFunction = (...args: unknown[]) => unknown;

type Class = new () => object;

/** What formats a value (`util.inspect`, the console) calls on it, if it has it. */
const INSPECT = Symbol.for("nodejs.util.inspect.custom");

const isObjectLike = (value: unknown): value is object =>
  (typeof value === "object" && value !== null) || typeof value === "function";

/** What `instanceof` reads of a class, which a check lets through. */
const INSTANCEOF_KEYS = new Set<string | symbol>([
  "prototype",
  Symbol.hasInstance,
]);

/**
 * `value`, with each call, `new` or member read (but what `instanceof`
 * reads of a function) first checked as `use`, so `instanceof` and `extends`
 * still work.
 */

export const guarded = <T>(value: T, check: Check, use: Use): T =>
  isObjectLike(value)
    ? (new Proxy(
        value,
        fixedTraps({
          // `value`, never the trap's target: a formatter showing the proxy
          // (`showProxy`) hands its traps out, to call on anything.
          apply: (_target, self, args) => {
            check(use);
            return Reflect.apply(value as AnyFunction, self, args);
          },
          construct: (_target, args, newTarget) => {
            check(use);
            return Reflect.construct(
              value as new (
                ...args: unknown[]
              ) => object,
              args,
              newTarget,
            );
          },
          // What `instanceof` reads of a function goes unchecked.
          get: (target, key, receiver) => {
            if (typeof target !== "function" || !INSTANCEOF_KEYS.has(key)) {
              check(use);
            }
            return Reflect.get(target, key, receiver);
          },
          getOwnPropertyDescriptor: (target, key) => {
            if (typeof target !== "function" || !INSTANCEOF_KEYS.has(key)) {
              check(use);
            }
            return Reflect.getOwnPropertyDescriptor(target, key);
          },
        }),
      ) as T)
    : value;

/**
 * `fn`, with each call's or `new`'s arguments first given to `rewrite`, which
 * checks them and gives what reaches `fn` in their place: a copy, so what was
 * checked is what runs, however the caller's objects change once read.
 */
const rewritten = <T>(
  fn: T,
  rewrite: (args: readonly unknown[]) => unknown[],
  forms = new WeakMap<object, unknown>(),
): T =>
  typeof fn === "function"
    ? (view(
        fn,
        // `util.promisify`'s form takes the same arguments. One view per
        // form, so a form that is its own form (as Node's are) stays so.
        (name, value) => {
          const raw: unknown = Reflect.get(fn, PROMISIFY);
          if (name !== PROMISIFY || !isObjectLike(raw)) {
            return value;
          }
          const known = forms.get(raw);
          if (known !== undefined) {
            return known;
          }
          const form = rewritten(value, rewrite, forms);
          forms.set(raw, form);
          return form;
        },
        { rewrite },
      ) as T)
    : fn;

/** Where a Node function keeps its `util.promisify` form. */
const PROMISIFY = Symbol.for("nodejs.util.promisify.custom");

/**
 * `env` as the compartment sees it, over an empty target, so nothing reads
 * the variables but these traps: inspecting it shows none. Each variable read,
 * tested for, set or deleted is checked: setting one changes what other
 * compartments and programs read. Listing them lists only those its grants
 * name, unless they grant every one: a spread or a loop over it copies
 * nothing else, as when it hands the environment to a program or expands a
 * `.env` file.
 */
/**
 * Variables that make a program run code they name or hold: the loader's
 * (`LD_PRELOAD`), a shell's (`BASH_FUNC_*`, `SHELLOPTS` with `PS4`,
 * `BASH_ENV`), a runtime's (`BUN_OPTIONS`, `NODE_OPTIONS`, `PERL5OPT`,
 * `PYTHONSTARTUP`, `JAVA_TOOL_OPTIONS`) and where it loads code from
 * (`PYTHONPATH`, `NODE_PATH`, `CLASSPATH`, `GEM_PATH`, Bundler's
 * `BUNDLE_GEMFILE`), git's (`GIT_SSH_COMMAND`) and other tools'
 * (`LESSOPEN`, `EDITOR`, `SSH_ASKPASS`, `TAR_OPTIONS`), a
 * build tool's or package index's, whose code it fetches and runs
 * (`RUSTC_WRAPPER`, `CARGO_*`, `GOFLAGS`, `GOPROXY`, `PIP_INDEX_URL`), and
 * the sandbox's own (`DOMICILE_SANDBOX_REPORT_ONLY`, which turns refusing
 * off in a program it starts). `NODE_ENV` runs nothing: Bun picks which
 * `.env.*` file to read by it, and those set only variables. One
 * that leads a program to a config file that runs code (`HOME`) isn't
 * among them: see RUNTIME-SANDBOX.md's limits.
 */
const LOADER_VARIABLE =
  /^(?:DOMICILE_SANDBOX_|LD_|DYLD_|BASH_FUNC_|BUN_|NODE_(?!ENV$)|PERL|PYTHON|RUBY|LUA_|GIT_|ELECTRON_|LESS|_?JAVA_|JDK_JAVA_|CARGO_|RUSTC|RUSTFLAGS|RUSTDOCFLAGS|PIP_|UV_|COREPACK_)|^(?:GCONV_PATH|GOFLAGS|GOPROXY|GONOPROXY|GOPRIVATE|GONOSUMDB|GOINSECURE|GRADLE_OPTS|MAVEN_OPTS|CLASSPATH|GEM_HOME|GEM_PATH|BUNDLE_GEMFILE|BUNDLE_PATH|SHELLOPTS|BASHOPTS|PS4|BASH_ENV|ENV|IFS|CDPATH|GLOBIGNORE|PROMPT_COMMAND|ZDOTDIR|PAGER|MANPAGER|EDITOR|VISUAL|SSH_ASKPASS|SUDO_ASKPASS|TAR_OPTIONS|RSYNC_RSH|MAKEFLAGS|GTK_MODULES|GIO_EXTRA_MODULES)$/u;

/**
 * The variable a program sees for `key`: its environment ends a name at the
 * first `=` (`BASH_ENV=$(…)` sets `BASH_ENV`), and a C string at a NUL.
 */
const seenName = (key: string) => key.split(/[=\0]/u, 1)[0] as string;

/**
 * Variables a package manager reads its settings from, in any case: some
 * run code (`npm_config_node_options`, `script_shell`, `YARN_YARN_PATH`).
 */
const PACKAGE_MANAGER_VARIABLE = /^(?:npm_config_|yarn_)/iu;

/**
 * Variables that send requests through a proxy, or around one: any scheme's
 * (`ftp_proxy`, Chromium's `auto_proxy`), `SOCKS_SERVER`, global-agent's,
 * and the config files curl and wget read one from.
 */
const PROXY_VARIABLE =
  /^(?:[a-z0-9_]*_proxy|socks_server|global_agent_[a-z_]+|curl_home|wgetrc)$/iu;

/** Whether setting `name` runs code in each program started after. */
const runsCode = (name: string) =>
  LOADER_VARIABLE.test(name) || PACKAGE_MANAGER_VARIABLE.test(name);

const checkedEnv = (
  env: Record<string, string | undefined>,
  check: Check,
  allows: Allows,
  refuses: boolean,
) => {
  /** Whether the variable `key` reads as it is: refused, it reads as unset. */
  const use = (key: string | symbol) => {
    if (typeof key === "string") {
      check({ kind: "env", name: key }, true);
    }
    return (
      typeof key === "string" &&
      (!refuses || allows({ kind: "env", name: key }))
    );
  };
  /**
   * A change: one to a proxy variable sends every request elsewhere, and one
   * to a loader's runs any code in each program started after it.
   */
  const change = (key: string | symbol) => {
    if (typeof key === "string" && PROXY_VARIABLE.test(seenName(key))) {
      check({ kind: "endpoint", name: COMPUTED });
    }
    if (typeof key === "string" && runsCode(seenName(key))) {
      check({ kind: "programs", name: COMPUTED });
    }
    if (use(key) || typeof key !== "string") {
      return typeof key === "string";
    }
    // A change refused can't be read as made.
    throw new Error(
      `domicile-sandbox: refused: a change to ${key}, which its policy doesn't grant`,
    );
  };
  /**
   * A key no variable has that an ordinary object answers itself
   * (`hasOwnProperty`, `toString`, `then`): as an object gives it, unchecked.
   */
  const ordinary = (key: string | symbol) =>
    typeof key === "string" &&
    (key in Object.prototype || key === "then" || key === "toJSON") &&
    !Object.hasOwn(env, key);
  const target: Record<string, string | undefined> = {};
  // A formatter showing the proxy (`showProxy`) hands a compartment its
  // target and traps: nothing reads the target but the language.
  const checked = new Proxy<Record<string, string | undefined>>(
    target,
    fixedTraps({
      defineProperty: (_target, key, descriptor) => {
        if (change(key)) {
          env[key as string] = String(descriptor.value);
        }
        return true;
      },
      // A variable refused already reads as unset: deleting it changes
      // nothing this compartment sees, so it does nothing (as `debug`
      // deletes `DEBUG` when it is unset).
      deleteProperty: (_target, key) =>
        (typeof key === "string" && !use(key)) ||
        !change(key) ||
        Reflect.deleteProperty(env, key),
      get: (_target, key, receiver) => {
        if (ordinary(key)) {
          return Reflect.get(ORDINARY, key, receiver);
        }
        return use(key) ? env[key as string] : undefined;
      },
      getOwnPropertyDescriptor: (_target, key) => {
        const value = use(key) ? env[key as string] : undefined;
        return value === undefined
          ? undefined
          : { configurable: true, enumerable: true, value, writable: true };
      },
      has: (_target, key) => use(key) && Object.hasOwn(env, key),
      ownKeys: () => {
        const keys = Object.keys(env);
        if (allows({ kind: "env", name: COMPUTED })) {
          return keys;
        } else {
          check({ kind: "env", name: COMPUTED }, true);
          return keys.filter((key) => allows({ kind: "env", name: key }));
        }
      },
      set: (_target, key, value) => {
        if (change(key)) {
          env[key as string] = String(value);
        }
        return true;
      },
    }),
  );
  // What formats it past the proxy (the console) shows what listing gives.
  Reflect.defineProperty(target, INSPECT, {
    configurable: true,
    value: (depth: number, options: object, inspect: AnyFunction) =>
      inspect({ ...checked }, { ...options, depth }),
  });
  return checked;
};

/** What an ordinary object answers itself (`toString`): the language's own, past anything a target holds. */
const ORDINARY = Object.freeze({});

/** Shells, whose program is whatever their command says. */
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "fish", "nu", "env"]);

/**
 * Text a shell reads as words alone: no quotes, expansions or operators, and
 * no newline, which starts another command.
 */
const WORDS = /^[\w@%+=:,./ -]*$/u;

/** A word's text, as a program's path must be to stand in a command. */
const WORD = /^[\w@%+:,./-]+$/u;

/**
 * The program a shell command starts, when the shell reads nothing into it
 * but words, else `{}`, as the security gate reads one.
 */
const commandProgram = (command: unknown): string => {
  const program =
    typeof command === "string" && WORDS.test(command)
      ? command.trim().split(/ +/u)[0]
      : undefined;
  return program === undefined ||
    program === "" ||
    program.includes("=") ||
    SHELLS.has(program)
    ? COMPUTED
    : program;
};

/** `command` with its first word, `program`, as `path`. */
const withProgramPath = (command: string, program: string, path: string) =>
  command.replace(program, path);

/**
 * `fs.constants` as they are when this module loads: the object is shared, so
 * a package could change them before a check reads them.
 */
const { S_IFMT, S_IFREG, X_OK } = constants;

/**
 * The file `program` names on `path`, as `Bun.which` finds it: the first
 * executable file. Not `Bun.which` itself, since Bun's members are shared and
 * a package could replace it; a built-in module's imports are bound when this
 * module loads, before any package runs. The file's type is read off its
 * `mode`, an own value of the stats, not `isFile`, which a package could
 * replace on the shared `Stats.prototype`. A relative folder names another
 * folder in each working directory, so it pins nothing and is skipped.
 */
export const which = (program: string, path: string): string | null => {
  for (const folder of path.split(delimiter)) {
    if (isAbsolute(folder)) {
      const file = join(folder, program);
      try {
        if ((statSync(file).mode & S_IFMT) === S_IFREG) {
          accessSync(file, X_OK);
          return file;
        }
      } catch {
        // Missing, or not executable: Bun.which looks on.
      }
    }
  }
  return null;
};

/** The URL getter of a real `Request`, which a subclass can't change. */
const REQUEST_URL = Object.getOwnPropertyDescriptor(Request.prototype, "url")
  ?.get as (this: Request) => string;

/** Bun's members that reach nothing a policy names, as the security gate lists them. */
const BUN_HARMLESS = new Set([
  "CryptoHasher",
  "Glob",
  "JSONC",
  "TOML",
  "YAML",
  "argv",
  "deepEquals",
  "escapeHTML",
  "hash",
  "inspect",
  "main",
  "nanoseconds",
  "randomUUIDv7",
  "resolveSync",
  "revision",
  "sleep",
  "sleepSync",
  "stderr",
  "stdin",
  "stdout",
  "stringWidth",
  "version",
  "which",
]);

/** Bun's members that reach the network, with no address to check. */
const BUN_NETWORK = new Set(["connect", "dns", "listen", "serve", "udpSocket"]);
/** `process` members given as they are (see `HARMLESS_PROCESS_MEMBERS`). */
const HARMLESS_MEMBER = new Set<string>([
  ...HARMLESS_PROCESS_MEMBERS,
  ...PROCESS_EMITTER_METHODS,
]);

/**
 * Bun's clients that read their address and credentials from the
 * environment themselves (`DATABASE_URL`, `REDIS_URL`, `S3_*`): each use is
 * the network and every variable.
 */
const BUN_ENV_CLIENTS = new Set([
  "RedisClient",
  "S3Client",
  "SQL",
  "postgres",
  "redis",
  "s3",
  "sql",
]);

/** `Bun.file`'s options that make it an S3 object, which it reads over the network. */
const S3_OPTIONS = [
  "accessKeyId",
  "bucket",
  "endpoint",
  "region",
  "secretAccessKey",
  "sessionToken",
  "virtualHostedStyle",
];

/**
 * The host's globals (Bun's and the web's, past the language's) that reach
 * nothing a policy names, so a compartment gets them as they are. Any other
 * is checked as `eval` when used, so one a Bun upgrade adds is reported
 * until it is reviewed.
 */
const HARMLESS_GLOBALS = new Set([
  "AbortController",
  "AbortSignal",
  "AsyncDisposableStack",
  "Atomics",
  "Blob",
  "BroadcastChannel",
  "Buffer",
  "BuildError",
  "BuildMessage",
  "ByteLengthQueuingStrategy",
  "CloseEvent",
  "CompressionStream",
  "CountQueuingStrategy",
  "Crypto",
  "CryptoKey",
  "CustomEvent",
  "DOMException",
  // The start compartment's, hardened by lockdown (run-graph.ts).
  "Date",
  "DecompressionStream",
  "DisposableStack",
  "ErrorEvent",
  "Event",
  "EventTarget",
  "File",
  "FinalizationRegistry",
  "Float16Array",
  "Float32Array",
  "Float64Array",
  "FormData",
  "HTMLRewriter",
  "Headers",
  "Intl",
  // The start compartment's, hardened by lockdown (run-graph.ts).
  "Math",
  "MessageChannel",
  "MessageEvent",
  "MessagePort",
  "Performance",
  "PerformanceEntry",
  "PerformanceMark",
  "PerformanceMeasure",
  "PerformanceObserver",
  "PerformanceObserverEntryList",
  "PerformanceResourceTiming",
  "PerformanceServerTiming",
  "PerformanceTiming",
  "ReadableByteStreamController",
  "ReadableStream",
  "ReadableStreamBYOBReader",
  "ReadableStreamBYOBRequest",
  "ReadableStreamDefaultController",
  "ReadableStreamDefaultReader",
  "Request",
  "ResolveError",
  "ResolveMessage",
  "Response",
  "SharedArrayBuffer",
  "SubtleCrypto",
  "SuppressedError",
  "TextDecoderStream",
  "TextEncoderStream",
  "TransformStream",
  "TransformStreamDefaultController",
  "URL",
  "URLPattern",
  "URLSearchParams",
  "WeakRef",
  // Runs only what its imports give it.
  "WebAssembly",
  "WritableStream",
  "WritableStreamDefaultController",
  "WritableStreamDefaultWriter",
  "alert",
  "atob",
  "btoa",
  "clearImmediate",
  "clearInterval",
  "clearTimeout",
  "confirm",
  "console",
  "crypto",
  "navigator",
  "performance",
  "prompt",
  "queueMicrotask",
  "reportError",
  "setImmediate",
  "setInterval",
  "setTimeout",
  "structuredClone",
]);

/**
 * The host's globals that name the global object itself: each compartment's
 * are its own global object (see run-graph.ts), never the host's.
 */
export const GLOBAL_OBJECT_NAMES = ["global", "globalThis", "self"];

/** The global object's own event methods, which each compartment has its own of. */
const EVENT_METHODS = [
  "addEventListener",
  "dispatchEvent",
  "removeEventListener",
] as const;

/** Each host's globals by name, theirs or the sandbox's own: the global object's names left out. */
const hostGlobals = new WeakMap<object, ReadonlyMap<string, unknown>>();

/** The globals a compartment gets of the host's `globals`, once for all. */
const hostGlobalsOf = (
  globals: Record<string, unknown>,
): ReadonlyMap<string, unknown> => {
  let named = hostGlobals.get(globals);
  if (named === undefined) {
    // `Bun` only where the host is Bun.
    const own = [
      "Bun",
      "fetch",
      "process",
      "WebSocket",
      ...EVENT_METHODS,
    ].filter((name) => Object.hasOwn(globals, name));
    named = new Map([
      ...own.map((name): [string, unknown] => [name, globals[name]]),
      ...Object.entries(globals).filter(
        ([name]) => !(own.includes(name) || GLOBAL_OBJECT_NAMES.includes(name)),
      ),
    ]);
    hostGlobals.set(globals, named);
  }
  return named;
};

/**
 * The globals that are also a module's whole export (`process`, `node:process`;
 * `Bun`, `bun`): made with the compartment, so the membrane names them as the
 * globals they are, whichever its code reaches first.
 */
export const GLOBALS_ALSO_MODULES: readonly string[] = ["Bun", "process"];

/**
 * The host's globals every compartment gets as they are, by name: shared in
 * the membrane up front under these names, as a compartment makes its own
 * only when its code reads one.
 */
export const globalsAsTheyAre = (
  globals: Record<string, unknown>,
): [string, unknown][] =>
  [...hostGlobalsOf(globals)].filter(([name]) => HARMLESS_GLOBALS.has(name));

/**
 * Makes each checked class of the host's (`Worker`, `ShadowRealm`,
 * `WebSocket`, `Bun.SQL`) unreachable from its prototype: an instance's
 * `constructor` would otherwise be the real class, unchecked. Runs before
 * any package does.
 */
export const sealConstructors = (globals: Record<string, unknown>) => {
  const bun = globals.Bun as Record<string, unknown> | undefined;
  sealClasses([
    ...Object.entries(globals)
      .filter(([name]) => !HARMLESS_GLOBALS.has(name))
      .map(([, value]) => value),
    ...(bun === undefined
      ? []
      : Object.getOwnPropertyNames(bun)
          .filter((name) => !BUN_HARMLESS.has(name))
          .map((name) => Reflect.get(bun, name) as unknown)),
  ]);
};

/**
 * Seals each class among `values`: its prototype's `constructor` becomes a
 * function that throws, so an instance can't lead back to it unchecked, but
 * makes one, given no arguments, when `mayMake` says its caller may.
 */
export const sealClasses = (
  values: Iterable<unknown>,
  mayMake: () => boolean = () => false,
) => {
  for (const value of values) {
    const prototype = (value as { prototype?: unknown } | undefined)?.prototype;
    if (
      typeof value === "function" &&
      isObjectLike(prototype) &&
      Object.getOwnPropertyDescriptor(prototype, "constructor")?.value === value
    ) {
      sealedPrototype(prototype, value);
      Object.defineProperty(prototype, "constructor", {
        configurable: false,
        value: withBrands(sealedAs(value as Class, mayMake), value),
        writable: false,
      });
    }
  }
};

/**
 * `request`, whose address can't change once checked: its `path` is fixed,
 * and a request head that names another path or host (one set as `_header`,
 * which Bun sends as it is, or a `Host` header) is `unchecked`.
 */
const pinnedRequest = (
  request: unknown,
  options: Record<string, unknown>,
  unchecked: () => void,
) => {
  if (!isObjectLike(request)) {
    return request;
  }
  const path = (request as { path?: unknown }).path;
  Object.defineProperty(request, "path", {
    configurable: false,
    enumerable: true,
    value: path,
    writable: false,
  });
  const host = String(options.hostname ?? "").toLowerCase();
  const named = host.includes(":") ? `[${host}]` : host;
  const hosts =
    options.socketPath === undefined
      ? new Set([named, `${named}:${String(options.port)}`])
      : undefined;
  const checkHead = (value: unknown) => {
    // Bun sends any value as the head, so one not a string is unchecked.
    if (
      value !== undefined &&
      value !== null &&
      value !== "" &&
      (typeof value !== "string" || !isRequestHead(value, String(path), hosts))
    ) {
      try {
        unchecked();
      } catch (error) {
        // Refused: never sent, and nothing left open to hold the process.
        // No caller holds it, so its abort error is heard here.
        const refused = request as { destroy: AnyFunction; on: AnyFunction };
        refused.on("error", () => undefined);
        refused.destroy();
        throw error;
      }
    }
  };
  // Bun may have made the head already (from headers given as a list).
  let head: unknown = (request as { _header?: unknown })._header;
  checkHead(head);
  Object.defineProperty(request, "_header", {
    configurable: false,
    enumerable: true,
    get: () => head,
    set: (value: unknown) => {
      checkHead(value);
      head = value;
    },
  });
  return request;
};

/**
 * Whether `head` is one request's head, for `path`, with no `Host` header
 * but one of `hosts` (any, for a Unix socket's).
 */
const isRequestHead = (
  head: string,
  path: string,
  hosts: ReadonlySet<string> | undefined,
) => {
  const end = head.indexOf("\r\n\r\n");
  if (end === -1 || end !== head.length - 4) {
    return false;
  }
  const [line = "", ...fields] = head.slice(0, end).split("\r\n");
  const [, target] = /^[A-Za-z]+ (\S+) HTTP\/1\.[01]$/u.exec(line) ?? [];
  return (
    target === path &&
    fields.every(
      (field) =>
        !/^host\s*:/iu.test(field) ||
        hosts === undefined ||
        hosts.has(
          field
            .slice(field.indexOf(":") + 1)
            .trim()
            .toLowerCase(),
        ),
    )
  );
};

/** How the source of Node's own `send`, which a child's start sets, starts. */
const NODE_SEND = "function(message, handle, options, callback)";

/**
 * Makes each child process start once: an instance's `spawn` starts any
 * program it is given, and the checked calls that make one have started it.
 */
export const startOnce = (
  ChildProcess: { prototype: object },
  onSend: (send: unknown) => void,
) => {
  const prototype = ChildProcess.prototype as { spawn: AnyFunction };
  const start = prototype.spawn;
  const started = new WeakSet<object>();
  Object.defineProperty(prototype, "spawn", {
    configurable: false,
    // A method, as the original.
    value: {
      spawn(this: object, ...args: unknown[]) {
        if (started.has(this)) {
          throw new Error("sandbox: a child process starts once");
        }
        started.add(this);
        const before = Object.getOwnPropertyDescriptor(this, "send");
        const made: unknown = Reflect.apply(start, this, args);
        // A child with a channel gets its own `send` here: Bun's builtin
        // `#send` method, whose source no package can write (it calls
        // `@`-named intrinsics), or Node's, which its start sets on a child
        // that had none. A package's own function of that name is never one
        // the host calls through the membrane, so it changes nothing; a
        // setter or a getter run while the child starts can leave no other
        // host function here.
        const send = Object.getOwnPropertyDescriptor(this, "send");
        if (
          send !== undefined &&
          "value" in send &&
          typeof send.value === "function" &&
          (sourceOf(send.value).startsWith("#send(") ||
            (before === undefined &&
              sourceOf(send.value).startsWith(NODE_SEND)))
        ) {
          onSend(send.value);
        }
        return made;
      },
    }.spawn,
    writable: false,
  });
};

/**
 * Makes subscribing to a diagnostics channel check itself, before any
 * package runs: `onSubscribe` is called with what is subscribed to, first.
 * A channel's prototype is `Channel`'s until something subscribes, then
 * another's, so both are guarded; a tracing channel subscribes through its
 * channels.
 */
export const guardSubscriptions = (
  channels: { channel: (name: string) => object },
  onSubscribe: (name: string) => void,
) => {
  const probe = channels.channel("domicile-sandbox:probe") as {
    subscribe: (listener: AnyFunction) => void;
    unsubscribe: (listener: AnyFunction) => void;
  };
  const listener = () => undefined;
  /**
   * The channel a call checked already runs for: an idle channel's method
   * makes the channel active and calls the active one's, on the same channel.
   */
  let checking: unknown;
  const once = (
    name: string,
    original: AnyFunction,
    self: unknown,
    args: unknown[],
  ) => {
    if (checking !== undefined && checking === self) {
      return Reflect.apply(original, self, args);
    }
    onSubscribe(name);
    const outer = checking;
    checking = self;
    try {
      return Reflect.apply(original, self, args);
    } finally {
      checking = outer;
    }
  };
  const idle = Reflect.getPrototypeOf(probe);
  probe.subscribe(listener);
  const active = Reflect.getPrototypeOf(probe);
  probe.unsubscribe(listener);
  for (const prototype of new Set([idle, active])) {
    if (prototype === null) {
      continue;
    }
    for (const key of ["bindStore", "subscribe"]) {
      const original = Reflect.get(prototype, key) as AnyFunction;
      Object.defineProperty(prototype, key, {
        configurable: false,
        // Methods, as the originals.
        value: {
          bindStore(this: { name?: unknown }, ...args: unknown[]) {
            return once(
              `diagnostics_channel.channel(${String(this.name)}).bindStore`,
              original,
              this,
              args,
            );
          },
          subscribe(this: { name?: unknown }, ...args: unknown[]) {
            return once(
              `diagnostics_channel.channel(${String(this.name)}).subscribe`,
              original,
              this,
              args,
            );
          },
        }[key],
        writable: false,
      });
    }
  }
};

/**
 * What a sealed prototype's `constructor` is: named as the class, so an
 * instance shows as one.
 */
const sealedAs = (real: Class, mayMake: () => boolean) =>
  Object.defineProperty(
    // A function, not an arrow, so `new` reaches this too.
    function sealed(): object {
      if (mayMake()) {
        return new real();
      } else {
        throw new TypeError(
          "sandbox: use the class itself, not an instance's constructor",
        );
      }
    },
    "name",
    { value: real.name },
  );

/**
 * `sealed`, with the symbol-keyed flags `real` has, its own or its parent
 * classes': Node tells an event target by its constructor's
 * (`instance.constructor[kIsEventTarget]`). Only plain values: no function
 * or object of the class's reaches a compartment through them.
 */
const withBrands = (sealed: object, real: object) => {
  for (
    let owner: object | null = real;
    owner !== null && owner !== Function.prototype;
    owner = Object.getPrototypeOf(owner) as object | null
  ) {
    for (const key of Object.getOwnPropertySymbols(owner)) {
      const descriptor = Object.getOwnPropertyDescriptor(owner, key);
      if (
        !Object.hasOwn(sealed, key) &&
        descriptor !== undefined &&
        "value" in descriptor &&
        !isObjectLike(descriptor.value) &&
        typeof descriptor.value !== "function"
      ) {
        Object.defineProperty(sealed, key, {
          configurable: false,
          value: descriptor.value,
          writable: false,
        });
      }
    }
  }
  return sealed;
};

/** What a compartment's endowments need from the sandbox. */
export type Host = {
  /** The host's globals, past the language's. */
  readonly globals: Record<string, unknown>;
  /** The real `process.env`. */
  readonly env: Record<string, string | undefined>;
  /** `PATH` as it was when the sandbox started, before any package ran. */
  readonly path: string | undefined;
  /** The built-in module `name`, as the compartment's `import` gets it. */
  readonly builtin: (name: string) => unknown;
  /** Makes one of the sandbox's own objects, which checks its own uses, pass the membrane as it is. */
  readonly asItIs: <T>(value: T) => T;
  /** A host object every compartment shares, named `name`, as the membrane passes it. */
  readonly shared: (value: unknown, name: string) => unknown;
  /** Makes the host function `fn` one that only reads what it's given (it formats it), so it gets a compartment's objects as they are. */
  readonly reads: <T>(fn: T, options?: number) => T;
  /** A promise the host reports as rejected and not handled, as a compartment's listener for that gets it. */
  readonly rejected: (promise: unknown) => unknown;
  /** A rejection's reason the engine hands a compartment's listener, as the membrane can hand it on (`Membrane#fromEngine`). */
  readonly fromEngine: (value: unknown) => unknown;
  /**
   * `http`'s and `https`'s `Agent` and `globalAgent` (by protocol, `http:`),
   * as they were before any package ran and could replace them.
   */
  readonly agents: Readonly<Record<string, HttpAgents>>;
  /** `process`'s own `off` and `removeListener`, as they were before any package ran. */
  readonly processRemovers: ReadonlySet<unknown>;
  /** Whether a use the policy doesn't grant is refused, not only reported. */
  readonly refuses: boolean;
  /** `fs` and `fs/promises` as every compartment without `native` gets them (`fileModules`). */
  readonly files: FileModules;
};

/** `fs` and `fs/promises`, as compartments get them. */
export type FileModules = { readonly fs: object; readonly promises: object };

/**
 * `fs` and `fs/promises` as compartments get them, one each for all: each
 * file a member reads or writes by name is pinned, and one under `/proc`,
 * which holds the process's memory and every variable, is checked as
 * `native` by `check`, for whoever's code makes the call. Members that reach
 * no file's content by name are as they are, but those that take a
 * descriptor refuse one a pin holds; any other is checked as `native`. The
 * membrane hands these in place of the real modules, however a compartment
 * reaches them (a stream's own `fs`).
 */
export const fileModules = (
  real: { readonly fs: object; readonly promises: object },
  check: Check,
): FileModules => {
  const pin = filePinner((path) => check({ kind: "native", name: path }));
  const modules: { fs: object; promises: object } = { fs: {}, promises: {} };
  const made = (name: string, module: object, promises: boolean): object => {
    const seen: object = view(module, (key, value, raw) => {
      if (typeof key === "symbol") {
        return guarded(value, check, { kind: "native", name });
      } else if (!Object.hasOwn(module, key)) {
        // The language's own (`constructor`), as the membrane hands them.
        return raw;
      } else if (key === "promises") {
        return modules.promises;
      } else if (key === "default" && raw === module) {
        return seen;
      } else if (FILE_DESCRIPTORS.has(key) && typeof raw === "function") {
        return view(value, (_key, inner) => inner, {
          run: (args) => {
            if (isPinned(args[0])) {
              throw badDescriptor();
            }
            return Reflect.apply(raw as AnyFunction, undefined, args);
          },
        });
      } else if (HARMLESS_FS.has(key)) {
        return value;
      } else if (pinsFiles(key) && typeof raw === "function") {
        return view(value, (_key, inner) => inner, {
          run: (args, newTarget) =>
            fileCall(
              pin,
              key,
              raw as AnyFunction,
              modules.fs,
              args,
              promises,
              newTarget,
            ),
        });
      }
      return guarded(value, check, { kind: "native", name: `${name}.${key}` });
    });
    return seen;
  };
  modules.fs = made("node:fs", real.fs, false);
  modules.promises = made("node:fs/promises", real.promises, true);
  return modules;
};

/**
 * `text`'s start as the URL parser reads it: past leading controls and
 * spaces, with no tabs or newlines.
 */
const asUrlParserReads = (text: string) => {
  const stripped = text.replace(/[\t\n\r]/gu, "");
  let start = 0;
  while (start < stripped.length && stripped.charCodeAt(start) <= 0x20) {
    start += 1;
  }
  return stripped.slice(start);
};

/** The statuses `fetch` follows to the `Location` they name. */
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** The schemes a URL API reaches as written. */
const URL_PROTOCOLS = new Set([
  "blob:",
  "data:",
  "file:",
  "http:",
  "https:",
  "s3:",
  "ws:",
  "wss:",
]);

/** A proxy's schemes, which name the address it reaches. */
const PROXY_PROTOCOLS = new Set(["http:", "https:"]);

/** What `fetch` and `WebSocket` read of their options, inherited too. */
const FETCH_OPTIONS = [
  "body",
  "cache",
  "credentials",
  "decompress",
  "duplex",
  "headers",
  "integrity",
  "keepalive",
  "method",
  "mode",
  "protocols",
  "proxy",
  "redirect",
  "referrer",
  "referrerPolicy",
  "s3",
  "signal",
  "timeout",
  "tls",
  "unix",
  "verbose",
];

/** Headers `fetch` doesn't send on to another origin. */
const CREDENTIAL_HEADERS = ["authorization", "cookie", "proxy-authorization"];

/** Headers about a body, which `fetch` drops when a redirect drops it. */
const BODY_HEADERS = [
  "content-encoding",
  "content-language",
  "content-length",
  "content-location",
  "content-type",
];

/** The schemes `fetch` follows a redirect to. */
const WEB_PROTOCOLS = new Set(["http:", "https:"]);

/** Whether `fetch` can send `body` again: one held whole, not a stream. */
const replayable = (body: unknown) =>
  body == null ||
  typeof body === "string" ||
  ArrayBuffer.isView(body) ||
  body instanceof ArrayBuffer ||
  body instanceof Blob ||
  body instanceof FormData ||
  body instanceof URLSearchParams;

/** How many redirects `fetch` follows. */
const MAX_REDIRECTS = 20;

/** A module's `Agent` class and the agent its requests use by default. */
export type HttpAgents = {
  readonly Agent: new () => object;
  readonly globalAgent: object;
};

/** The port a request with none reaches, by protocol. */
const DEFAULT_PORTS: Readonly<Record<string, number>> = {
  "http:": 80,
  "https:": 443,
};

/** Built-in modules that reach nothing a policy names. */
const HARMLESS_MODULES = new Set(HARMLESS_BUILTINS);

/** Built-in modules that reach the network. */
const NETWORK_MODULES = new Set(NETWORK_BUILTINS);

/** `child_process`'s functions whose first argument is the program. */
const SPAWNS = new Set(["execFile", "execFileSync", "spawn", "spawnSync"]);

/** Modules that start programs or threads, which the gate files as `programs`. */
const PROGRAM_MODULES = new Set(["child_process", "cluster", "worker_threads"]);

/**
 * The list a use of a module neither harmless nor one the sandbox reads
 * apart is filed under, as the gate files its import.
 */
const moduleKind = (bare: string): Use["kind"] => {
  if (NETWORK_MODULES.has(bare)) {
    return "network";
  }
  return PROGRAM_MODULES.has(bare) ? "programs" : builtinCodeList(bare);
};

/** `child_process`'s functions whose first argument is a shell command. */
const SHELL_COMMANDS = new Set(["exec", "execSync"]);

/** The `http` and `https` functions that make a request, from a URL or options. */
const REQUESTS = new Set(["get", "request"]);

/**
 * Builds what one compartment gets in place of the host's powers, each
 * checked against its grants.
 */
/** Every compartment's `process` listener made of a function (`#ownListener`). */
const ownListeners = new WeakMap<object, AnyFunction[]>();

/** `method`, one of `process`'s own listener methods, called on the real `process`. */
const onProcess = (method: unknown, real: object, args: unknown[]): unknown =>
  Reflect.apply(method as AnyFunction, real, args);

/** The function each `#ownListener` listener was made of. */
const listenerOf = new WeakMap<object, unknown>();

/** The listener a wrapper of `#ownListener` runs, or `value` as it is. */
const ownedBy = (value: unknown): unknown =>
  isObjectLike(value) && listenerOf.has(value) ? listenerOf.get(value) : value;

/**
 * `listener` as it was added, for a `process` listener `#ownListener` made
 * (also inside a `once` wrapper): never the wrapper, which runs it as the
 * file that added it.
 */
const addedListener = (listener: unknown): unknown => {
  if (!isObjectLike(listener)) {
    return listener;
  }
  if (listenerOf.has(listener)) {
    return listenerOf.get(listener);
  }
  const wrapped: unknown = Reflect.get(listener, "listener");
  return isObjectLike(wrapped) && listenerOf.has(wrapped)
    ? listenerOf.get(wrapped)
    : listener;
};

export class Endowments {
  readonly #allows: Allows;
  readonly #check: Check;
  readonly #host: Host;
  #bun: object | undefined;
  /** The target of the compartment's global object's event methods. */
  #events: EventTarget | undefined;
  #env: object | undefined;
  #process: object | undefined;

  constructor(check: Check, allows: Allows, host: Host) {
    this.#allows = allows;
    this.#check = check;
    this.#host = host;
  }

  /**
   * The host's globals: those that reach nothing as they are, the ones a
   * policy names checked, the global object's event methods on an object of
   * the compartment's own, and any other checked as `eval`.
   */
  globals(): Record<string, unknown> {
    return Object.fromEntries(
      this.globalNames().map((name) => [name, this.global(name)]),
    );
  }

  /** The names of {@link globals}, the same for every compartment. */
  globalNames(): readonly string[] {
    return [...hostGlobalsOf(this.#host.globals).keys()];
  }

  /**
   * The global `name` of {@link globals}, made when asked: most of a
   * compartment's go unread, and making each a view or a check costs every
   * compartment.
   */
  global(name: string): unknown {
    const host = hostGlobalsOf(this.#host.globals);
    if (!host.has(name)) {
      throw new Error(`sandbox: ${name} is no global of the host's`);
    }
    switch (name) {
      case "Bun":
        return this.bun();
      case "fetch":
        return this.#fetch(host.get("fetch"), "fetch");
      case "process":
        return this.process();
      case "EventSource":
        return rewritten(host.get("EventSource"), (args) => {
          // It follows redirects itself, so its first address isn't its last.
          this.#check({ kind: "network", name: "EventSource" });
          this.#check({ kind: "endpoint", name: COMPUTED });
          return [...args];
        });
      case "WebSocket":
        return rewritten(host.get("WebSocket"), (args) =>
          this.#urlArgs(args, "WebSocket"),
        );
      case "Worker":
        return rewritten(host.get("Worker"), (args) =>
          this.#workerArgs(args, "Worker"),
        );
      case "addEventListener":
      case "dispatchEvent":
      case "removeEventListener":
        this.#events ??= new EventTarget();
        return Reflect.apply(UNBOUND_BIND, this.#events[name], [this.#events]);
      default: {
        const value = host.get(name);
        return HARMLESS_GLOBALS.has(name)
          ? value
          : guarded(value, this.#check, { kind: "eval", name });
      }
    }
  }

  /** `process`, with its environment checked and what loads native code. */
  process(): object {
    this.#process ??= this.#makeProcess();
    return this.#process;
  }

  #makeProcess(): object {
    const real = this.#host.globals.process as Record<string, unknown>;
    const env = this.env();
    const check = this.#check;
    return view(real, (name, value, raw) => {
      if (typeof name === "symbol") {
        // A member no rule reads: the raw process, as the gate files it.
        return guarded(value, check, { kind: "native", name: "process" });
      }
      switch (name) {
        case "env":
          return env;
        case "mainModule":
          // A loader handed on.
          return guarded(value, check, {
            kind: "exposesHost",
            name: `process.${name}`,
          });
        case "execve":
          // The program takes the process's place, with every variable
          // unless it is given an environment.
          return guarded(
            guarded(value, check, { kind: "programs", name: COMPUTED }),
            check,
            { kind: "env", name: COMPUTED },
          );
        case "getBuiltinModule":
          // As the compartment's own `import` gets the module.
          return (id: unknown) =>
            (value as AnyFunction).call(real, id) === undefined
              ? undefined
              : this.#host.builtin(String(id));
        case "loadEnvFile":
          // Sets variables from a file, any of them one that runs code in
          // each program started after (`LOADER_VARIABLE`).
          return guarded(
            guarded(value, check, { kind: "programs", name: COMPUTED }),
            check,
            { kind: "env", name: COMPUTED },
          );
        case "report": {
          // Reports hold every variable. Refused, it reads as unset, as a
          // variable does: a native binding's loader then tells musl from
          // glibc another way.
          const every: Use = { kind: "env", name: COMPUTED };
          if (this.#host.refuses && !this.#allows(every)) {
            check(every, true);
            return undefined;
          }
          return guarded(value, check, every);
        }
        case "listeners":
        case "rawListeners":
          // As they were added (`addedListener`).
          return (event: unknown) =>
            (onProcess(value, real, [event]) as unknown[]).map(addedListener);
        case "addListener":
        case "on":
        case "once":
        case "prependListener":
        case "prependOnceListener":
        case "off":
        case "removeListener":
          // Only `process`'s own removers remove each form: one a package
          // put in their place is called as any other listener method.
          return this.#listenerMethod(
            real,
            value as AnyFunction,
            this.#host.processRemovers.has(raw),
          );
        default:
          // A member no review cleared is `native`, as the gate files it:
          // `kill` and `_kill` signal any process the user owns,
          // `_debugProcess` opens another's inspector, `binding` and `dlopen`
          // load native code.
          return HARMLESS_MEMBER.has(name)
            ? value
            : guarded(value, check, {
                kind: "native",
                name: `process.${name}`,
              });
      }
    });
  }

  readonly #listenerMethods = new WeakMap<AnyFunction, AnyFunction>();

  /**
   * `method`, adding or removing a listener on the real `process`. Each
   * listener is the compartment's own (`#ownListener`), so its `this` is the
   * compartment's `process`. A remover removes each compartment's form of it,
   * as one another file added is removed in plain Bun; the membrane hands it
   * each form it gave of the listener too (`removesListeners`).
   */
  #listenerMethod(
    real: object,
    method: AnyFunction,
    removes: boolean,
  ): AnyFunction {
    const known = this.#listenerMethods.get(method);
    if (known !== undefined) {
      return known;
    }
    const made = (event: unknown, listener: unknown, ...rest: unknown[]) => {
      let forms: unknown[] = [listener];
      if (typeof listener === "function") {
        forms = removes
          ? [listener, ...(ownListeners.get(listener) ?? [])]
          : [
              this.#ownListener(
                listener,
                event === "unhandledRejection" || event === "rejectionHandled",
              ),
            ];
      }
      for (const form of forms) {
        onProcess(method, real, [event, form, ...rest]);
      }
      return this.process();
    };
    if (removes) {
      removesListeners(made);
    }
    this.#listenerMethods.set(method, made);
    return made;
  }

  readonly #listeners = new WeakMap<object, AnyFunction>();
  readonly #rejectionListeners = new WeakMap<object, AnyFunction>();

  /**
   * `listener`, called with the compartment's `process` as `this`: one per
   * listener, so removing it finds it. One for a rejection not handled gets
   * the promise as `Host.rejected` gives it, so its own promise of it, not
   * handled either, isn't reported to it again, and again.
   */
  #ownListener(listener: unknown, rejection: boolean): unknown {
    if (typeof listener !== "function") {
      return listener;
    }
    const listeners = rejection ? this.#rejectionListeners : this.#listeners;
    const known = listeners.get(listener);
    if (known !== undefined) {
      return known;
    }
    const own = rejection
      ? (reason: unknown, promise: unknown, ...rest: unknown[]) =>
          Reflect.apply(listener, this.process(), [
            this.#host.fromEngine(reason),
            this.#host.rejected(promise),
            ...rest.map(ownedBy),
          ])
      : (...args: unknown[]) =>
          // `newListener` and `removeListener` name the listener as stored:
          // another file's wrapper, which runs as that file.
          Reflect.apply(listener, this.process(), args.map(ownedBy));
    listeners.set(listener, own);
    let forms = ownListeners.get(listener);
    if (forms === undefined) {
      forms = [];
      ownListeners.set(listener, forms);
    }
    forms.push(own);
    listenerOf.set(own, listener);
    return own;
  }

  /** `Bun`, with what starts programs, reaches the network or runs code checked. */
  bun(): object {
    this.#bun ??= this.#makeBun();
    return this.#bun;
  }

  #makeBun(): object {
    const real = this.#host.globals.Bun as Record<string, unknown>;
    const env = this.env();
    const check = this.#check;
    return view(real, (name, value) => {
      if (typeof name === "symbol") {
        return guarded(value, check, { kind: "native", name: "Bun" });
      } else if (name === "env") {
        return env;
      } else if (name === "spawn" || name === "spawnSync") {
        return rewritten(value, (args) => this.#bunSpawnArgs(args));
      } else if (name === "$") {
        return this.#shell(value);
      } else if (name === "fetch") {
        return this.#fetch(value, "Bun.fetch");
      } else if (name === "inspect") {
        // `Bun.inspect(value, options)`.
        return this.#host.reads(value, 1);
      } else if (name === "file") {
        return rewritten(value, ([path, options, ...rest]) => [
          this.#fileTarget(path, options, "Bun.file"),
          isObjectLike(options) ? { ...options } : options,
          ...rest,
        ]);
      } else if (name === "write") {
        return rewritten(value, ([destination, ...rest]) => [
          this.#fileTarget(destination, undefined, "Bun.write"),
          ...rest,
        ]);
      } else if (name === "openInEditor") {
        // The editor inherits every variable.
        return guarded(
          guarded(value, check, { kind: "programs", name: COMPUTED }),
          check,
          { kind: "env", name: COMPUTED },
        );
      } else if (BUN_ENV_CLIENTS.has(name)) {
        // Reads its address and credentials from the environment itself.
        return guarded(
          value,
          (use) => {
            check(use);
            check({ kind: "env", name: COMPUTED });
          },
          { kind: "network", name: `Bun.${name}` },
        );
      } else if (BUN_NETWORK.has(name)) {
        return guarded(value, check, { kind: "network", name: `Bun.${name}` });
      } else if (BUN_HARMLESS.has(name)) {
        return value;
      } else {
        return guarded(value, check, {
          kind: bunMemberCodeList(name),
          name: `Bun.${name}`,
        });
      }
    });
  }

  /** `process.env` and `Bun.env`, one object as in Bun. */
  env(): object {
    this.#env ??= this.#host.asItIs(
      checkedEnv(this.#host.env, this.#check, this.#allows, this.#host.refuses),
    );
    return this.#env;
  }

  /**
   * The built-in module `name` (`node:fs`, `bun`) as one compartment gets it:
   * `real`, its namespace, with each use a policy names checked.
   *
   * - One that reaches nothing a policy names is as it is.
   * - `process` and `bun` are the compartment's own `process` and `Bun`.
   * - `child_process`'s calls check the program they start.
   * - `http`'s and `https`'s requests check the address they reach.
   * - `module`'s `createRequire` makes the compartment's own `require`, which
   *   loads what the graph holds in its compartments; its lists of built-in
   *   modules are as they are.
   * - Any other module's members are checked when used: a network module's as
   *   `network`, and the rest's as `eval`, since each runs native code, loads
   *   any file or runs code from a string, or no review cleared it. One whose
   *   kind the compartment is granted is as it is.
   */
  builtin(
    name: string,
    real: unknown,
    requireFrom: (from: string) => unknown,
  ): unknown {
    const check = this.#check;
    const bare = name.replace(/^node:/u, "");
    if (bare === "async_hooks" || bare === "diagnostics_channel") {
      return this.#broadcasts(bare, real);
    } else if (
      (bare === "fs" || bare === "fs/promises") &&
      !this.#allows({ kind: "native", name: COMPUTED })
    ) {
      return bare === "fs" ? this.#host.files.fs : this.#host.files.promises;
    } else if (NATIVE_MEMBERS.has(bare)) {
      return nativeMembers(bare, real, check);
    } else if (HARMLESS_MODULES.has(bare)) {
      return real;
    } else if (bare === "process") {
      return this.process();
    } else if (bare === "bun") {
      return this.bun();
    }
    const kind = moduleKind(bare);
    // Programs by any name, as the gate files a module starting them.
    const use = { kind, name: kind === "programs" ? COMPUTED : name } as Use;
    const granted = this.#allows(use);
    const requests = bare === "http" || bare === "https";
    if (granted && !PROGRAM_MODULES.has(bare) && !requests) {
      // Granted, so as it is: an Electron app's main, say, gets `module` whole.
      return real;
    } else {
      return view(
        real,
        (key, value) => {
          // A symbol's member is internal: checked as the module's kind.
          const member = typeof key === "symbol" ? "" : key;
          if (typeof key === "symbol") {
            return guarded(value, check, use);
          } else if (bare === "child_process" && SPAWNS.has(member)) {
            return rewritten(value, (args) =>
              this.#spawnArgs(args, member.startsWith("spawn")),
            );
          } else if (bare === "child_process" && SHELL_COMMANDS.has(member)) {
            return rewritten(value, (args) => this.#execArgs(args));
          } else if (bare === "worker_threads" && member === "Worker") {
            return rewritten(value, (args) =>
              this.#workerArgs(args, `${name}.Worker`),
            );
          } else if (bare === "child_process" || bare === "cluster") {
            // `fork` and the like: a child that may inherit every variable.
            return guarded(
              guarded(value, check, { kind: "programs", name: COMPUTED }),
              check,
              { kind: "env", name: COMPUTED },
            );
          } else if (requests && REQUESTS.has(member)) {
            return view(value, (_key, inner) => inner, {
              run: (args) => {
                const checked = this.#requestArgs(
                  args,
                  `${bare}:`,
                  `${name}.${member}`,
                );
                // `get` sends as it returns: made by `request` and ended once
                // its head is checked, so a refused one is never sent.
                const request = pinnedRequest(
                  Reflect.apply(
                    member === "get"
                      ? (real as { request: AnyFunction }).request
                      : (value as AnyFunction),
                    undefined,
                    checked,
                  ),
                  checked[0] as Record<string, unknown>,
                  () => check({ kind: "endpoint", name: COMPUTED }),
                );
                if (member === "get") {
                  (request as { end: AnyFunction }).end();
                }
                return request;
              },
            });
          } else if (requests && member === "ClientRequest") {
            return guarded(value, check, { kind: "endpoint", name: COMPUTED });
          } else if (granted) {
            return value;
          } else if (
            bare === "module" &&
            (member === "builtinModules" || member === "isBuiltin")
          ) {
            return value;
          } else if (bare === "module" && member === "createRequire") {
            // The compartment's own `require`, from the file `from` names.
            // A URL by its text: the host's `URL` reaches it wrapped.
            return this.#host.asItIs((from: unknown) => {
              const text = String(from);
              return requireFrom(
                /^file:/u.test(text) ? fileURLToPath(text) : text,
              );
            });
          } else {
            return guarded(
              value,
              check,
              kind === "programs"
                ? use
                : ({ kind, name: `${name}.${member}` } as Use),
            );
          }
        },
        { onCall: () => check(use) },
      );
    }
  }

  /**
   * A `Worker`'s arguments, checked: `programs` `{}`, `env` `{}` (its
   * `process.env` copies every variable) and `eval` named `label`, since a
   * worker runs outside the sandbox, whatever file it starts. Both the global
   * `Worker` (Bun's) and `node:worker_threads`' reach it.
   */
  #workerArgs(args: readonly unknown[], label: string): unknown[] {
    this.#check({ kind: "programs", name: COMPUTED });
    this.#check({ kind: "env", name: COMPUTED });
    this.#check({ kind: "eval", name: label });
    return [...args];
  }

  /**
   * `async_hooks` and `diagnostics_channel`, whose broadcasts hand each
   * listener every compartment's objects: an async hook each one's async
   * resources (its sockets and requests), and Bun's own channels each `http`
   * request. So `createHook` and `executionAsyncResource` are `eval`, as is
   * subscribing (the channels' own `subscribe` and `bindStore` check
   * themselves: see `guardSubscriptions`); a channel, which every compartment
   * naming it shares, is a shared host object. `AsyncLocalStorage`,
   * `AsyncResource` and publishing to a channel are as they are.
   */
  #broadcasts(bare: string, real: unknown): unknown {
    const check = this.#check;
    return view(real, (key, value) => {
      if (typeof key === "symbol") {
        return value;
      }
      switch (`${bare}.${key}`) {
        case "async_hooks.createHook":
        case "async_hooks.executionAsyncResource":
        // A new channel takes its name's place, cutting the subscribers off.
        case "diagnostics_channel.Channel":
        case "diagnostics_channel.subscribe":
          return guarded(value, check, {
            kind: "eval",
            name: `${bare}.${key}`,
          });
        case "diagnostics_channel.channel":
        case "diagnostics_channel.tracingChannel":
          return view(value, (_key, inner) => inner, {
            run: (args) =>
              this.#host.shared(
                Reflect.apply(value as AnyFunction, real, args),
                `${bare}.${key}(${String(args[0])})`,
              ),
          });
        default:
          return value;
      }
    });
  }

  /**
   * Checks starting `program`, a name or a path, and gives what to start in
   * its place: a name's file on the host's PATH as it was when the sandbox
   * started, so neither a PATH a package set nor a working directory can
   * swap it. A name the host's PATH doesn't hold is `{}`.
   */
  #program(program: unknown): unknown {
    if (typeof program !== "string") {
      this.#check({ kind: "programs", name: COMPUTED });
      return program;
    }
    this.#check({ kind: "programs", name: program });
    if (program.includes("/")) {
      return program;
    }
    const found = which(program, this.#host.path ?? "");
    if (found === null) {
      this.#check({ kind: "programs", name: COMPUTED });
      return program;
    } else {
      return found;
    }
  }

  /**
   * A child's environment, copied; one that makes the program run code it
   * names or holds (`runsCode`) runs any code, so it is `{}`, and one that
   * sets a proxy (`PROXY_VARIABLE`) reaches any address. None
   * given, the child inherits every variable, so it reads each: `env` `{}`.
   * A copy of the compartment's own `process.env` holds only those it may
   * read.
   */
  #childEnv(env: unknown): unknown {
    // `child_process` takes `env || process.env`.
    if (!env) {
      this.#check({ kind: "env", name: COMPUTED });
      return env;
    }
    if (!isObjectLike(env)) {
      return env;
    }
    const copy: Record<string, unknown> = { ...env };
    const names = Object.keys(copy).map(seenName);
    if (names.some(runsCode)) {
      this.#check({ kind: "programs", name: COMPUTED });
    }
    // As setting one here: the program sends every request through it. One
    // passed through unchanged from the host's own environment (the proxy the
    // user set, which the host already reaches) adds no reach.
    if (Object.keys(copy).some((key) => this.#introducesProxy(copy, key))) {
      this.#check({ kind: "endpoint", name: COMPUTED });
    }
    return copy;
  }

  /**
   * Whether `env[key]` gives a child a proxy the host's own environment doesn't
   * already hold. A proxy variable the user set and the host already reaches,
   * passed through unchanged, adds no reach; a value the key itself carries
   * (`HTTPS_PROXY=…`, which the child reads as the variable's value) is never a
   * clean pass-through.
   */
  #introducesProxy(env: Record<string, unknown>, key: string): boolean {
    const name = seenName(key);
    return (
      PROXY_VARIABLE.test(name) &&
      (key !== name || env[key] !== this.#host.env[name])
    );
  }

  /** `Bun.spawn(argv, options)` or `Bun.spawn({ cmd, … })`, checked. */
  #bunSpawnArgs(args: readonly unknown[]): unknown[] {
    const [first, second, ...rest] = args;
    if (Array.isArray(first)) {
      const options: Record<string, unknown> = isObjectLike(second)
        ? { ...second }
        : {};
      const argv = this.#argv(Array.from(first as unknown[]), options);
      return [argv, options, ...rest];
    } else if (isObjectLike(first)) {
      const options: Record<string, unknown> = { ...first };
      if (Array.isArray(options.cmd)) {
        options.cmd = this.#argv(Array.from(options.cmd as unknown[]), options);
      } else {
        this.#program(undefined);
        options.env = this.#childEnv(options.env);
      }
      return [options, second, ...rest];
    } else {
      this.#check({ kind: "programs", name: COMPUTED });
      this.#check({ kind: "env", name: COMPUTED });
      return [...args];
    }
  }

  /** `argv` with its program checked and pinned, and `options`' set to match. */
  #argv(argv: unknown[], options: Record<string, unknown>): unknown[] {
    const [program, ...rest] = argv;
    const path = this.#program(program);
    options.env = this.#childEnv(options.env);
    if (path !== program) {
      // The program sees the name it was started by.
      options.argv0 ??= program;
    }
    return [path, ...rest];
  }

  /**
   * `child_process`'s `spawn(file, args?, options?, …)` and `execFile`,
   * checked. With `shell`, the file and its arguments are a shell command.
   */
  #spawnArgs(args: readonly unknown[], spawns: boolean): unknown[] {
    const [file, ...rest] = args;
    if (rest[0] == null && rest.length > 1) {
      // No arguments, as Node takes `null`.
      rest.shift();
    }
    const list = Array.isArray(rest[0])
      ? Array.from(rest.shift() as unknown[])
      : [];
    const options: Record<string, unknown> =
      isObjectLike(rest[0]) && typeof rest[0] !== "function"
        ? { ...(rest.shift() as object) }
        : {};
    options.env = this.#childEnv(options.env);
    if (options.shell) {
      // As Node runs it: the file and its arguments, joined, in a shell.
      return [
        this.#command([file, ...list].join(" "), options.shell),
        [],
        options,
        ...rest,
      ];
    } else {
      const path = this.#program(file);
      if (spawns && path !== file) {
        options.argv0 ??= file;
      }
      return [path, list, options, ...rest];
    }
  }

  /** `exec(command, options?, …)`, checked. */
  #execArgs(args: readonly unknown[]): unknown[] {
    const [command, ...rest] = args;
    const options: Record<string, unknown> =
      isObjectLike(rest[0]) && typeof rest[0] !== "function"
        ? { ...(rest.shift() as object) }
        : {};
    options.env = this.#childEnv(options.env);
    return [this.#command(command, options.shell ?? true), options, ...rest];
  }

  /**
   * A shell command, checked as the program it starts, with that program's
   * path pinned; one a shell of the caller's own (`shell: "/path"`) runs
   * starts any program.
   */
  #command(command: unknown, shell: unknown): unknown {
    if (typeof shell === "string") {
      this.#check({ kind: "programs", name: COMPUTED });
      return command;
    }
    const program = commandProgram(command);
    if (program === COMPUTED) {
      this.#check({ kind: "programs", name: COMPUTED });
      return command;
    }
    const path = this.#program(program);
    return typeof path === "string" && WORD.test(path)
      ? withProgramPath(command as string, program, path)
      : command;
  }

  /**
   * `Bun.$`, checking each command's program: a template whose text is words
   * alone, and whose values are strings, numbers or lists of them (each
   * escaped as one word), starts its first word; any other starts `{}`.
   * Members that change every command's environment check each variable
   * they set.
   */
  #shell(real: unknown): unknown {
    if (typeof real !== "function") {
      return real;
    }
    const check = this.#check;
    const shellView = (promise: unknown): unknown => {
      if (!isObjectLike(promise)) {
        return promise;
      }
      const seen: object = view(promise, (key, value) => {
        if (typeof key === "symbol") {
          return guarded(value, check, { kind: "programs", name: COMPUTED });
        } else if (key === "env") {
          // This command's environment.
          return (env: unknown) =>
            Reflect.apply(value as AnyFunction, seen, [this.#childEnv(env)]);
        } else {
          return value;
        }
      });
      return seen;
    };
    const run = (args: readonly unknown[]) => {
      // A command's environment is set after it is made (`.env`, `$.env`),
      // so each is taken to read every variable: `Bun.$` needs `env` `{}`.
      check({ kind: "env", name: COMPUTED });
      const [strings, ...values] = args;
      const texts = Array.isArray(strings)
        ? Array.from(strings as unknown[])
        : [];
      const raw = (strings as { readonly raw?: unknown } | undefined)?.raw;
      const raws = Array.isArray(raw) ? Array.from(raw as unknown[]) : texts;
      const plain = (value: unknown) =>
        typeof value === "string" || typeof value === "number";
      const words =
        texts.length > 0 &&
        [...texts, ...raws].every(
          (text) => typeof text === "string" && WORDS.test(text),
        ) &&
        values.every(
          (value) =>
            plain(value) || (Array.isArray(value) && value.every(plain)),
        );
      const [, program, after] =
        (words && /^ *([\w@%+:,./-]+)( |$)/u.exec(texts[0] as string)) || [];
      if (
        program === undefined ||
        (after === "" && values.length > 0) ||
        program.includes("=") ||
        SHELLS.has(program)
      ) {
        check({ kind: "programs", name: COMPUTED });
        return shellView(
          Reflect.apply(real as AnyFunction, undefined, [
            Object.assign(texts, { raw: raws }),
            ...values,
          ]),
        );
      }
      const path = this.#program(program);
      const pinned =
        typeof path === "string" && WORD.test(path) ? path : program;
      return shellView(
        Reflect.apply(real as AnyFunction, undefined, [
          Object.assign(
            texts.map((text, index) =>
              index === 0
                ? withProgramPath(text as string, program, pinned)
                : text,
            ),
            {
              raw: raws.map((text, index) =>
                index === 0
                  ? withProgramPath(text as string, program, pinned)
                  : text,
              ),
            },
          ),
          ...values,
        ]),
      );
    };
    // `$` itself and what it returns hold their environment and working
    // directory under symbols: a view refuses replacing them, and its setters
    // check what they set.
    const seen: object = view(
      real,
      (key, value) => {
        switch (key) {
          case "env":
            // Every command's environment, so each variable is set as one.
            return (env: unknown) => {
              const copy = this.#childEnv(env);
              for (const name of isObjectLike(copy) ? Object.keys(copy) : []) {
                check({ kind: "env", name });
              }
              (value as AnyFunction).call(real, copy);
              return seen;
            };
          case "cwd":
          case "nothrow":
          case "throws":
            return (...args: unknown[]) => {
              (value as AnyFunction).apply(real, args);
              return seen;
            };
          case "ShellError":
          case "braces":
          case "escape":
          case "length":
          case "name":
            return value;
          default:
            // `Shell` and the like: a `$` of its own, unchecked.
            return guarded(
              guarded(value, check, { kind: "programs", name: COMPUTED }),
              check,
              { kind: "env", name: COMPUTED },
            );
        }
      },
      { run },
    );
    return seen;
  }

  /**
   * `fetch` (or `Bun.fetch`), checking the address each request reaches, a
   * proxy's and a Unix socket's too; `preconnect` checks its address.
   */
  #fetch(real: unknown, name: string): unknown {
    if (typeof real !== "function") {
      return real;
    }
    return view(
      real,
      (key, value) =>
        key === "preconnect"
          ? rewritten(value, (args) =>
              this.#urlArgs(args, `${name}.preconnect`),
            )
          : value,
      {
        run: (args) =>
          this.#following(real as AnyFunction, this.#urlArgs(args, name)),
      },
    );
  }

  /**
   * `fetch(...args)`, following redirects itself, as `fetch` would, so each
   * address one leads to is checked first.
   */
  async #following(fetch: AnyFunction, args: unknown[]): Promise<unknown> {
    const [input, init, ...rest] = args;
    const options: Record<string, unknown> =
      isObjectLike(init) && !Array.isArray(init) ? { ...init } : {};
    const request = input instanceof Request ? input : undefined;
    const mode = options.redirect ?? request?.redirect ?? "follow";
    if (mode !== "follow") {
      // "manual", "error", or one `fetch` refuses.
      return Reflect.apply(fetch, undefined, [input, options, ...rest]);
    }
    let url = request === undefined ? String(input) : REQUEST_URL.call(request);
    let method = String(options.method ?? request?.method ?? "GET");
    let next: unknown = input;
    for (let hop = 0; ; hop += 1) {
      // A body a redirect may send again: a Request's, kept by a clone.
      const spare =
        next instanceof Request && next.body !== null ? next.clone() : next;
      const response = (await Reflect.apply(fetch, undefined, [
        next,
        { ...options, method, redirect: "manual" },
        ...rest,
      ])) as Response;
      const location = REDIRECTS.has(response.status)
        ? response.headers.get("location")
        : null;
      if (location === null) {
        if (spare !== next) {
          await (spare as Request).body?.cancel();
        }
        if (hop > 0) {
          // As `fetch`'s own: where it ended, and that it was redirected.
          Object.defineProperties(response, {
            redirected: { value: true },
            url: { value: url },
          });
        }
        return response;
      }
      await response.body?.cancel();
      const from = parseUrl(url);
      const to = parseUrl(location, url);
      if (hop === MAX_REDIRECTS) {
        throw new TypeError("fetch: too many redirects");
      } else if (to === undefined || !WEB_PROTOCOLS.has(to.protocol)) {
        // As `fetch`, which follows only to http and https.
        throw new TypeError(`fetch: can't follow a redirect to ${location}`);
      }
      url = to.href;
      this.#check({ kind: "endpoint", name: url });
      const reuses = response.status === 307 || response.status === 308;
      const drops =
        !reuses &&
        (response.status === 303 ? method !== "HEAD" : method === "POST");
      if (!(drops || replayable(options.body))) {
        throw new TypeError("fetch: a streamed body can't be sent again");
      }
      const headers = new Headers(
        (options.headers ??
          (spare as Request | undefined)?.headers) as ConstructorParameters<
          typeof Headers
        >[0],
      );
      if (to.origin !== from?.origin) {
        // As `fetch`: credentials don't go to another origin.
        for (const name of CREDENTIAL_HEADERS) {
          headers.delete(name);
        }
      }
      if (drops) {
        method = "GET";
        options.body = undefined;
        if (spare instanceof Request) {
          await spare.body?.cancel();
        }
        for (const name of BODY_HEADERS) {
          headers.delete(name);
        }
        options.headers = headers;
        next =
          spare instanceof Request
            ? new Request(url, { headers, method })
            : url;
      } else {
        options.headers = headers;
        next = spare instanceof Request ? new Request(url, spare) : url;
      }
    }
  }

  /**
   * A request's arguments (`fetch`'s, `WebSocket`'s), copied, with the
   * network and each address they reach checked: the URL, a proxy's and a
   * Unix socket's. A `Request` is copied from what it holds, not what its
   * getters say.
   */
  #urlArgs(args: readonly unknown[], name: string): unknown[] {
    const [input, init, ...rest] = args;
    this.#check({ kind: "network", name });
    // As the URL parser reads it, so the address checked is the one used.
    const target =
      input instanceof Request
        ? new Request(REQUEST_URL.call(input), input)
        : (parseUrl(String(input))?.href ?? String(input));
    const url = typeof target === "string" ? target : REQUEST_URL.call(target);
    const protocol = parseUrl(url)?.protocol;
    // One Bun reads in its own way (`unix:` as a host named unix) reaches
    // what its name doesn't say.
    this.#check({
      kind: "endpoint",
      name:
        protocol === undefined || URL_PROTOCOLS.has(protocol) ? url : COMPUTED,
    });
    if (target instanceof Request) {
      this.#hostHeader(target.headers, url);
    }
    // `fetch` takes an array as options too; `WebSocket` takes protocols.
    if (!isObjectLike(init) || (Array.isArray(init) && name === "WebSocket")) {
      if (protocol === "s3:") {
        this.#s3();
      }
      return [target, init, ...rest];
    }
    // Its own members and those it inherits (a `Request` as options), read
    // once, so what is checked is what is used.
    const options: Record<string, unknown> = { ...init };
    for (const key of FETCH_OPTIONS) {
      if (!Object.hasOwn(options, key)) {
        const value: unknown = Reflect.get(init, key);
        if (value !== undefined) {
          options[key] = value;
        }
      }
    }
    for (const key of ["redirect", "proxy", "unix", "s3"]) {
      if (options[key] === null) {
        // As none, as `fetch` reads it.
        options[key] = undefined;
      }
    }
    if (protocol === "s3:" || options.s3 !== undefined) {
      this.#s3();
    }
    if (options.headers !== undefined) {
      // Copied, so the headers checked are those sent.
      const headers = new Headers(
        options.headers as ConstructorParameters<typeof Headers>[0],
      );
      options.headers = headers;
      this.#hostHeader(headers, url);
    }
    if (options.redirect !== undefined) {
      // Read once, so what is followed is what was checked.
      options.redirect = String(options.redirect);
    }
    if (options.proxy !== undefined) {
      const { proxy } = options;
      const text = String(
        isObjectLike(proxy) ? (proxy as { url?: unknown }).url : proxy,
      );
      const parsed = parseUrl(text);
      const url = parsed?.href ?? text;
      options.proxy = isObjectLike(proxy) ? { ...proxy, url } : url;
      this.#check({
        kind: "endpoint",
        name:
          parsed !== undefined && PROXY_PROTOCOLS.has(parsed.protocol)
            ? url
            : COMPUTED,
      });
    }
    if (options.unix !== undefined) {
      options.unix = String(options.unix);
      this.#check({ kind: "endpoint", name: `unix:${options.unix}` });
    }
    return [target, options, ...rest];
  }

  /**
   * Checks a request's `Host` header: one that names another host than its
   * URL's sends it to whichever host shares the address.
   */
  #hostHeader(headers: Headers, url: string) {
    const given = headers.get("host");
    if (given !== null && given.toLowerCase() !== parseUrl(url)?.host) {
      this.#check({ kind: "endpoint", name: COMPUTED });
    }
  }

  /**
   * S3, which reaches the endpoint its options or the environment name, with
   * the environment's credentials.
   */
  #s3() {
    this.#check({ kind: "endpoint", name: COMPUTED });
    this.#check({ kind: "env", name: COMPUTED });
  }

  /**
   * `http.request(url?, options?, callback?)` (and `get`), copied into one
   * options object, with the address it reaches checked: one a custom
   * connection, agent or lookup picks is `{}`.
   */
  #requestArgs(
    args: readonly unknown[],
    protocol: string,
    name: string,
  ): unknown[] {
    const rest = [...args];
    this.#check({ kind: "network", name });
    const url =
      typeof rest[0] === "string" || rest[0] instanceof URL
        ? urlToHttpOptions(new URL(String(rest.shift())))
        : {};
    const given =
      isObjectLike(rest[0]) && typeof rest[0] !== "function"
        ? (rest.shift() as object)
        : {};
    const options: Record<string, unknown> = { ...url, ...given };
    const agents = this.#host.agents[protocol];
    if (options.agent === undefined && agents !== undefined) {
      // The default agent as it was at startup: one a package set, or a
      // default it changed, could send the request elsewhere.
      options.agent = agents.globalAgent;
    } else if (options.agent === false && agents !== undefined) {
      // As Bun makes one, from the class itself.
      options.agent = new agents.Agent();
    } else {
      this.#check({ kind: "endpoint", name: COMPUTED });
    }
    if (
      options.createConnection !== undefined ||
      options.lookup !== undefined ||
      options._defaultAgent !== undefined ||
      options.defaultPort !== undefined
    ) {
      this.#check({ kind: "endpoint", name: COMPUTED });
    } else if (options.socketPath === undefined) {
      const host = String(options.hostname || options.host || "localhost");
      // The port it reaches, set so no default can change it.
      options.port = options.port || DEFAULT_PORTS[protocol];
      const port = `:${String(options.port)}`;
      const path = String(options.path ?? "/");
      options.hostname = host;
      options.path = path;
      if (
        /[/?#@\\]/u.test(host) ||
        !path.startsWith("/") ||
        parseUrl(
          `${protocol}//${host.includes(":") ? `[${host}]` : host}${path}`,
        )?.path !== path
      ) {
        // Text the URL parser would read as part of another field.
        this.#check({ kind: "endpoint", name: COMPUTED });
      }
      this.#check({
        kind: "endpoint",
        name: `${String(options.protocol ?? protocol)}//${host.includes(":") ? `[${host}]` : host}${port}${path}`,
      });
    } else {
      options.socketPath = String(options.socketPath);
      this.#check({ kind: "endpoint", name: `unix:${options.socketPath}` });
    }
    return [options, ...rest];
  }

  /**
   * What `Bun.file` or `Bun.write` reaches: an S3 object (an `s3://` path, or
   * S3 options) is the network, at any address; a local file by name is
   * `native`; a descriptor a pin holds is refused. A URL is copied.
   */
  #fileTarget(
    path: unknown,
    options: unknown,
    name: "Bun.file" | "Bun.write",
  ): unknown {
    // Copied, so the path checked is the one used.
    let target = path;
    if (path instanceof String) {
      // As a string, passed on as the one checked.
      target = String(path);
    } else if (path instanceof URL) {
      target = new URL(String(path));
    } else if (ArrayBuffer.isView(path)) {
      target = new Uint8Array(
        path.buffer,
        path.byteOffset,
        path.byteLength,
      ).slice();
    } else if (path instanceof ArrayBuffer) {
      target = new Uint8Array(path.slice(0));
    }
    let text = "";
    if (typeof target === "string" || target instanceof URL) {
      text = String(target);
    } else if (target instanceof Uint8Array) {
      text = new TextDecoder().decode(target);
    }
    if (
      /^s3:/iu.test(asUrlParserReads(text)) ||
      (isObjectLike(options) &&
        S3_OPTIONS.some((key) => Object.hasOwn(options, key)))
    ) {
      this.#check({ kind: "network", name: "Bun.file" });
      this.#check({ kind: "endpoint", name: COMPUTED });
      // Its endpoint and credentials, unless given, are the environment's.
      this.#check({ kind: "env", name: COMPUTED });
    }
    if (
      !/^s3:/iu.test(asUrlParserReads(text)) &&
      (typeof target === "string" ||
        target instanceof URL ||
        target instanceof Uint8Array)
    ) {
      // A local file by name, S3 options or not (Bun reads it locally). A
      // Bun file reads its name only when read, so
      // no check made now holds then (a link swapped in reaches
      // `/proc/self/environ`), and pinning its file instead would hold it
      // open for good: a Response keeps it with no reference anyone can
      // see go. So it's `native`; `fs` checks its process files instead.
      this.#check({ kind: "native", name });
    } else if (typeof target === "number" && isPinned(target)) {
      throw badDescriptor();
    }
    return target;
  }
}

/**
 * A harmless module's members that are `native` all the same:
 *
 * - `tty`'s streams. A stream keeps the descriptor it was given and closes
 *   it when destroyed, whatever file holds that number by then: a package
 *   could close the number itself, let a pin take it, then destroy the
 *   stream. Closed, a pin's number could go to a file a check refused (it
 *   opens one to look at it) before the call holding the pin's path opens
 *   it.
 * - `os.setPriority`, which lowers any process the user owns.
 */
const NATIVE_MEMBERS = new Map<string, ReadonlySet<string>>([
  ["os", new Set(["setPriority"])],
  ["tty", new Set(["ReadStream", "WriteStream"])],
]);

/**
 * The built-in module `module` (a key of `NATIVE_MEMBERS`) as compartments
 * get it: those members `native`, the rest as they are.
 */
export const nativeMembers = (
  module: string,
  real: unknown,
  check: Check,
): object => {
  const native = NATIVE_MEMBERS.get(module) ?? new Set();
  const seen: object = view(real, (key, value, raw) => {
    if (key === "default" && raw === real) {
      return seen;
    } else if (key === "default" && isObjectLike(raw)) {
      // An ES namespace's `default`, the module object.
      return nativeMembers(module, raw, check);
    } else if (typeof key === "string" && native.has(key)) {
      return guarded(value, check, {
        kind: "native",
        name: `node:${module}.${key}`,
      });
    } else {
      return value;
    }
  });
  return seen;
};

/**
 * `real` as code sees it through its members: each read as `member` makes
 * it, once for each value it holds; a function member called on the view
 * called on `real` instead, since Bun's own check what they are called on;
 * and a call or `new` of `real` itself as `calls` says, when it is a
 * function. A well-known symbol's member is as it is; any other symbol's is
 * made as a name's is.
 *
 * The view's own target is an empty object or function, so its members can
 * differ from `real`'s however `real` holds them (Bun's own are read-only and
 * fixed); everything else reaches `real`.
 */
/** How a view's own call or `new` goes: checked first, its arguments rewritten. */
type Calls = {
  readonly onCall?: () => void;
  readonly rewrite?: (args: readonly unknown[]) => unknown[];
  /** Runs a call or `new` (with what `new` was called on) in `real`'s place. */
  readonly run?: (args: readonly unknown[], newTarget?: unknown) => unknown;
};

/**
 * Symbols the language defines, whose members say how a value behaves
 * (`Symbol.iterator`), and the one `console.log` reads: as they are.
 */
const WELL_KNOWN_SYMBOLS = new Set<string | symbol>([
  Symbol.asyncDispose,
  Symbol.asyncIterator,
  Symbol.dispose,
  Symbol.hasInstance,
  Symbol.isConcatSpreadable,
  Symbol.iterator,
  Symbol.match,
  Symbol.matchAll,
  Symbol.replace,
  Symbol.search,
  Symbol.split,
  Symbol.toPrimitive,
  Symbol.toStringTag,
  Symbol.unscopables,
  Symbol.for("nodejs.util.inspect.custom"),
]);

/**
 * Every function's and object's methods (`call`, `bind`, `__defineGetter__`),
 * as they were before any package ran: through a view they run on the view
 * itself, never `real`, so its checks hold.
 */
/** `Function.prototype.bind`, as it was before the sandbox's took its place (see `bound.ts`). */
const UNBOUND_BIND = Function.prototype.bind;

const UNBOUND_METHODS = new Set<unknown>([
  Function.prototype.apply,
  Function.prototype.bind,
  Function.prototype.call,
  ...[
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
    "__lookupSetter__",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
  ].map((name) => (Object.prototype as Record<string, unknown>)[name]),
]);

/**
 * Each view's real object, so a view of an object that object's own member
 * holds (`util.promisify` leaves its result on the function it was given)
 * reads as the view reading it, not wrapped again.
 */
const realOfView = new WeakMap<object, unknown>();

export const view = (
  real: unknown,
  member: (name: string | symbol, value: unknown, raw: unknown) => unknown,
  calls: Calls = {},
): object => {
  if (!isObjectLike(real)) {
    throw new TypeError("sandbox: only an object has members to check");
  }
  const made = new Map<
    string | symbol,
    {
      readonly checked: boolean;
      readonly made: unknown;
      readonly raw: unknown;
    }
  >();
  /**
   * What `key`'s getter or setter is called on: `real` for its own (the
   * runtime's need it), the view for one it inherits. A prototype it inherits
   * from is reached raw (`getPrototypeOf`), so one may hold a compartment's
   * accessor, which would be handed the raw object, unchecked; those the
   * runtime's prototypes hold (`EventEmitter.defaultMaxListeners`) don't
   * read their `this`.
   */
  const receiverOf = (key: string | symbol) =>
    Reflect.getOwnPropertyDescriptor(real, key) === undefined ? seen : real;
  const read = (key: string | symbol) => {
    const raw = Reflect.get(real, key, receiverOf(key));
    if (raw === real || (isObjectLike(raw) && realOfView.get(raw) === real)) {
      // Itself, as `util.promisify` leaves a function's custom form.
      return seen;
    } else if (
      WELL_KNOWN_SYMBOLS.has(key) ||
      UNBOUND_METHODS.has(raw) ||
      // As the sandbox binds (see `bound.ts`), set after this was read.
      raw === Function.prototype.bind
    ) {
      return raw;
    }
    const known = made.get(key);
    if (known !== undefined && known.raw === raw) {
      return known.made;
    }
    const given =
      typeof raw === "function"
        ? new Proxy(
            raw,
            fixedTraps({
              // Called on the view, on `real` itself.
              // `raw`, never the trap's target: see `guarded`.
              apply: (_fn, self, args) => {
                const result = Reflect.apply(
                  raw as AnyFunction,
                  self === seen ? real : self,
                  args,
                );
                // One that returns its object, as `process.on` does.
                return result === real ? seen : result;
              },
            }),
          )
        : raw;
    // A forked child's `process.send` clones what it's given, as the real
    // one: a package's objects reach it as data, never stand-ins.
    clonesAs(given, raw);
    const value = member(key, given, raw);
    made.set(key, { checked: value !== given, made: value, raw });
    return value;
  };
  /** Whether the view checks `key`'s member, giving other than `real` holds. */
  const checks = (key: string | symbol) => {
    read(key);
    return made.get(key)?.checked === true;
  };
  const callable = typeof real === "function";
  /** A function's own shell, so `typeof` and calls work; nothing calls it. */
  const shell = function shell() {
    return undefined;
  };
  let target: object = {};
  if (callable && (real as { prototype?: unknown }).prototype !== undefined) {
    target = Object.assign(shell, {
      prototype: (real as { prototype?: unknown }).prototype,
    });
  } else if (callable) {
    // Bound, so it has no `prototype` either, as `real` hasn't.
    target = Reflect.apply(UNBOUND_BIND, shell, [undefined]) as object;
  }
  const seen: object = new Proxy(
    target,
    fixedTraps({
      apply: (_target, self, given) => {
        // Read once: a caller of the trap itself passes what it likes.
        const args = listOf(given);
        calls.onCall?.();
        if (calls.run !== undefined) {
          return calls.run(args);
        }
        return Reflect.apply(
          real as AnyFunction,
          self,
          calls.rewrite?.(args) ?? args,
        );
      },
      construct: (_target, given, newTarget) => {
        const args = listOf(given);
        calls.onCall?.();
        if (calls.run !== undefined) {
          return calls.run(args, newTarget) as object;
        }
        return Reflect.construct(
          real as new (
            ...args: unknown[]
          ) => object,
          calls.rewrite?.(args) ?? args,
          newTarget,
        );
      },
      // A member the view checks can't be replaced: the check would go with it.
      // Setting it to what it is already (as `util.promisify` does) does nothing.
      defineProperty: (_target, key, descriptor) =>
        checks(key)
          ? "value" in descriptor && descriptor.value === read(key)
          : Reflect.defineProperty(real, key, ownAccessors(descriptor)),
      deleteProperty: (_target, key) =>
        !checks(key) && Reflect.deleteProperty(real, key),
      get: (_target, key) => read(key),
      getOwnPropertyDescriptor: (shell, key) => {
        const own = Reflect.getOwnPropertyDescriptor(real, key);
        const fixed = Reflect.getOwnPropertyDescriptor(shell, key);
        if (fixed?.configurable === false) {
          return fixed;
        } else if (own === undefined) {
          return undefined;
        } else {
          // A getter's value as read through the view, never the getter.
          return {
            configurable: true,
            enumerable: own.enumerable ?? false,
            value: read(key),
            writable: own.writable ?? false,
          };
        }
      },
      getPrototypeOf: () => Reflect.getPrototypeOf(real),
      has: (_target, key) => Reflect.has(real, key),
      isExtensible: (shell) => Reflect.isExtensible(shell),
      ownKeys: (shell) => [
        ...new Set([
          ...Reflect.ownKeys(real),
          ...Reflect.ownKeys(shell).filter(
            (key) =>
              Reflect.getOwnPropertyDescriptor(shell, key)?.configurable ===
              false,
          ),
        ]),
      ],
      set: (_target, key, value) =>
        checks(key)
          ? value === read(key)
          : Reflect.set(real, key, value, receiverOf(key)),
    }),
  );
  /**
   * `descriptor`, its getter and setter called on the
   * view where `real` is their `this`: a read or write reaches one through
   * `real`, so one of the compartment's own would be handed the raw object,
   * unchecked.
   */
  const ownAccessors = (descriptor: PropertyDescriptor): PropertyDescriptor => {
    const { get, set } = descriptor;
    const on = (self: unknown) => (self === real ? seen : self);
    return {
      ...descriptor,
      ...(typeof get === "function" && {
        get(this: unknown) {
          return Reflect.apply(get, on(this), []);
        },
      }),
      ...(typeof set === "function" && {
        set(this: unknown, given: unknown) {
          Reflect.apply(set, on(this), [given]);
        },
      }),
    };
  };
  realOfView.set(seen, real);
  return seen;
};
