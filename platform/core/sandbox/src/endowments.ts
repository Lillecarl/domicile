// What a compartment gets in place of the host's powers: the same objects,
// each use of what a policy names checked against that compartment's grants
// (`process.env`, a program started, the network, code run from a string or
// loaded natively), so the report says which package used it. See
// docs/architecture/RUNTIME-SANDBOX.md.

import { fileURLToPath, urlToHttpOptions } from "node:url";

import { HARMLESS_BUILTINS, NETWORK_BUILTINS } from "./builtin-modules";
import type { Allows, Use } from "./grants";
import { COMPUTED, parseUrl } from "./grants";

/** Checks one use against the compartment's grants: reports it, for now. */
export type Check = (use: Use) => void;

type AnyFunction = (...args: unknown[]) => unknown;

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
    ? (new Proxy(value, {
        apply: (target, self, args) => {
          check(use);
          return Reflect.apply(target as AnyFunction, self, args);
        },
        construct: (target, args, newTarget) => {
          check(use);
          return Reflect.construct(
            target as new (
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
      }) as T)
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
/** Variables that send requests through a proxy, or around one. */
const PROXY_VARIABLE = /^(?:https?|all|no)_proxy$/iu;

const checkedEnv = (
  env: Record<string, string | undefined>,
  check: Check,
  allows: Allows,
) => {
  const use = (key: string | symbol) => {
    if (typeof key === "string") {
      check({ kind: "env", name: key });
    }
    return typeof key === "string";
  };
  /** A change: one to a proxy variable sends every request elsewhere. */
  const change = (key: string | symbol) => {
    if (typeof key === "string" && PROXY_VARIABLE.test(key)) {
      check({ kind: "endpoint", name: COMPUTED });
    }
    return use(key);
  };
  return new Proxy<Record<string, string | undefined>>(
    {},
    {
      defineProperty: (_target, key, descriptor) => {
        if (change(key)) {
          env[key as string] = String(descriptor.value);
        }
        return true;
      },
      deleteProperty: (_target, key) =>
        !change(key) || Reflect.deleteProperty(env, key),
      get: (_target, key) => (use(key) ? env[key as string] : undefined),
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
          check({ kind: "env", name: COMPUTED });
          return keys.filter((key) => allows({ kind: "env", name: key }));
        }
      },
      set: (_target, key, value) => {
        if (change(key)) {
          env[key as string] = String(value);
        }
        return true;
      },
    },
  );
};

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

/** Variables that make any program load code they name. */
const LOADER_VARIABLE = /^(?:LD_|DYLD_)|^GCONV_PATH$/u;

/**
 * `Bun.which`, as it was before any package ran: Bun's members are shared,
 * and a package could replace it.
 */
const which = Bun.which;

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

/**
 * Makes each checked class of the host's (`Worker`, `ShadowRealm`,
 * `WebSocket`, `Bun.SQL`) unreachable from its prototype: an instance's
 * `constructor` would otherwise be the real class, unchecked. Runs before
 * any package does.
 */
export const sealConstructors = (globals: Record<string, unknown>) => {
  const bun = globals.Bun as Record<string, unknown>;
  sealClasses([
    ...Object.entries(globals)
      .filter(([name]) => !HARMLESS_GLOBALS.has(name))
      .map(([, value]) => value),
    ...Object.getOwnPropertyNames(bun)
      .filter((name) => !BUN_HARMLESS.has(name))
      .map((name) => Reflect.get(bun, name) as unknown),
  ]);
};

/**
 * Seals each class among `values`: its prototype's `constructor` becomes a
 * function that throws, so an instance can't lead back to it unchecked.
 */
export const sealClasses = (values: Iterable<unknown>) => {
  for (const value of values) {
    const prototype = (value as { prototype?: unknown } | undefined)?.prototype;
    if (
      typeof value === "function" &&
      isObjectLike(prototype) &&
      Object.getOwnPropertyDescriptor(prototype, "constructor")?.value === value
    ) {
      Object.defineProperty(prototype, "constructor", {
        configurable: false,
        value: sealedAs(value.name),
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
    if (
      typeof value === "string" &&
      value !== "" &&
      !isRequestHead(value, String(path), hosts)
    ) {
      unchecked();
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

/**
 * Makes each child process start once: an instance's `spawn` starts any
 * program it is given, and the checked calls that make one have started it.
 */
export const startOnce = (ChildProcess: { prototype: object }) => {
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
        return Reflect.apply(start, this, args);
      },
    }.spawn,
    writable: false,
  });
};

/**
 * What a sealed prototype's `constructor` is: named as the class, so an
 * instance shows as one.
 */
const sealedAs = (name: string) =>
  Object.defineProperty(
    // A function, not an arrow, so `new` throws this too.
    function sealed(): never {
      throw new TypeError(
        "sandbox: use the class itself, not an instance's constructor",
      );
    },
    "name",
    { value: name },
  );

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
  /**
   * `http`'s and `https`'s `Agent` and `globalAgent` (by protocol, `http:`),
   * as they were before any package ran and could replace them.
   */
  readonly agents: Readonly<Record<string, HttpAgents>>;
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

/** `child_process`'s functions whose first argument is a shell command. */
const SHELL_COMMANDS = new Set(["exec", "execSync"]);

/** The `http` and `https` functions that make a request, from a URL or options. */
const REQUESTS = new Set(["get", "request"]);

/**
 * Builds what one compartment gets in place of the host's powers, each
 * checked against its grants.
 */
export class Endowments {
  readonly #allows: Allows;
  readonly #check: Check;
  readonly #host: Host;
  #bun: object | undefined;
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
    const check = this.#check;
    const host = this.#host.globals;
    const events = new EventTarget();
    const globals: Record<string, unknown> = {
      Bun: this.bun(),
      fetch: this.#fetch(host.fetch, "fetch"),
      process: this.process(),
      WebSocket: rewritten(host.WebSocket, (args) =>
        this.#urlArgs(args, "WebSocket"),
      ),
      ...Object.fromEntries(
        EVENT_METHODS.map((name) => [name, events[name].bind(events)]),
      ),
    };
    for (const [name, value] of Object.entries(host)) {
      if (Object.hasOwn(globals, name) || GLOBAL_OBJECT_NAMES.includes(name)) {
        // Its own, above, or the compartment's global object.
      } else if (HARMLESS_GLOBALS.has(name)) {
        globals[name] = value;
      } else {
        globals[name] = guarded(value, check, { kind: "eval", name });
      }
    }
    return globals;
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
    return view(real, (name, value) => {
      if (typeof name === "symbol") {
        return guarded(value, check, { kind: "eval", name: "process" });
      }
      switch (name) {
        case "env":
          return env;
        case "_linkedBinding":
        case "binding":
        case "dlopen":
        case "mainModule":
          return guarded(value, check, {
            kind: "eval",
            name: `process.${name}`,
          });
        case "execve":
          return guarded(value, check, { kind: "programs", name: COMPUTED });
        case "getBuiltinModule":
          // As the compartment's own `import` gets the module.
          return (id: unknown) =>
            (value as AnyFunction).call(real, id) === undefined
              ? undefined
              : this.#host.builtin(String(id));
        case "loadEnvFile":
        case "report":
          // Sets variables from a file; reports hold every one.
          return guarded(value, check, { kind: "env", name: COMPUTED });
        case "addListener":
        case "on":
        case "once":
        case "prependListener":
        case "prependOnceListener":
        case "off":
        case "removeListener":
          // A listener's `this` is the compartment's `process`, not the real.
          return (event: unknown, listener: unknown, ...rest: unknown[]) => {
            Reflect.apply(value as AnyFunction, real, [
              event,
              this.#ownListener(listener),
              ...rest,
            ]);
            return this.process();
          };
        default:
          return value;
      }
    });
  }

  readonly #listeners = new WeakMap<object, AnyFunction>();

  /** `listener`, called with the compartment's `process` as `this`: one per listener, so removing it finds it. */
  #ownListener(listener: unknown): unknown {
    if (typeof listener !== "function") {
      return listener;
    }
    const known = this.#listeners.get(listener);
    if (known !== undefined) {
      return known;
    }
    const own = (...args: unknown[]) =>
      Reflect.apply(listener, this.process(), args);
    this.#listeners.set(listener, own);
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
        return guarded(value, check, { kind: "eval", name: "Bun" });
      } else if (name === "env") {
        return env;
      } else if (name === "spawn" || name === "spawnSync") {
        return rewritten(value, (args) => this.#bunSpawnArgs(args));
      } else if (name === "$") {
        return this.#shell(value);
      } else if (name === "fetch") {
        return this.#fetch(value, "Bun.fetch");
      } else if (name === "file") {
        return rewritten(value, ([path, options, ...rest]) => [
          this.#fileTarget(path, options),
          isObjectLike(options) ? { ...options } : options,
          ...rest,
        ]);
      } else if (name === "write") {
        return rewritten(value, ([destination, ...rest]) => [
          this.#fileTarget(destination, undefined),
          ...rest,
        ]);
      } else if (name === "openInEditor") {
        return guarded(value, check, { kind: "programs", name: COMPUTED });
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
        return guarded(value, check, { kind: "eval", name: `Bun.${name}` });
      }
    });
  }

  /** `process.env` and `Bun.env`, one object as in Bun. */
  env(): object {
    this.#env ??= checkedEnv(this.#host.env, this.#check, this.#allows);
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
    if (HARMLESS_MODULES.has(bare)) {
      return real;
    } else if (bare === "process") {
      return this.process();
    } else if (bare === "bun") {
      return this.bun();
    }
    const kind = NETWORK_MODULES.has(bare) ? "network" : "eval";
    const granted = this.#allows({ kind, name });
    const requests = bare === "http" || bare === "https";
    if (granted && bare !== "child_process" && !requests) {
      // Granted, so as it is: an Electron app's main, say, gets `module` whole.
      return real;
    } else {
      return view(
        real,
        (key, value) => {
          // A symbol's member is internal: checked as the module's kind.
          const member = typeof key === "symbol" ? "" : key;
          if (typeof key === "symbol") {
            return guarded(value, check, { kind, name });
          } else if (bare === "child_process" && SPAWNS.has(member)) {
            return rewritten(value, (args) =>
              this.#spawnArgs(args, member.startsWith("spawn")),
            );
          } else if (bare === "child_process" && SHELL_COMMANDS.has(member)) {
            return rewritten(value, (args) => this.#execArgs(args));
          } else if (bare === "child_process" || bare === "cluster") {
            return guarded(value, check, { kind: "programs", name: COMPUTED });
          } else if (requests && REQUESTS.has(member)) {
            return view(value, (_key, inner) => inner, {
              run: (args) => {
                const checked = this.#requestArgs(
                  args,
                  `${bare}:`,
                  `${name}.${member}`,
                );
                return pinnedRequest(
                  Reflect.apply(value as AnyFunction, undefined, checked),
                  checked[0] as Record<string, unknown>,
                  () => check({ kind: "endpoint", name: COMPUTED }),
                );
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
            return (from: unknown) =>
              requireFrom(
                from instanceof URL || /^file:/u.test(String(from))
                  ? fileURLToPath(from as string | URL)
                  : String(from),
              );
          } else {
            return guarded(value, check, { kind, name: `${name}.${member}` });
          }
        },
        { onCall: () => check({ kind, name }) },
      );
    }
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
    const found = which(program, { PATH: this.#host.path ?? "" });
    if (found === null) {
      this.#check({ kind: "programs", name: COMPUTED });
      return program;
    } else {
      return found;
    }
  }

  /**
   * A child's environment, copied; one that makes the program load code it
   * names (`LD_PRELOAD`) runs any code, so it is `{}`.
   */
  #childEnv(env: unknown): unknown {
    if (!isObjectLike(env)) {
      return env;
    }
    const copy: Record<string, unknown> = { ...env };
    if (Object.keys(copy).some((key) => LOADER_VARIABLE.test(key))) {
      this.#check({ kind: "programs", name: COMPUTED });
    }
    return copy;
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
      }
      return [options, second, ...rest];
    } else {
      this.#check({ kind: "programs", name: COMPUTED });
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
            return guarded(value, check, { kind: "programs", name: COMPUTED });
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
   * S3 options) is the network, at any address. A URL is copied.
   */
  #fileTarget(path: unknown, options: unknown): unknown {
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
    return target;
  }
}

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
  /** Runs a call or `new` in `real`'s place. */
  readonly run?: (args: readonly unknown[]) => unknown;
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

export const view = (
  real: unknown,
  member: (name: string | symbol, value: unknown) => unknown,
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
  const read = (key: string | symbol) => {
    const raw = Reflect.get(real, key);
    if (WELL_KNOWN_SYMBOLS.has(key) || UNBOUND_METHODS.has(raw)) {
      return raw;
    }
    const known = made.get(key);
    if (known !== undefined && known.raw === raw) {
      return known.made;
    }
    const given =
      typeof raw === "function"
        ? new Proxy(raw, {
            // Called on the view, on `real` itself.
            apply: (fn, self, args) => {
              const result = Reflect.apply(
                fn,
                self === seen ? real : self,
                args,
              );
              // One that returns its object, as `process.on` does.
              return result === real ? seen : result;
            },
          })
        : raw;
    const value = member(key, given);
    made.set(key, { checked: value !== given, made: value, raw });
    return value;
  };
  /** Whether the view checks `key`'s member, giving other than `real` holds. */
  const checks = (key: string | symbol) => {
    read(key);
    return made.get(key)?.checked === true;
  };
  const callable = typeof real === "function";
  const target: object = callable
    ? // A function's own shell, so `typeof` and calls work; nothing calls it.
      Object.assign(
        function shell() {
          return undefined;
        },
        {
          prototype: (real as { prototype?: unknown }).prototype,
        },
      )
    : {};
  const seen: object = new Proxy(target, {
    apply: (_target, self, args) => {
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
    construct: (_target, args, newTarget) => {
      calls.onCall?.();
      if (calls.run !== undefined) {
        return calls.run(args) as object;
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
        : Reflect.defineProperty(real, key, descriptor),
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
      checks(key) ? value === read(key) : Reflect.set(real, key, value),
  });
  return seen;
};
