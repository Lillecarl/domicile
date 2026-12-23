/**
 * What a TS or JS file uses (./uses), read from its syntax tree.
 *
 * A name counts as a literal only where the tree pins it: a string, or a
 * `const` the file binds once that holds one. An array `const` holding a
 * program's argv counts only while every use of it reads it, so code can't
 * change the program after the gate read it. Anything else is `{}`.
 *
 * Names like `fetch` and `eval` count as the global unless the file binds
 * them at its top level: one bound only inside a function still counts, which
 * at worst asks for a why the code doesn't need.
 */
import { isBuiltin } from "node:module";
import { posix } from "node:path";
import { parseSync } from "oxc-parser";
import {
  builtinCodeList,
  bunMemberCodeList,
  HARMLESS_BUILTINS,
  HARMLESS_PROCESS_MEMBERS,
  NETWORK_BUILTINS,
  PROCESS_EMITTER_METHODS,
} from "../../../platform/core/sandbox/src/builtin-modules.ts";

import { cssLoads, HOLE } from "./css-loads";
import { ANY_SERVICE, serviceKey, servicesIn } from "./dbus-services";
import { HOST_EXPOSER_CALLERS } from "./host-exposers";
import { isUncounted } from "./package-of";
import type { CodeList, Use } from "./use";
import {
  COMPUTED,
  CPP,
  collapsed,
  GN,
  namesEnviron,
  RUST,
  SCRIPT,
} from "./use";

/** A syntax tree node, as oxc gives it. */
type Node = {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
};

const isNode = (value: unknown): value is Node =>
  typeof value === "object" &&
  value !== null &&
  "type" in value &&
  typeof value.type === "string" &&
  "start" in value &&
  typeof value.start === "number" &&
  "end" in value &&
  typeof value.end === "number";

/** `node[key]`, when it is a node. */
const child = (node: Node | undefined, key: string): Node | undefined => {
  const value = node?.[key];
  return isNode(value) ? value : undefined;
};

/** `node[key]`, when it is a list: its nodes, `undefined` for a hole. */
const children = (
  node: Node | undefined,
  key: string,
): (Node | undefined)[] => {
  const value = node?.[key];
  return Array.isArray(value)
    ? value.map((item: unknown) => (isNode(item) ? item : undefined))
    : [];
};

/** `node[key]`, when it is a string. */
const stringField = (
  node: Node | undefined,
  key: string,
): string | undefined => {
  const value = node?.[key];
  return typeof value === "string" ? value : undefined;
};

/** What a template's piece of text reads as, escapes applied. */
const cooked = (element: Node | undefined): string | undefined => {
  const value = element?.value;
  return typeof value === "object" &&
    value !== null &&
    "cooked" in value &&
    typeof value.cooked === "string"
    ? value.cooked
    : undefined;
};

/** Whether a template part holds no escape, so its raw text is its cooked. */
const unescaped = (element: Node | undefined): boolean => {
  const value = element?.value;
  return (
    typeof value === "object" &&
    value !== null &&
    "raw" in value &&
    typeof value.raw === "string" &&
    !value.raw.includes("\\")
  );
};

/** An identifier's name, which every one has. */
const nameOf = (node: Node | undefined): string => {
  const name = stringField(node, "name");
  if (name === undefined) {
    throw new Error(`a ${node?.type ?? "missing"} node has no name`);
  }
  return name;
};

/** Keys that hold only types, which run nothing. */
const TYPE_KEYS = new Set([
  "implements",
  "returnType",
  "superTypeArguments",
  "typeAnnotation",
  "typeArguments",
  "typeParameters",
]);

/** TS nodes that wrap an expression, walked into through `expression`. */
const WRAPPERS = new Set([
  "ChainExpression",
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSInstantiationExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
]);

/** TS nodes holding code as well as types. */
const TS_CODE = new Set([
  "TSEnumBody",
  "TSEnumDeclaration",
  "TSEnumMember",
  "TSExportAssignment",
  "TSModuleBlock",
  "TSModuleDeclaration",
  "TSParameterProperty",
]);

/** `node` without the wrappers around it: `x as const` is `x`. */
const unwrap = (node: Node | undefined): Node | undefined =>
  node !== undefined && WRAPPERS.has(node.type)
    ? unwrap(child(node, "expression"))
    : node;

/** Where a node sits: its parent, the key it is under there, and the parent's parent. */
type Place = {
  readonly parent: Node | undefined;
  readonly key: string;
  readonly grand?: Node | undefined;
};

/** An identifier that reads a name, and where it sits. */
type Reference = { readonly node: Node; readonly place: Place };

/**
 * Shell builtins and keywords that run, call or load another file rather
 * than one of their name: `eval ./x`, `. ./x` and `trap ./x EXIT` run `./x`,
 * bash's `mapfile -C ./x` calls it for each line read, and `enable -f ./x.so`
 * loads it. `/bin/sh` is bash on NixOS.
 */
const SHELL_RUNNERS = new Set([
  ".",
  "builtin",
  "command",
  "coproc",
  "enable",
  "eval",
  "exec",
  "mapfile",
  "readarray",
  "source",
  "time",
  "trap",
]);

/** What a `Bun.$` command's output can be read as, which sets nothing. */
const SHELL_OUTPUTS = new Set([
  "arrayBuffer",
  "blob",
  "bytes",
  "json",
  "lines",
  "text",
]);

/**
 * The globals every script in a Bun process shares and calls: the language's
 * own, and Bun's and Node's. A write to one, or to its members, changes
 * what other files' code does. A page's own (`document`, `window.Image`) are
 * left to the DOM known gap: no plugin runs there.
 */
const SHARED = new Set([
  "AbortController",
  "AbortSignal",
  "AggregateError",
  "Array",
  "ArrayBuffer",
  "Atomics",
  "BigInt",
  "BigInt64Array",
  "BigUint64Array",
  "Blob",
  "Boolean",
  "Buffer",
  "Bun",
  "DataView",
  "Date",
  "Error",
  "EvalError",
  "Event",
  "EventTarget",
  "File",
  "FinalizationRegistry",
  "Float32Array",
  "Float64Array",
  "FormData",
  "Function",
  "Headers",
  "Int16Array",
  "Int32Array",
  "Int8Array",
  "Intl",
  "Iterator",
  "JSON",
  "Map",
  "Math",
  "Number",
  "Object",
  "Promise",
  "Proxy",
  "RangeError",
  "ReadableStream",
  "ReferenceError",
  "Reflect",
  "RegExp",
  "Request",
  "Response",
  "Set",
  "SharedArrayBuffer",
  "String",
  "Symbol",
  "SyntaxError",
  "TextDecoder",
  "TextEncoder",
  "TransformStream",
  "TypeError",
  "URIError",
  "URL",
  "URLSearchParams",
  "Uint16Array",
  "Uint32Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "WeakMap",
  "WeakRef",
  "WeakSet",
  "WebAssembly",
  "WebSocket",
  "WritableStream",
  "atob",
  "btoa",
  "console",
  "crypto",
  "decodeURIComponent",
  "encodeURIComponent",
  "escape",
  "fetch",
  "isFinite",
  "isNaN",
  "parseFloat",
  "parseInt",
  "performance",
  "process",
  "queueMicrotask",
  "setImmediate",
  "setInterval",
  "setTimeout",
  "structuredClone",
  "unescape",
  "CSSStyleSheet",
  "encodeURI",
  "decodeURI",
]);

/**
 * The globals that run a string as code: `ses`'s `Compartment` too, whose
 * `evaluate` and module sources do, and which `ses` puts on every global object.
 */
const EVALUATORS = new Set(["Compartment", "Function", "eval"]);
/** `child_process`'s starts that take an argv array before their options. */
const ARGV_STARTS = new Set([
  "execFile",
  "execFileSync",
  "fork",
  "spawn",
  "spawnSync",
]);
/** Modules whose import starts programs. */
const CHILD_PROCESS = new Set(["child_process", "node:child_process"]);
/** Modules whose import runs code on another thread or process. */
const WORKER_THREADS = new Set(
  ["cluster", "worker_threads"].flatMap((name) => [name, `node:${name}`]),
);
/**
 * Modules whose import runs code no reader sees: native code (`bun:ffi`), a
 * module loader that takes any path (`module`'s `createRequire`), or a
 * string as code (`vm`). A `.node` native addon is the same.
 */
const NATIVE = new Set([
  "bun:ffi",
  "bun:sqlite",
  // Puts `Compartment` on the global object, which runs strings as code.
  "ses",
  ...[
    "inspector",
    "inspector/promises",
    "module",
    "repl",
    "sqlite",
    // Heap snapshots, which hold all the process's memory.
    "v8",
    "vm",
    "wasi",
  ].flatMap((name) => [name, `node:${name}`]),
]);
/** What a native module exports that loads nothing: `module`'s lists of Node's own. */
const HARMLESS = new Set(["builtinModules", "isBuiltin"]);
/** `Reflect` functions that reach a member by a name given as a value. */
const REFLECTS = new Set([
  "Reflect.get",
  "Reflect.getOwnPropertyDescriptor",
  "Reflect.has",
]);
/**
 * `process` members that load native code or modules: native bindings, the
 * main module's `require`, and `getBuiltinModule` (counted as an import where
 * it is called on a pinned name).
 */
const PROCESS_NATIVE = new Set([
  "_linkedBinding",
  "binding",
  "dlopen",
  "getBuiltinModule",
  "mainModule",
]);
/** Import attribute `type`s whose module Bun reads as data, never as code. */
const DATA_TYPES = new Set(["file", "json", "jsonc", "text", "toml", "yaml"]);

/** A property's name, when it is written out: `a` in `{ a: 1 }` or `{ "a": 1 }`. */
const keyName = (property: Node | undefined): string | undefined => {
  if (property?.type !== "Property" || property.computed === true) {
    return undefined;
  }
  const key = child(property, "key");
  return stringField(key, "name") ?? stringField(key, "value");
};

/**
 * The options of a notification that load nothing: `icon`, `image`, `badge`
 * and `actions` name addresses the browser fetches.
 */
const QUIET_NOTIFICATION = new Set([
  "body",
  "data",
  "dir",
  "lang",
  "renotify",
  "requireInteraction",
  "silent",
  "tag",
  "timestamp",
  "vibrate",
]);
/** `Notification`'s own members, none of which shows one. */
const NOTIFICATION_STATICS = new Set([
  "maxActions",
  "permission",
  "requestPermission",
]);
/**
 * Whether a notification made at `place` (`new Notification(t, o)`,
 * `registration.showNotification(t, o)`) fetches nothing: built right there,
 * with no options or written-out options none of which names an address, or
 * only `Notification.permission` and its like read. Any other use of it
 * (aliased, handed on, options from elsewhere) may.
 */
const notifiesQuietly = ({ key, parent }: Place): boolean => {
  if (
    key === "object" &&
    parent?.type === "MemberExpression" &&
    parent.computed !== true &&
    NOTIFICATION_STATICS.has(
      stringField(child(parent, "property"), "name") ?? "",
    )
  ) {
    return true;
  }
  if (
    key !== "callee" ||
    (parent?.type !== "NewExpression" && parent?.type !== "CallExpression")
  ) {
    return false;
  }
  const args = children(parent, "arguments");
  if (args.some((arg) => arg?.type === "SpreadElement")) {
    return false;
  }
  const options = unwrap(args[1]);
  return (
    args.length <= 2 &&
    (options === undefined ||
      (options.type === "ObjectExpression" &&
        children(options, "properties").every(
          (property) =>
            // A getter runs before later options are read, and can add them.
            property?.kind === "init" &&
            property.method !== true &&
            QUIET_NOTIFICATION.has(keyName(property) ?? ""),
        )))
  );
};

/**
 * Whether import attributes (`with { type: "json" }`) leave the module read
 * as data. Any other `type` (`"ts"`, `"js"`) runs the file as code whatever
 * its name, so a `.txt` the reader never parses would run.
 */
const attributesReadData = (attributes: (Node | undefined)[]): boolean =>
  attributes.every((attribute) => {
    const key = child(attribute, "key");
    const value = stringField(child(attribute, "value"), "value");
    return (
      (stringField(key, "name") ?? stringField(key, "value")) === "type" &&
      value !== undefined &&
      DATA_TYPES.has(value)
    );
  });

/** Whether a dynamic import's options are written out and read data only. */
const optionsReadData = (options: Node | undefined): boolean =>
  options === undefined ||
  (options.type === "ObjectExpression" &&
    children(options, "properties").every((property) => {
      const value = child(property, "value");
      return (
        (keyName(property) === "with" || keyName(property) === "assert") &&
        value?.type === "ObjectExpression" &&
        children(value, "properties").every(
          (attribute) =>
            keyName(attribute) === "type" &&
            DATA_TYPES.has(
              stringField(child(attribute, "value"), "value") ?? "",
            ),
        )
      );
    }));

/** Modules whose `useCallback` hands back the function it is given. */
const REACT = new Set(["preact/compat", "preact/hooks", "react"]);

/** Calls that load a module by its name, as `require` does. */
const LOADERS = new Set([
  "import.meta.require",
  "module.require",
  "process.getBuiltinModule",
  "require",
]);
/**
 * Globals whose power a reader follows only through their members, so a
 * reference that hands the object itself on (`const p = process`, a
 * destructuring, an argument) counts as everything it could reach.
 */
const ALIASED = new Set(["Bun", "module", "process", "require"]);
/** Members of `module` and `require` that load nothing. */
const LOADS_NOTHING = new Set(["exports", "resolve"]);
/** A module record's members that are data, not its `require`. */
const MODULE_RECORD_DATA = new Set([
  "filename",
  "id",
  "isPreloading",
  "loaded",
  "path",
  "paths",
]);
/** What `bun` exports that starts programs or reaches the network. */
const BUN_PROGRAMS = new Set(["$", "spawn", "spawnSync"]);
/**
 * Bun's members that reach nothing gated: files, hashing, formats, timers
 * and the like. Any other member (`FFI`, `fetch`, `WebView`, `cron`, `build`)
 * counts as `eval`, by what it sits in.
 */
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
/** Whether `name` is a member of Bun some rule here reads, or a harmless one. */
const isReadBunMember = (name: string): boolean =>
  BUN_HARMLESS.has(name) ||
  name === "file" ||
  name === "write" ||
  BUN_PROGRAMS.has(name) ||
  BUN_NETWORK.has(name) ||
  name === "env" ||
  name === "plugin";
/**
 * A module specifier every reader can follow: a package, `node:` or `bun:`
 * module, or a path relative to the file. No scheme (`data:`, `https:`,
 * `file:`), absolute path, backslash or control character.
 */
const PLAIN_SPECIFIER =
  /^(?:(?:node:|bun:)?@?[A-Za-z0-9_][\w@.+-]*(?:\/[\w@.+-]+)*|\.\.?(?:\/[\w@.+-]+)+)$/u;
/**
 * A specifier that leaves where its name says it goes: through a
 * `node_modules` folder, which reaches any installed or workspace package by
 * a path, or a package's path that climbs out of the package with `.` or
 * `..`.
 */
const LEAVES = /(?:^|\/)node_modules(?:\/|$)|^[^.].*?\/\.\.?(?:\/|$)/u;
/**
 * A worker's `importScripts` path that names a script in this file's folder
 * or under it, which the gate reads as a script: no scheme, no absolute
 * path, no `..` (enough reach the origin's root), no query, and a script's
 * extension, since a worker runs what it fetches whatever its name.
 */
const SCRIPT_PATH =
  /^(?:\.\/)?(?:[\w@+-][\w@+-]*(?:\.[\w@+-]+)*\/)*[\w@+-]+(?:\.[\w@+-]+)*\.[cm]?[jt]sx?$/u;
/**
 * Whether `module`, imported from the file at `path`, names a file the gate
 * reads only as Rust, C++ or GN (./uses `readerOf`), which bun, loading it,
 * runs as a script: `require("./x.rs")`.
 */
const readAsOtherCode = (path: string, module: string): boolean => {
  const target = /^\.\.?(?:\/|$)/u.test(module)
    ? posix.join(posix.dirname(path), module)
    : module;
  return (
    !SCRIPT.test(target) &&
    (RUST.test(target) || CPP.test(target) || GN.test(target))
  );
};

/**
 * A specifier or path as the file it may name, compared without case: no
 * query or hash, trailing `/`, folder's `index` or script extension, each
 * taken off until none is left (`host-globals.TS/`).
 */
const bareModule = (file: string): string => {
  const next = file
    .toLowerCase()
    .replace(/[?#].*$/su, "")
    .replace(/\/+$/u, "")
    .replace(/\/index$/u, "")
    .replace(/\.[cm]?[jt]sx?$/u, "");
  return next === file.toLowerCase() ? next : bareModule(next);
};

/**
 * The hand-off file (see `HOST_EXPOSER_CALLERS`) `module`, imported from the
 * file at `path`, may be: one whose last segment names the file, by any
 * specifier, in any case, with or without an extension, a query or a
 * folder's index. The gate reads a change as data, with no checkout of it to
 * resolve against, and a relative path through a workspace's `node_modules`
 * link, an export, an entry point or a path alias can each reach the file by
 * another path, so the name decides. An alias that renames it (a tsconfig's
 * `paths`, any package's `imports`, `exports` or entry points) is held as a
 * sensitive path.
 */
const handOffFile = (path: string, module: string): string | undefined => {
  const relative = /^\.\.?(?:\/|$)/u.test(module);
  const target = bareModule(
    posix.normalize(
      relative ? posix.join(posix.dirname(path), module) : module,
    ),
  );
  return [...HOST_EXPOSER_CALLERS.keys()].find(
    (file) => posix.basename(target) === posix.basename(bareModule(file)),
  );
};

/**
 * Whether a file at `path`, whose uses count, loads by `module` a file whose
 * uses don't: a test, fixture or example, or the website's. By a relative
 * path, or a package's name: one of `packages`, or a path in any package
 * named like a test's. Bun resolves a name with no extension, or a folder's
 * index, so each is read as either.
 */
const reachesUncounted = (
  path: string,
  module: string,
  packages: ReadonlySet<string>,
): boolean => {
  if (isUncounted(path)) {
    return false;
  }
  const reaches = (file: string) =>
    [file, `${file}/`, `${file}.js`].some(isUncounted);
  if (module.startsWith(".")) {
    const target = posix.normalize(posix.join(posix.dirname(path), module));
    // Above the repository: a file anywhere, which nothing reads.
    return target === ".." || target.startsWith("../") || reaches(target);
  }
  const name = module
    .split("/")
    .slice(0, module.startsWith("@") ? 2 : 1)
    .join("/");
  return (
    packages.has(name) ||
    (module.length > name.length &&
      reaches(posix.normalize(`package${module.slice(name.length)}`)))
  );
};
/** Modules whose import reads the environment. */
const PROCESS = new Set(["process", "node:process"]);
/** Modules whose import reaches the network. */
const NETWORK_MODULES = new Set(
  NETWORK_BUILTINS.flatMap((name) => [name, `node:${name}`]),
);
/**
 * Package names Bun answers with its own network modules even when no
 * dependency is installed (`node-fetch` is its `fetch`).
 */
const BUN_NETWORK_ALIASES = new Set([
  "@vercel/fetch",
  "isomorphic-fetch",
  "node-fetch",
]);
/**
 * The repository's own modules that fetch any address for whoever imports
 * them: their importer reaches the network, not only the package they are in.
 */
const WORKSPACE_NETWORK = new Set(["@domicile-desktop/system-apps/curl"]);
/**
 * Whether importing `module` reaches the network: one of the repository's
 * own that fetches, a network module, a name
 * Bun aliases to one, or a path inside `ws`, `undici` or Next's compiled
 * copies of them (`ws/lib/websocket`, `next/dist/compiled/undici`).
 */
const isNetworkModule = (module: string): boolean =>
  NETWORK_MODULES.has(module) ||
  WORKSPACE_NETWORK.has(module) ||
  BUN_NETWORK_ALIASES.has(module) ||
  /^(?:ws|undici|next\/dist\/compiled)\//u.test(module);
/**
 * Built-in modules reviewed as reaching none of the capabilities: their
 * imports need no entry. A built-in module on no list is `eval`, so one a
 * runtime upgrade adds is refused until it is reviewed.
 */
const HARMLESS_MODULES = new Set([
  "bun:test",
  ...HARMLESS_BUILTINS.flatMap((name) => [name, `node:${name}`]),
]);

/** Whether a built-in module is on one of the reader's lists. */
export const isClassified = (module: string): boolean =>
  HARMLESS_MODULES.has(module) ||
  isNetworkModule(module) ||
  WORKER_THREADS.has(module) ||
  CHILD_PROCESS.has(module) ||
  PROCESS.has(module) ||
  module === "bun" ||
  isNative(module);
/** Globals that reach the network. */
const NETWORK_GLOBALS = new Set([
  "EventSource",
  "PresentationRequest",
  "RTCPeerConnection",
  "WebSocket",
  "WebSocketStream",
  "WebTransport",
  "XMLHttpRequest",
  // A store of responses: its `add` and `addAll` fetch.
  "caches",
  "fetch",
  // `fetch` once the page goes away.
  "fetchLater",
  // Federated sign-in: fetches an identity provider's config and accounts.
  "IdentityCredential",
  "IdentityProvider",
  // Fetches each payment method's manifest.
  "PaymentRequest",
  // A service worker's pages: `openWindow` and a page's `navigate` load any
  // address.
  "clients",
]);
/** Members that reach the network, off any object. */
const NETWORK_MEMBERS = new Set([
  // A service worker's download of any address.
  "backgroundFetch",
  "sendBeacon",
  // Another `caches` (`bucket.caches()`), whose `add` fetches.
  "storageBuckets",
  // A service worker's payment handler, whose instruments' icons are fetched.
  "paymentManager",
]);
/** Calls that only read an object's own members' descriptors. */
const DESCRIBES = new Set([
  "Object.getOwnPropertyDescriptor",
  "Object.getOwnPropertyDescriptors",
  "Reflect.getOwnPropertyDescriptor",
]);
/**
 * What setting a member loads: an address, HTML, or a part of an address
 * (`a.host`) or a refresh (`meta.httpEquiv`), which nothing pins.
 */
type Loads = "address" | "code" | "html" | "part";
/** A window's navigator: `clientInformation` is Chromium's other name for it. */
const NAVIGATORS = new Set(["clientInformation", "navigator"]);
/** The members by which a frame or a document reaches its window. */
const WINDOW_MEMBERS = ["contentWindow", "defaultView"];
/**
 * A window's names for itself or another, read as the global object where
 * the file binds none of them: a local `top` or `parent` is common, and is
 * read as any other name.
 */
const WINDOW_SELVES = new Set(["frames", "opener", "parent", "top"]);
/** What a global object is called. */
const GLOBAL_OBJECTS = new Set([
  "global",
  "globalThis",
  "self",
  "window",
  ...WINDOW_SELVES,
]);
/**
 * Whether `module` runs code no reader sees: one of `NATIVE`, a `.node`
 * addon, or any `bun:` module but `bun:test` (`bun:jsc` hands out the global
 * object and an inspector).
 */
const isNative = (module: string): boolean =>
  NATIVE.has(module) ||
  module.startsWith("ses/") ||
  module.endsWith(".node") ||
  (module.startsWith("bun:") && module !== "bun:test");
/** The SDK's `processes` methods that start a program. */
const STARTS = new Set(["launch", "run", "spawn"]);
/**
 * Members that build a request to start the program their caller names: the
 * SDK's `KeyAction.Exec` and manganese's window actions. A call counts where
 * it is made, and so does the kind anywhere but a comparison.
 */
const START_REQUESTS = new Set(["AppLaunched", "Exec", "NewTabRun"]);
/**
 * The repository's own exports that start the program they are given, by the
 * module that has them: whoever imports one, or hands it on, starts programs.
 */
const STARTERS: readonly { readonly module: RegExp; readonly names: RegExp }[] =
  [
    {
      module: /(?:^\.|\/keyboard)\/commands(?:\.\w+)?$/u,
      names: /^exec$/u,
    },
    {
      module: /^\.{1,2}\/(?:.*\/)?desktop(?:\.\w+)?$/u,
      names: /^runCommand(?:Sync)?$/u,
    },
  ];
/**
 * String methods whose result depends only on the text and arguments, read
 * on pinned ones so a name made from a literal (`"xconstructor".slice(1)`)
 * reads as spelled. Locale-dependent ones are left out.
 */
/** A value pinned by the gate's reading that is not a string. */
type Other = bigint | boolean | number | null | undefined;
/** The steps of a `+` chain, left to right, without recursing on its spine. */
const plusPieces = (node: Node): (Node | undefined)[] => {
  const pieces: (Node | undefined)[] = [];
  let next: Node | undefined = node;
  while (next?.type === "BinaryExpression" && next.operator === "+") {
    pieces.push(child(next, "right"));
    next = unwrap(child(next, "left"));
  }
  pieces.push(next);
  return pieces.reverse();
};
/** Array methods whose result is an array. */
const ARRAY_RESULTS = new Set(["concat", "reverse", "slice"]);
/** Arithmetic the gate works out, besides `+`. */
const NUMBER_STEPS = new Set(["-", "*", "/", "%", "**"]);
const numberStep = (operator: string, a: number, b: number) => {
  switch (operator) {
    case "+":
      return a + b;
    case "-":
      return a - b;
    case "*":
      return a * b;
    case "/":
      return a / b;
    case "%":
      return a % b;
    case "**":
      return a ** b;
    default:
      return undefined;
  }
};
const bigintStep = (operator: string, a: bigint, b: bigint) => {
  switch (operator) {
    case "+":
      return a + b;
    case "-":
      return a - b;
    case "*":
      return a * b;
    case "/":
      return a / b;
    case "%":
      return a % b;
    case "**":
      return a ** b;
    default:
      return undefined;
  }
};
const PURE_STRING_METHODS = new Set([
  "at",
  "charAt",
  "normalize",
  "padEnd",
  "padStart",
  "repeat",
  "replace",
  "replaceAll",
  "slice",
  "substr",
  "substring",
  "toLocaleLowerCase",
  "toLocaleUpperCase",
  "toLowerCase",
  "toString",
  "toUpperCase",
  "trim",
  "trimEnd",
  "trimLeft",
  "trimRight",
  "trimStart",
  "valueOf",
]);
/** Locales whose case rules differ from the rest (dotted and dotless i). */
const CASE_LOCALES = ["en", "tr", "az", "lt"];
/**
 * `text` in one case under `locale`, or, with none, under the reader's
 * locale, which the gate can't know: a result that differs by locale is
 * undefined then, and counts as any name. An unknown locale throws, so it is
 * undefined too.
 */
const localeCase = (
  text: string,
  upper: boolean,
  locale: string | undefined,
): string | undefined => {
  const once = (name: string) => {
    try {
      return upper
        ? text.toLocaleUpperCase(name)
        : text.toLocaleLowerCase(name);
    } catch {
      return undefined;
    }
  };
  if (locale !== undefined) {
    return once(locale);
  }
  const results = new Set(CASE_LOCALES.map(once));
  return results.size === 1 ? [...results][0] : undefined;
};
/** `method` of `text` with `values`, if they fit it: no prototype is read. */
const pureString = (
  text: string,
  method: string,
  values: readonly (number | string | undefined)[],
): string | undefined => {
  const [a, b] = values;
  const number = (value: number | string | undefined) =>
    value === undefined || typeof value === "number" ? value : undefined;
  const string = (value: number | string | undefined) =>
    typeof value === "string" ? value : undefined;
  switch (method) {
    case "at":
      return typeof a === "number" ? text.at(a) : undefined;
    case "charAt":
      return typeof a === "number" ? text.charAt(a) : undefined;
    case "normalize":
      return a === undefined ||
        (typeof a === "string" && ["NFC", "NFD", "NFKC", "NFKD"].includes(a))
        ? text.normalize(a)
        : undefined;
    case "padEnd":
    case "padStart":
      if (
        typeof a !== "number" ||
        (b !== undefined && string(b) === undefined)
      ) {
        return undefined;
      }
      return method === "padEnd"
        ? text.padEnd(a, string(b))
        : text.padStart(a, string(b));
    case "repeat":
      // A count is truncated; a negative or infinite one throws.
      return typeof a === "number" && !(a < 0) && a !== Number.POSITIVE_INFINITY
        ? text.repeat(a)
        : undefined;
    case "replace":
    case "replaceAll":
      if (typeof a !== "string" || typeof b !== "string") {
        return undefined;
      }
      return method === "replace" ? text.replace(a, b) : text.replaceAll(a, b);
    case "slice":
    case "substr":
    case "substring": {
      const start = number(a);
      const end = number(b);
      if (
        (a !== undefined && start === undefined) ||
        (b !== undefined && end === undefined)
      ) {
        return undefined;
      }
      if (method === "slice") {
        return text.slice(start, end);
      }
      const clamp = (value: number) =>
        Math.min(
          Math.max(Number.isNaN(value) ? 0 : Math.trunc(value), 0),
          text.length,
        );
      if (method === "substring") {
        const from = clamp(start ?? 0);
        const to = clamp(end ?? text.length);
        return text.slice(Math.min(from, to), Math.max(from, to));
      }
      // `substr(start, length)`, a negative start counted from the end.
      const first = clamp(
        (start ?? 0) < 0 ? text.length + (start ?? 0) : (start ?? 0),
      );
      return text.slice(
        first,
        first + Math.max(0, Math.trunc(end ?? text.length)),
      );
    }
    case "toLowerCase":
      return text.toLowerCase();
    case "toUpperCase":
      return text.toUpperCase();
    case "toString":
    case "valueOf":
      return text;
    case "trim":
      return text.trim();
    case "toLocaleLowerCase":
    case "toLocaleUpperCase":
      return a === undefined || typeof a === "string"
        ? localeCase(text, method === "toLocaleUpperCase", a)
        : undefined;
    case "trimEnd":
    case "trimRight":
      return text.trimEnd();
    case "trimStart":
    case "trimLeft":
      return text.trimStart();
    default:
      return undefined;
  }
};
/** What starts a worker on a script, which is then code it runs. */
const WORKERS = new Set(["SharedWorker", "Worker"]);
/**
 * A worker script that is a file of the package: a plain path relative to the
 * file, with no scheme, host, `..`, backslash, space or control character,
 * which a URL parser would otherwise clean up into another address.
 */
const RELATIVE_SCRIPT = /^(?:\.\/)?[\w@-][\w@.-]*(?:\/[\w@-][\w@.-]*)*$/u;
/**
 * The same from the site's root, which a service worker's script may be: the
 * browser registers only one from the page's own origin.
 */
const ROOTED_SCRIPT = /^\/[\w@-][\w@.-]*(?:\/[\w@-][\w@.-]*)*$/u;
/**
 * Worker options that only describe it. Others can run code besides its
 * script: Node's `eval` and `execArgv`, Bun's `preload`, `env` and `argv`.
 */
const WORKER_OPTIONS = new Set([
  "credentials",
  "name",
  "resourceLimits",
  "stderr",
  "stdin",
  "stdout",
  "transferList",
  "type",
  "workerData",
]);
/**
 * Globals that start a worker on a script, read only where they are called.
 * `importScripts` is read with `eval`, apart.
 */
const SCRIPT_LOADERS = WORKERS;
/**
 * Properties and attributes that load the address they're given: set to one
 * the reader can't pin to the package's own files, they reach the network.
 */
const LOADS_ADDRESS = new Set([
  "action",
  "background",
  // An SVG element's `href` is an `SVGAnimatedString`, set through this.
  "baseVal",
  "data",
  "formAction",
  "formaction",
  "href",
  "imageSrcset",
  "imagesrcset",
  "ping",
  "poster",
  "src",
  "srcset",
  "srcSet",
]);
/**
 * Attributes that load the address they're given, lowercased as HTML has
 * them, with SVG animation's values: a `<set>` or `<animate>` of `href` loads
 * what its `to`, `from`, `by` or `values` gives.
 */
const ADDRESS_ATTRIBUTES = new Set([
  ...[...LOADS_ADDRESS].map((name) => name.toLowerCase()),
  "by",
  "from",
  "to",
  "values",
]);
/**
 * Methods that make, find or set an attribute's node, whose `value` sets the
 * attribute: `getAttributeNode("src").value = u`.
 */
const ATTRIBUTE_NODES = new Set([
  "createAttribute",
  "createAttributeNS",
  "getAttributeNode",
  "getAttributeNodeNS",
  "getNamedItem",
  "getNamedItemNS",
  "setAttributeNode",
  "setAttributeNodeNS",
  "setNamedItem",
  "setNamedItemNS",
]);
/** A `NamedNodeMap`'s methods, which hand out an element's attribute nodes. */
const NAMED_NODE_MAP = new Set([
  "getNamedItem",
  "getNamedItemNS",
  "item",
  "removeNamedItem",
  "removeNamedItemNS",
  "setNamedItem",
  "setNamedItemNS",
]);
/** Methods that call a function they're given with the `this` they're given. */
const INVOKERS = new Set(["apply", "bind", "call"]);
/** Methods that call a function they're given with a `this` given after it. */
const ITERATORS = new Set([
  "every",
  "filter",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "flatMap",
  "forEach",
  "map",
  "some",
]);
/** Properties and attributes that parse the HTML they're given. */
const LOADS_HTML = new Set(["innerHTML", "outerHTML", "srcDoc", "srcdoc"]);
/** Methods that parse HTML, by the index of the argument they parse. */
const PARSES_HTML = new Map([
  ["createContextualFragment", 0],
  ["insertAdjacentHTML", 1],
  ["parseFromString", 0],
  ["parseHTML", 0],
  ["parseHTMLUnsafe", 0],
  ["setHTML", 0],
  ["setHTMLUnsafe", 0],
]);
/**
 * A file of the package a bundler gives an address for: an image, a sound, a
 * video or a font, by a relative path with no query.
 */
const ASSET =
  /^\.\.?\/[^?#]*\.(?:avif|gif|ico|jpe?g|mp3|mp4|ogg|otf|png|svg|ttf|wav|webm|webp|woff2?)$/u;
/** Where a pinned address is read from, to tell whether it leaves the page. */
const PAGE = "https://pinned.invalid/a/";
/** Schemes whose address carries its content, or the page's own. */
const CONTENT_SCHEMES = new Set(["about:", "blob:", "data:"]);
/**
 * Media types a `data:` address can carry and still stay: none a frame or a
 * stylesheet reads as a document that loads more (HTML, SVG, XML, CSS).
 */
const INERT_DATA =
  /^(?:text\/plain|application\/(?:json|octet-stream)|image\/(?:avif|bmp|gif|jpeg|png|webp|x-icon|vnd\.microsoft\.icon)|(?:audio|video|font)\/[\w.-]+)?$/u;

/**
 * Whether `name` is a member that changes an object's prototype or accessors,
 * or hands out a setter that does (`__lookupSetter__("__proto__")`).
 */
const writesPrototype = (name: string): boolean =>
  name === "__defineGetter__" ||
  name === "__defineSetter__" ||
  name === "__lookupSetter__" ||
  name === "setPrototypeOf";

/**
 * The code list a trap's name is filed under, taken off an object or spelled:
 * `constructor` is `Function` (`eval`), `caller` the CommonJS wrapper with
 * its `require` (`loadsCode`), a member that changes a prototype or its
 * accessors, or `__proto__`, `patchesShared`, and the rest a prototype or
 * call site (`reflection`).
 */
const trapKey = (name: string): CodeList => {
  if (name === "constructor") {
    return "eval";
  }
  if (name === "caller") {
    return "loadsCode";
  }
  // `"__proto__"` spelled reaches its setter, as a descriptor or a key.
  return writesPrototype(name) || name === "__proto__"
    ? "patchesShared"
    : "reflection";
};

/**
 * The code list a trap's name destructured off an object is filed under:
 * `prototype` hands the prototype on, which can be written wherever it goes
 * (`patchesShared`); the rest as `trapKey`.
 */
const destructuredKey = (name: string): CodeList =>
  name === "prototype" ? "patchesShared" : trapKey(name);

/**
 * The code list text holding trap names (a regex, JSX text) is filed under:
 * the most severe of its words' `trapKey`s.
 */
const spellingKey = (text: string): CodeList => {
  const keys = new Set(text.split(/\b/u).filter(spellsTrap).map(trapKey));
  for (const key of ["eval", "loadsCode", "patchesShared"] as const) {
    if (keys.has(key)) {
      return key;
    }
  }
  return "reflection";
};

/** Whether the `data:` address `address` carries only an inert media type. */
const inertData = (address: string): boolean => {
  let header: string;
  try {
    header = decodeURIComponent(
      address.slice("data:".length).split(",")[0] ?? "",
    )
      .trim()
      .toLowerCase();
  } catch {
    return false;
  }
  return (
    !/html|xml|svg/u.test(header) &&
    INERT_DATA.test(header.split(";")[0]?.trim() ?? "")
  );
};

/** Whether the one address `address` resolves on the page's own host or carries inert content. */
const staysOne = (address: string): boolean => {
  if (!URL.canParse(address, PAGE)) {
    return false;
  }
  // A scheme of its own leaves the page whatever the page's scheme is:
  // `https:evil.com` stays on an `https:` page but not on `domicile:`.
  const scheme = /^([A-Za-z][\w+.-]*):/u
    .exec(
      // biome-ignore lint/suspicious/noControlCharactersInRegex: URL parsers strip these.
      address.replace(/[\t\n\r]/gu, "").replace(/^[\u0000-\u0020]+/u, ""),
    )?.[1]
    ?.toLowerCase();
  if (scheme === "data") {
    return inertData(
      // biome-ignore lint/suspicious/noControlCharactersInRegex: URL parsers strip these.
      address.replace(/[\t\n\r]/gu, "").replace(/^[\u0000-\u0020]+/u, ""),
    );
  } else if (scheme !== undefined) {
    return CONTENT_SCHEMES.has(`${scheme}:`);
  }
  return new URL(address, PAGE).host === new URL(PAGE).host;
};

/**
 * Whether the address text `address` stays: whole, each run of it between
 * spaces, and each run between spaces or commas: each address a list of them
 * could hold (`srcset`'s candidates, which a comma ends after a descriptor,
 * `ping`'s).
 */
export const addressStays = (address: string): boolean =>
  staysOne(address) &&
  // A list of candidates (`srcset`), of addresses (`ping`) or of SVG
  // animation values (`values="a.png;//evil.com/x"`).
  [/[\t\n\f\r ]+/u, /[\t\n\f\r ,]+/u, /[\t\n\f\r ;]+/u].every((between) =>
    address
      .split(between)
      .every(
        (piece) => piece === "" || staysOne(piece.replace(/^,+|,+$/gu, "")),
      ),
  );

/** Attributes whose value loads nothing: CSS, namespaces and plain text. */
const INERT_ATTRIBUTE =
  /^(?:alt|aria-[\w-]*|class|data-[\w-]*|dir|id|lang|role|title|xml:\w+|xmlns(?::\w+)?)$/u;

/**
 * The text of a string, template or `+` chain, as CSS might read it: each
 * part built at run time a `HOLE`.
 */
const writtenCss = (
  node: Node,
  pinned: (part: Node) => string | undefined,
): string => {
  if (node.type === "TemplateLiteral") {
    const parts = children(node, "expressions");
    return children(node, "quasis")
      .map((quasi, index) => {
        const part = parts[index];
        return (
          (cooked(quasi) ?? "") +
          (part === undefined ? "" : (pinned(part) ?? HOLE))
        );
      })
      .join("");
  } else if (node.type === "BinaryExpression" && node.operator === "+") {
    // `"url(" + "//evil.com/x)"`, each part pinned where the tree pins it.
    return [child(node, "left"), child(node, "right")]
      .map((part) => (part === undefined ? HOLE : writtenCss(part, pinned)))
      .join("");
  } else if (node.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  return pinned(node) ?? HOLE;
};

/**
 * `cssLeaves` for CSS written in markup (SVG's `<style>`, JSX text): its
 * character references decoded as the parser does.
 */
const cssLeavesInMarkup = (
  text: string,
  holes = false,
  html = false,
): boolean => {
  const value = attributeValue(text);
  if (value !== undefined) {
    return cssLeaves(value, holes);
  } else if (html) {
    // The HTML parser knows every named reference (`&commat;`, `&bsol;`),
    // so one the reader can't decode could be any character.
    return true;
  }
  // JSX decodes only its own short list, leaving the rest as written.
  // A reference it can't decode for certain is read as each character that
  // could make CSS load: `&quot` is `"`, `&sol;` is `/`, `&lpar;` is `(`.
  return ['"', "'", "/", ":", "(", ""].some((as) =>
    cssLeaves(
      text.replace(
        /&(?:#\d+;?|#[xX][\da-fA-F]+;?|[A-Za-z][A-Za-z\d]*;?)/gu,
        (reference) => attributeValue(reference) ?? as,
      ),
      holes,
    ),
  );
};

/**
 * Whether CSS loads an address off the page (`url(//evil.com/x)`, an
 * `@import`, an escaped `u\72l(`; see ./css-loads). With `holes`, CSS written
 * in a script's string or template: an address built at run time from its
 * start, or one the string leaves open (`"url(" + host`), is the engine's
 * choke point's to see, as any address built at run time is; one whose
 * written start already leaves (`url(//evil.com/${x})`) counts.
 */
const cssLeaves = (css: string, holes = false): boolean => {
  if (!/[(@]/u.test(css)) {
    return false;
  }
  const { loads, unpinned } = cssLoads(css);
  return (
    unpinned.some(({ cause }) => !holes || cause === "substituted") ||
    loads.some(({ address }) => {
      const hole = address.indexOf(HOLE);
      return !addressStays(
        hole === -1 ? address : `${address.slice(0, hole)}x`,
      );
    })
  );
};
/** The character references an attribute's value may use and still be read. */
const NAMED_REFERENCES: Readonly<Record<string, string>> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: '"',
};

/**
 * An attribute's value as the HTML parser reads it, its character references
 * decoded; `undefined` for a named one other than `NAMED_REFERENCES`, whose
 * reading depends on the parser's whole table (`&colon;`).
 */
const attributeValue = (raw: string): string | undefined => {
  let known = true;
  const value = raw.replace(
    /&(?:#(\d+);?|#[xX]([\da-fA-F]+);?|([A-Za-z][A-Za-z\d]*)(;?))/gu,
    (
      whole,
      decimal: string | undefined,
      hex: string | undefined,
      name: string | undefined,
      end: string | undefined,
    ) => {
      if (decimal !== undefined) {
        return codePoint(Number(decimal));
      } else if (hex !== undefined) {
        return codePoint(Number.parseInt(hex, 16));
      }
      const named =
        end === ";" && Object.hasOwn(NAMED_REFERENCES, name ?? "")
          ? NAMED_REFERENCES[name ?? ""]
          : undefined;
      if (named === undefined) {
        known = false;
        return whole;
      }
      return named;
    },
  );
  return known ? value : undefined;
};

/**
 * Whether a call of the method `name` with `args` makes a script element:
 * `createElement` or `createElementNS` of `script`, in any case or namespace
 * prefix, or of a tag the reader can't pin.
 */
const makesScript = (
  name: string | undefined,
  tagOf: (index: number) => string | undefined,
): boolean => {
  if (name !== "createElement" && name !== "createElementNS") {
    return false;
  }
  const tag = tagOf(name === "createElement" ? 0 : 1);
  return (
    tag === undefined || tag.toLowerCase().replace(/^.*:/u, "") === "script"
  );
};

/**
 * Methods that set HTML or an attribute: handed on (`.call`, `Reflect.apply`,
 * an alias), what they are called with can be a handler or a script.
 */
const HANDS_ON_CODE = new Set([
  "createAttribute",
  "createAttributeNS",
  "createContextualFragment",
  "execCommand",
  "insertAdjacentHTML",
  "parseHTML",
  "parseHTMLUnsafe",
  "setAttribute",
  "setAttributeNS",
  "setAttributeNode",
  "setAttributeNodeNS",
  "setHTMLUnsafe",
  "setNamedItem",
  "setNamedItemNS",
  "toggleAttribute",
  "write",
  "writeln",
]);

/** Functions that make an element by its tag: React's, and the like. */
const ELEMENT_FACTORIES = new Set([
  "createElement",
  "h",
  "jsx",
  "jsxDEV",
  "jsxs",
]);

/** Methods that load code by a name the reader reads only where called. */
const LOADS_CODE = new Set(["addModule", "createElement", "createElementNS"]);

/**
 * What the HTML `html` does once parsed: whether it loads nothing off the
 * page (`stays`: no `http-equiv`, which a refresh navigates, each attribute's
 * value but those of `INERT_ATTRIBUTE` an address that stays, and a `srcdoc`
 * HTML that does the same), and whether it can run code the reader never
 * reads (`code`: a `<script>`, an `on…` handler, a `javascript:` address, or
 * a value or tag it can't read). It reads every `<` that starts a tag, even in
 * a comment or in another attribute's value, so it reads at least each tag
 * the parser does.
 */
const readHtml = (
  html: string,
  depth = 0,
): { readonly code: boolean; readonly stays: boolean } => {
  if (depth > 4) {
    return { code: true, stays: false };
  }
  let code = false;
  let stays = true;
  const space = /[\t\n\f\r ]/u;
  for (const tag of html.matchAll(/<[A-Za-z][^\t\n\f\r />]*/gu)) {
    if (/^<script$/iu.test(tag[0])) {
      // `<script>…</script>`, also SVG's: its text is code.
      code = true;
      stays = false;
    }
    const style = /^<style$/iu.test(tag[0]);
    let at = tag.index + tag[0].length;
    for (;;) {
      while (at < html.length && /[\t\n\f\r /]/u.test(html[at] ?? "")) {
        at += 1;
      }
      if (at >= html.length || html[at] === ">") {
        break;
      }
      const nameStart = at;
      at += 1;
      while (at < html.length && !/[\t\n\f\r />=]/u.test(html[at] ?? "")) {
        at += 1;
      }
      const name = html.slice(nameStart, at).toLowerCase();
      while (at < html.length && space.test(html[at] ?? "")) {
        at += 1;
      }
      let raw = "";
      if (html[at] === "=") {
        at += 1;
        while (at < html.length && space.test(html[at] ?? "")) {
          at += 1;
        }
        const quote = html[at];
        if (quote === '"' || quote === "'") {
          const end = html.indexOf(quote, at + 1);
          if (end === -1) {
            return { code: true, stays: false };
          }
          raw = html.slice(at + 1, end);
          at = end + 1;
        } else {
          const start = at;
          while (at < html.length && !/[\t\n\f\r >]/u.test(html[at] ?? "")) {
            at += 1;
          }
          raw = html.slice(start, at);
        }
      }
      const read = readAttribute(name, raw, depth);
      code ||= read.code;
      stays &&= read.stays;
    }
    if (style) {
      // `<style>…</style>`: its text is CSS, read to its end tag as the
      // parser finds it. In SVG it is parsed as markup, so it is read again
      // as that too: comments dropped, CDATA unwrapped, tags left out and
      // references decoded (`url(&#x2f;/evil.com/x)`).
      const end = html.slice(at).search(/<\/style[\t\n\f\r />]/iu);
      const text = html.slice(at + 1, end === -1 ? undefined : at + end);
      stays &&=
        !cssLeaves(text) &&
        !cssLeavesInMarkup(
          text
            .replace(/<!--[\s\S]*?(?:-->|$)/gu, "")
            .replace(/<!\[CDATA\[([\s\S]*?)(?:\]\]>|$)/gu, "$1")
            .replace(/<[^>]*>?/gu, ""),
          false,
          true,
        );
    }
  }
  return { code, stays };
};

/** Whether the HTML `html` loads nothing off the page once parsed. */
const htmlStays = (html: string): boolean => readHtml(html).stays;

/**
 * Whether the address `value` runs code: `javascript:`, read as a browser
 * does, which drops tabs and newlines anywhere and spaces and controls
 * before it.
 */
const runsAddress = (value: string): boolean => {
  const address = value.replace(/[\t\n\r]/gu, "");
  let at = 0;
  while (at < address.length && address.charCodeAt(at) <= 32) {
    at += 1;
  }
  return address.slice(at).toLowerCase().startsWith("javascript:");
};

/** What the attribute `name`, written `raw` in HTML, does: as `readHtml`. */
const readAttribute = (
  name: string,
  raw: string,
  depth: number,
): { readonly code: boolean; readonly stays: boolean } => {
  if (name.startsWith("on")) {
    // `onerror="…"`: a handler, its value code.
    return { code: true, stays: false };
  } else if (name === "http-equiv") {
    return { code: false, stays: false };
  } else if (INERT_ATTRIBUTE.test(name)) {
    return { code: false, stays: true };
  }
  const value = attributeValue(raw);
  if (value === undefined) {
    return { code: true, stays: false };
  } else if (name === "srcdoc") {
    return readHtml(value, depth + 1);
  } else if (name === "style") {
    // `style="background: url(//evil.com/x)"`.
    return { code: false, stays: !cssLeaves(value) };
  }
  return {
    code: runsAddress(value),
    // SVG's presentation attributes are CSS: `mask="url(//evil.com/m)"`.
    stays: addressStays(value) && !cssLeaves(value),
  };
};
/** The parts of an address its own setters change: never pinned. */
const ADDRESS_PARTS = new Set([
  "host",
  "hostname",
  "httpEquiv",
  "port",
  "protocol",
]);
/**
 * Methods that load an address or HTML they're given, on some object: what a
 * call by a key the tree can't pin, or a descriptor read, could reach.
 */
const LOAD_METHODS = new Set([
  "assign",
  "execCommand",
  "navigate",
  "open",
  "openApp",
  "openPrivate",
  "replace",
  "setAttribute",
  "setAttributeNS",
  "write",
  "writeln",
  ...PARSES_HTML.keys(),
]);
/** `execCommand` commands that insert HTML or an address. */
const LOADING_COMMANDS = new Set(["createlink", "inserthtml", "insertimage"]);
/** Names of a page's other windows, each with its own `location` and `open`. */
const WINDOWS = new Set([
  "contentWindow",
  "defaultView",
  "frames",
  "opener",
  "parent",
  "top",
]);
/** The SDK's `browser` methods that open an address. */
const BROWSER_OPENS = new Set(["open", "openApp", "openPrivate"]);
/** The host's methods that open an address in a browser window. */
const HOST_OPENS = new Set([
  // Fetches with a browser profile's cookies.
  "fetchWithCookies",
  "openAppWindow",
  "openBrowserWindow",
  "openPrivateBrowserWindow",
]);
/** Globals that make a plain value, never an element: `new Uint8Array(n)`. */
const PLAIN_MAKERS = new Set([
  "Array",
  "Array.from",
  "Buffer.alloc",
  "Buffer.from",
  "CustomEvent",
  "Error",
  "Event",
  "Float32Array",
  "Float64Array",
  "Int16Array",
  "Int32Array",
  "Int8Array",
  "Map",
  "Object.create",
  "Object.fromEntries",
  "Set",
  // A deep copy of plain data: it throws on a function or an element.
  "structuredClone",
  "Uint16Array",
  "Uint32Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "URL",
  "URLSearchParams",
  "WeakMap",
]);
/** Operators whose result is a number or a boolean, never a name or address. */
const NUMERIC_OPERATORS = new Set([
  "!=",
  "!==",
  "%",
  "&",
  "*",
  "**",
  "-",
  "/",
  "<",
  "<<",
  "<=",
  "==",
  "===",
  ">",
  ">=",
  ">>",
  ">>>",
  "^",
  "in",
  "instanceof",
  "|",
]);

/**
 * Whether `node` is a number or a boolean by its form: a literal, `a * 4`,
 * `-x`, `i++`, or `at + 3` (a number, or a string ending in digits, which
 * names no member that loads). As a value, it can't leave the page.
 */
const isNumeric = (node: Node | undefined): boolean => {
  const bare = unwrap(node);
  switch (bare?.type) {
    case "Literal":
      return typeof bare.value === "number" || typeof bare.value === "boolean";
    case "UpdateExpression":
      return true;
    case "UnaryExpression":
      return ["-", "+", "~", "!"].includes(stringField(bare, "operator") ?? "");
    case "BinaryExpression": {
      const operator = stringField(bare, "operator") ?? "";
      const left = unwrap(child(bare, "left"));
      return (
        NUMERIC_OPERATORS.has(operator) ||
        (operator === "+" &&
          (isNumeric(child(bare, "right")) ||
            (left?.type === "Literal" && isNumeric(left))))
      );
    }
    default:
      return false;
  }
};

/** Names of a document other than through `document`. */
const DOCUMENTS = new Set(["contentDocument", "document", "ownerDocument"]);
/** Methods whose result is never a function: copies, strings, numbers. */
const DATA_METHODS = new Set([
  "concat",
  "entries",
  "filter",
  "flat",
  "flatMap",
  "from",
  "join",
  "keys",
  "map",
  "now",
  "padEnd",
  "padStart",
  "parse",
  "repeat",
  "replace",
  "replaceAll",
  "slice",
  "sort",
  "splice",
  "split",
  "stringify",
  "toFixed",
  "toLowerCase",
  "toSorted",
  "toSpliced",
  "toString",
  "toUpperCase",
  "trim",
  "trimEnd",
  "trimStart",
  "values",
  "with",
  "max",
  "min",
  "round",
  "floor",
  "ceil",
  "abs",
  "random",
  "getTime",
  "indexOf",
  "includes",
  "some",
  "every",
  "findIndex",
  "lastIndexOf",
  "localeCompare",
  "startsWith",
  "endsWith",
  "has",
  "test",
]);
/** Globals whose `DATA_METHODS` never return a function. */
const DATA_NAMESPACES = new Set([
  "Array",
  "Date",
  "JSON",
  "Math",
  "Number",
  "Object",
  "String",
  "performance",
]);
/** Built-in constructors whose `new` never makes a function. */
const DATA_MAKERS = new Set([
  "AbortController",
  "Array",
  "ArrayBuffer",
  "CSSStyleSheet",
  "Date",
  "Error",
  "Map",
  "RangeError",
  "RegExp",
  "Set",
  "TextDecoder",
  "TextEncoder",
  "TypeError",
  "URL",
  "URLSearchParams",
  "Uint8Array",
  "WeakMap",
  "WeakSet",
]);
/** Global functions whose result is never a function. */
const DATA_FUNCTIONS = new Set([
  "Boolean",
  "Number",
  "String",
  "BigInt",
  "parseFloat",
  "parseInt",
  "encodeURIComponent",
  "decodeURIComponent",
  "encodeURI",
  "decodeURI",
  "setTimeout",
  "setInterval",
  "structuredClone",
]);
/** `Object` and `Reflect` functions that write a member by a name given as a value. */
const WRITES = new Set([
  "Object.assign",
  "Object.defineProperties",
  "Object.defineProperty",
  "Reflect.defineProperty",
  "Reflect.set",
]);
/** Where an identifier is written to rather than read: a pattern's target. */
const PATTERNS = new Set([
  "ArrayPattern",
  "AssignmentPattern",
  "ObjectPattern",
  "RestElement",
]);
/** Bun's members that reach the network. */
const BUN_NETWORK = new Set(["connect", "listen", "serve", "udpSocket"]);

/** How `scriptUses` reads a file. */
export type ScriptReading = {
  /** Read too the tree the parser recovers from text it reports errors in. */
  readonly partial?: boolean;
  /** The file's own path, when `path` only names the dialect it's read in. */
  readonly file?: string;
  /** The workspace packages whose code counts for nothing (./package-of). */
  readonly uncountedPackages?: ReadonlySet<string>;
};

/** Thrown for text that doesn't parse as the script its name says it is. */
export class UnparsedError extends Error {}

/** Each use in the TS or JS `text` of the file at `path`. */
export const scriptUses = (
  path: string,
  text: string,
  reading: ScriptReading = {},
): Use[] => {
  const { file: own = path, partial = false } = reading;
  const uncountedPackages = reading.uncountedPackages ?? new Set<string>();
  const { comments, errors, program } = parseSync(path, text);
  const failure = errors[0];
  if ((failure !== undefined && !partial) || !isNode(program)) {
    throw new UnparsedError(
      `${path} doesn't parse, so the gate can't read what it uses: ${failure?.message ?? "no program"}`,
    );
  }
  const file = readFile(program, path);
  // A pragma, a comment naming `jsx`, `jsxImportSource` or `bun` after an
  // at sign, changes the code Bun emits or how it runs it (`eval` as the JSX
  // factory, an import of a `data:` URL, a CommonJS wrapper handed the real
  // `require`) from a comment the reader never reads as code.
  const uses: Use[] = comments.flatMap((comment) =>
    [...comment.value.matchAll(/@(?:jsx\w*|bun\b)[^\S\n]*\S*/gu)].map(
      (match): Use => ({
        at: comment.start + 2 + match.index,
        entry: collapsed(match[0]),
        key: "loadsCode",
      }),
    ),
  );
  const source = (node: Node) => collapsed(text.slice(node.start, node.end));
  const called = calledNames(program);
  for (const declaration of classicDeclarations(program, path)) {
    const kind = stringField(declaration, "kind") ?? "function";
    const names =
      declaration.type === "VariableDeclaration"
        ? children(declaration, "declarations").flatMap((declarator) =>
            patternNames(child(declarator, "id")),
          )
        : [nameOf(child(declaration, "id"))];
    for (const name of names) {
      uses.push({
        at: declaration.start,
        entry: `${declaration.type === "ClassDeclaration" ? "class" : kind} ${name}`,
        key: "globals",
      });
    }
  }

  /** Whether `name` is the global of that name here. */
  const global = (name: string) => !file.topLevel.has(name);

  /**
   * A dotted path as the global it names, without a global object in front:
   * `globalThis.process.dlopen` is `process.dlopen`. A namespace or default
   * import of `process` or `bun` reads as the global.
   */
  const globalNamed = (path: readonly string[]): string => {
    const [root = "", ...rest] = path;
    if (GLOBAL_OBJECTS.has(root) && global(root)) {
      return rest.join(".");
    }
    const from = global(root) ? undefined : file.imports.get(root);
    const whole = from?.name === "*" || from?.name === "default";
    if (whole && PROCESS.has(from?.source ?? "")) {
      return ["process", ...rest].join(".");
    } else if (whole && from?.source === "bun") {
      return ["Bun", ...rest].join(".");
    }
    return path.join(".");
  };

  /** Whether `node` names one of the file's own bindings, not a global. */
  const isLocal = (node: Node | undefined): boolean =>
    node !== undefined && file.locals.has(node);

  /**
   * Whether `node`, whose dotted path is `path`, starts at the global `name`
   * (after `globalNamed`), not at a binding of the file's that shadows it.
   */
  const isGlobal = (
    node: Node | undefined,
    path: readonly string[],
    name: string,
  ): boolean =>
    globalNamed(path).split(".")[0] === name &&
    (path[0] !== name ||
      !isLocal(rootOf(node)) ||
      importsWhole(name, name === "Bun" ? ["bun"] : [...PROCESS]));

  /**
   * Whether the file binds `name` to a namespace or default import of one of
   * `sources`: `import Bun from "bun"` is the module itself under the
   * global's own name, not a binding that shadows it.
   */
  const importsWhole = (name: string, sources: readonly string[]): boolean => {
    const from = file.imports.get(name);
    return (
      from !== undefined &&
      (from.name === "*" || from.name === "default") &&
      sources.includes(from.source)
    );
  };

  /**
   * Whether the global object, `node` at `place`, is only listed by its
   * names (`Object.getOwnPropertyNames(globalThis)`), none of its values.
   */
  const listsNamesOnly = (node: Node, place: Place): boolean =>
    place.parent?.type === "CallExpression" &&
    place.key === "arguments" &&
    children(place.parent, "arguments").length === 1 &&
    unwrap(children(place.parent, "arguments")[0]) === node &&
    NAME_LISTERS.has(
      globalNamed(pathOf(unwrap(child(place.parent, "callee"))) ?? []),
    ) &&
    global((pathOf(unwrap(child(place.parent, "callee"))) ?? [""])[0] ?? "");

  /**
   * Whether `node` is the object a writer (`Object.assign`) writes onto, or
   * bun:test's `spyOn` swaps a member of: Bun's own, which takes no power.
   */
  const writtenOnto = (node: Node, place: Place): boolean => {
    if (
      place.parent?.type !== "CallExpression" ||
      place.key !== "arguments" ||
      unwrap(children(place.parent, "arguments")[0]) !== node
    ) {
      return false;
    }
    const callee = pathOf(unwrap(child(place.parent, "callee"))) ?? [];
    const from =
      callee[0] === undefined || global(callee[0])
        ? undefined
        : file.imports.get(callee[0]);
    const writer = globalNamed(callee);
    return (
      // `Object.assign` and `Object.defineProperty` return what they wrote
      // onto: only a write whose result is dropped hands nothing on.
      (WRITERS.has(writer) &&
        (writer.startsWith("Reflect.") ||
          place.grand?.type === "ExpressionStatement")) ||
      (from?.source === "bun:test" &&
        ((callee.length === 1 && from.name === "spyOn") ||
          (callee.length === 2 &&
            from.name === "jest" &&
            callee[1] === "spyOn")))
    );
  };

  /**
   * Whether the global object at `place` is destructured into plain
   * globals alone, each by its own name: none the host's power, a shared
   * global another file calls, or the global object again.
   */
  const takesPlainGlobals = (place: Place): boolean =>
    takenNames(place)?.every(isPlainGlobal) === true;

  /**
   * The globals a pattern takes off the global object at `place`, each by
   * its own name (`const { fetch } = globalThis`); `undefined` for anything
   * else, a computed key among them.
   */
  const takenNames = (place: Place): string[] | undefined => {
    const declared =
      place.parent?.type === "VariableDeclarator" && place.key === "init";
    const assigned =
      place.parent?.type === "AssignmentExpression" && place.key === "right";
    const pattern =
      declared || assigned
        ? unwrap(child(place.parent, declared ? "id" : "left"))
        : undefined;
    if (pattern?.type !== "ObjectPattern") {
      return undefined;
    }
    const names: string[] = [];
    for (const property of children(pattern, "properties")) {
      const name =
        property?.type === "Property" && property.computed !== true
          ? keyName(property)
          : undefined;
      if (name === undefined) {
        return undefined;
      }
      names.push(name);
    }
    return names;
  };

  /**
   * Uses of handing `name`, one of `ALIASED`, on whole, where a reader can't
   * follow what is done with it: all it could reach.
   */
  const handedOn = (name: string, node: Node, place: Place) => {
    const at = node.start;
    const entry = source(place.parent ?? node);
    if (name === "Bun") {
      uses.push(
        { at, entry: COMPUTED, key: "programs" },
        // A start the reader can't see inherits every variable.
        { at, entry: COMPUTED, key: "env" },
        { at, key: "network" },
        // `FFI`, `build` and the rest no rule reads.
        { at, entry, key: "exposesHost" },
      );
    } else if (name === "process") {
      uses.push(
        { at, entry: COMPUTED, key: "env" },
        { at, entry, key: "exposesHost" },
      );
    } else if (name === "module" || name === "require") {
      // The loader itself, handed to code that can load anything with it.
      uses.push(
        { at, entry, key: "loadsCode" },
        { at, entry, key: "exposesHost" },
      );
    } else {
      uses.push({ at, entry, key: "exposesHost" });
    }
  };

  /**
   * Whether what sits at `place` is handed on: anything but called, built
   * with `new`, a member read off it or asked its type.
   */
  const passedOn = (place: Place): boolean =>
    !(
      (place.parent?.type === "CallExpression" ||
        place.parent?.type === "NewExpression") &&
      place.key === "callee"
    ) &&
    !(place.parent?.type === "MemberExpression" && place.key === "object") &&
    !(
      place.parent?.type === "TaggedTemplateExpression" && place.key === "tag"
    ) &&
    !onlyTypeOf(place) &&
    !onlyCompared(place) &&
    place.parent?.type !== "ExpressionStatement";

  /** A loader handed on: what it loads, and the host power it is. */
  const loaderHandedOn = (node: Node, place: Place, entry: string) => {
    uses.push({ at: node.start, entry, key: "loadsCode" });
    if (passedOn(place)) {
      uses.push({ at: node.start, entry, key: "exposesHost" });
    }
  };

  /**
   * Whether `node` is a loader the member rule counts where it is read: a
   * member of the global `module` or `require` other than one that loads
   * nothing (`module.constructor`, `require.main`), or `import.meta.require`.
   */
  const isHostLoaderMember = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    if (bare?.type !== "MemberExpression") {
      return false;
    }
    const object = unwrap(child(bare, "object"));
    const name = memberName(bare);
    if (object?.type === "MetaProperty") {
      return name === "require";
    }
    const path = pathOf(object) ?? [];
    const named = globalNamed(path);
    return (
      (named === "module" || named === "require") &&
      isGlobal(object, path, named) &&
      !LOADS_NOTHING.has(name ?? "")
    );
  };

  /**
   * Whether `node` is `node:module` or one of its loaders, by any way the
   * reader follows: an import of it or of a loader it exports (not
   * `builtinModules` and the like), a `require` or awaited `import()` of it,
   * a member of those (`M.createRequire`, `M["_load"]`,
   * `Module.prototype.require`), what `createRequire` or `new Module` makes,
   * or a local name bound to any of these, also by destructuring.
   */
  const isLoader = (
    node: Node | undefined,
    following: ReadonlySet<string> = new Set(),
  ): boolean => {
    const bare = unwrap(node);
    switch (bare?.type) {
      case "Identifier": {
        const name = nameOf(bare);
        const from = file.imports.get(name);
        if (from !== undefined) {
          return NODE_MODULE.has(from.source) && !MODULE_DATA.has(from.name);
        } else if (
          !isLocal(bare) ||
          following.has(name) ||
          following.size > 7
        ) {
          return false;
        }
        const key = file.takenAs(name);
        return (
          !MODULE_DATA.has(key ?? "") &&
          file
            .sourcesOf(name)
            .some((value) => isLoader(value, new Set([...following, name])))
        );
      }
      case "MemberExpression": {
        // `require.main.require`, `module.constructor._load`: a loader
        // reached through members, from the global one's own.
        const name = memberName(bare);
        const object = child(bare, "object");
        return (
          !MODULE_DATA.has(name ?? "") &&
          !LOADS_NOTHING.has(name ?? "") &&
          !MODULE_RECORD_DATA.has(name ?? "") &&
          (isLoader(object, following) || isHostLoaderMember(object))
        );
      }
      case "CallExpression": {
        if (loadsBuiltIn(bare)) {
          return NODE_MODULE.has(
            stringOf(children(bare, "arguments")[0]) ?? "",
          );
        }
        // `createRequire(u)`, `M.createRequire(u)`: a `require`;
        // `require.bind(null)`: the loader, bound.
        const callee = unwrap(child(bare, "callee"));
        const object = unwrap(child(callee, "object"));
        if (memberName(callee ?? bare) === "bind") {
          return (
            isLoader(object, following) ||
            isHostLoaderMember(object) ||
            (object?.type === "Identifier" &&
              nameOf(object) === "require" &&
              isGlobal(object, ["require"], "require"))
          );
        }
        return (
          (memberName(callee ?? bare) === "createRequire" ||
            (callee?.type === "Identifier" &&
              file.imports.get(nameOf(callee))?.name === "createRequire")) &&
          isLoader(callee, following)
        );
      }
      case "NewExpression":
        // `new Module(id)`: a module with its own `require`.
        return isLoader(child(bare, "callee"), following);
      case "AwaitExpression":
        return isLoader(child(bare, "argument"), following);
      case "ImportExpression":
        return NODE_MODULE.has(stringOf(child(bare, "source")) ?? "");
      default:
        return false;
    }
  };

  /**
   * `node:module` or a loader of it, handed on (`f(M.createRequire)`,
   * `f(createRequire(u))`): the host's loader, to code the reader can't
   * follow. A name bound to one is counted where it is handed on, unless the
   * binding is exported.
   */
  const loaderValueHandedOn = (node: Node, place: Place) => {
    if (
      node.type === "Identifier" &&
      (file.imports.has(nameOf(node)) || !isLocal(node) || !isReference(place))
    ) {
      // An import is counted where it is read; a global isn't one.
      return;
    }
    const bound =
      place.parent?.type === "VariableDeclarator" &&
      place.key === "init" &&
      !patternNames(unwrap(child(place.parent, "id"))).some((name) =>
        file.exported.has(name),
      );
    if (!bound && passedOn(place) && isLoader(node)) {
      uses.push({
        at: node.start,
        entry: source(place.parent ?? node),
        key: "exposesHost",
      });
    }
  };

  /**
   * Whether a global timer `node`, at `place`, is handed on, so no reader
   * sees what it is given (`setTimeout.bind(null, code)`, `const t =
   * setTimeout`, `(0, setTimeout)(code)`, `[code].forEach(setTimeout)`):
   * anything but called, called by `.call` or `.apply`, handed first to
   * `Reflect.apply` (each read in `call`), asked its type or compared.
   */
  const timerHandedOn = (node: Node, place: Place): boolean => {
    const { grand, key, parent } = place;
    if (parent?.type === "CallExpression" && key === "callee") {
      return false;
    } else if (parent?.type === "MemberExpression" && key === "object") {
      return !(
        parent.computed !== true &&
        (memberName(parent) === "call" || memberName(parent) === "apply") &&
        grand?.type === "CallExpression" &&
        unwrap(child(grand, "callee")) === parent
      );
    } else if (parent?.type === "CallExpression") {
      const callee = pathOf(unwrap(child(parent, "callee"))) ?? [];
      if (
        globalNamed(callee) === "Reflect.apply" &&
        global(callee[0] ?? "") &&
        unwrap(children(parent, "arguments")[0]) === node
      ) {
        return false;
      }
    }
    return !onlyTypeOf(place) && !onlyCompared(place);
  };

  /** Whether `node`, at `place`, is only asked its type: `typeof process`. */
  const onlyTypeOf = ({ parent }: Place): boolean =>
    parent?.type === "UnaryExpression" && parent.operator === "typeof";

  /**
   * The text `node` is pinned to, if any: a literal, a constant naming one,
   * or one worked out only from those, so a name built from pieces reads as
   * if spelled (`"__pro" + "to__"`, a template, `"a".concat("b")`,
   * `["a", "b"].join("")`, `"xa".slice(1)`, `m[0]`, `String("a")`). Each
   * node is worked out once; one too long or too deep to work out is marked
   * in `unpinnable`, so a name hidden past the limits still counts.
   */
  const pinnedStrings = new WeakMap<Node, string | undefined>();
  const unpinnable = new WeakSet<Node>();
  /** Set when a limit stops a reading, which then isn't remembered. */
  let limited = false;
  const PIN_LIMIT = 1 << 16;
  /** Characters and elements worked out in the whole file, at most. */
  const WORK_LIMIT = 1 << 24;
  let work = 0;
  const textOf = (node: Node | undefined, depth = 0): string | undefined => {
    const bare = unwrap(node);
    if (bare === undefined) {
      return undefined;
    }
    if (pinnedStrings.has(bare)) {
      return pinnedStrings.get(bare);
    }
    if (unpinnable.has(bare)) {
      // Cut off before: it stays any name, and is not worked out again.
      limited = true;
      return undefined;
    }
    if (depth > 512) {
      limited = true;
      unpinnable.add(bare);
      return undefined;
    }
    const outer = limited;
    limited = false;
    const text = pinnedHere(bare, depth);
    if (text !== undefined && bare.type !== "Literal") {
      work += text.length;
    }
    const kept =
      text !== undefined && text.length <= PIN_LIMIT && work <= WORK_LIMIT
        ? text
        : undefined;
    if (text !== undefined && kept === undefined) {
      limited = true;
    }
    if (limited) {
      unpinnable.add(bare);
    } else {
      pinnedStrings.set(bare, kept);
    }
    limited ||= outer;
    return kept;
  };
  /** Whether a string at `node` was cut off by a limit while worked out. */
  const pastLimits = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    return bare !== undefined && unpinnable.has(bare);
  };
  /** Hex digits a pinned bigint may have, at most. */
  const BIGINT_DIGITS = 4096;
  const digitsOf = (value: bigint) =>
    (value < 0n ? -value : value).toString(16).length;
  /** `a operator b` as JavaScript works it out, unless it throws. */
  const arithmetic = (
    operator: string,
    a: Other,
    b: Other,
  ): { value: Other } | undefined => {
    if (typeof a === "bigint" || typeof b === "bigint") {
      // Mixing a bigint with anything else throws, as do `/ 0n` and `** -1n`.
      if (
        typeof a !== "bigint" ||
        typeof b !== "bigint" ||
        ((operator === "/" || operator === "%") && b === 0n) ||
        (operator === "**" && b < 0n)
      ) {
        return undefined;
      }
      if (
        operator === "**" &&
        (a < -1n || a > 1n) &&
        BigInt(digitsOf(a)) * b > BigInt(BIGINT_DIGITS)
      ) {
        limited = true;
        return undefined;
      }
      const value = bigintStep(operator, a, b);
      if (value !== undefined && digitsOf(value) > BIGINT_DIGITS) {
        limited = true;
        return undefined;
      }
      return value === undefined ? undefined : { value };
    }
    const value = numberStep(operator, Number(a), Number(b));
    return value === undefined ? undefined : { value };
  };
  /**
   * The value other than a string `node` is pinned to, if any: a number,
   * `true`, `null`, `undefined`, a bigint, a constant naming one, a pinned
   * string's or array's `length`, or arithmetic on those.
   */
  const pinnedOthers = new WeakMap<Node, { value: Other } | undefined>();
  const unpinnableOthers = new WeakSet<Node>();
  const otherOf = (
    node: Node | undefined,
    depth: number,
  ): { value: Other } | undefined => {
    const bare = unwrap(node);
    if (bare === undefined) {
      return undefined;
    }
    if (pinnedOthers.has(bare)) {
      return pinnedOthers.get(bare);
    }
    if (unpinnableOthers.has(bare) || depth > 512) {
      limited = true;
      unpinnableOthers.add(bare);
      return undefined;
    }
    const outer = limited;
    limited = false;
    const other = otherHere(bare, depth);
    if (limited) {
      unpinnableOthers.add(bare);
    } else {
      pinnedOthers.set(bare, other);
    }
    limited ||= outer;
    return other;
  };
  const otherHere = (
    bare: Node,
    depth: number,
  ): { value: Other } | undefined => {
    switch (bare.type) {
      case "Literal": {
        const { value } = bare;
        if (
          typeof value === "number" ||
          typeof value === "boolean" ||
          typeof value === "bigint"
        ) {
          return { value };
        }
        return bare.raw === "null" ? { value: null } : undefined;
      }
      case "Identifier": {
        const name = nameOf(bare);
        if (name === "undefined" && global(name)) {
          return { value: undefined };
        }
        if (name === "NaN" && global(name)) {
          return { value: Number.NaN };
        }
        if (name === "Infinity" && global(name)) {
          return { value: Number.POSITIVE_INFINITY };
        }
        return otherOf(file.constant(name), depth + 1);
      }
      case "UnaryExpression": {
        if (bare.operator === "void") {
          return { value: undefined };
        }
        if (bare.operator !== "-" && bare.operator !== "+") {
          return undefined;
        }
        const argument = child(bare, "argument");
        const inner = otherOf(argument, depth + 1);
        if (typeof inner?.value === "bigint") {
          // `+1n` throws.
          return bare.operator === "-" ? { value: -inner.value } : undefined;
        }
        const number = numberOf(argument, depth + 1);
        if (number === undefined) {
          return undefined;
        }
        return { value: bare.operator === "-" ? -number : number };
      }
      case "BinaryExpression": {
        const operator = String(bare.operator);
        if (operator === "+") {
          // Only when no step is a string: then the chain is text. Each
          // step's sum is kept, so a step read later is not worked out again.
          const spine: Node[] = [];
          let next: Node | undefined = bare;
          while (next?.type === "BinaryExpression" && next.operator === "+") {
            spine.push(next);
            next = unwrap(child(next, "left"));
          }
          let sum = otherOf(next, depth + 1);
          for (const step of spine.reverse()) {
            if (sum !== undefined) {
              const part = otherOf(child(step, "right"), depth + 1);
              sum =
                part === undefined
                  ? undefined
                  : arithmetic("+", sum.value, part.value);
            }
            if (step !== bare && !limited) {
              pinnedOthers.set(step, sum);
            }
          }
          return sum;
        }
        if (!NUMBER_STEPS.has(operator)) {
          return undefined;
        }
        const left = child(bare, "left");
        const right = child(bare, "right");
        const a = otherOf(left, depth + 1);
        const b = otherOf(right, depth + 1);
        if (typeof a?.value === "bigint" || typeof b?.value === "bigint") {
          return a === undefined || b === undefined
            ? undefined
            : arithmetic(operator, a.value, b.value);
        }
        // A string operand is read as a number: `"2" * 1`.
        const x = a === undefined ? numberOf(left, depth + 1) : a.value;
        const y = b === undefined ? numberOf(right, depth + 1) : b.value;
        return (a === undefined && x === undefined) ||
          (b === undefined && y === undefined)
          ? undefined
          : arithmetic(operator, x, y);
      }
      case "MemberExpression": {
        if (
          bare.computed === true ||
          stringField(child(bare, "property"), "name") !== "length"
        ) {
          return undefined;
        }
        const object = child(bare, "object");
        const length = arrayShaped(object, depth + 1)
          ? textsOf(object, depth + 1, true)?.length
          : textOf(object, depth + 1)?.length;
        return length === undefined ? undefined : { value: length };
      }
      default:
        return undefined;
    }
  };
  /** Whether `node` is an array: a literal, or one `split`, `slice`, `concat` or `reverse` make. */
  const arrays = new WeakMap<Node, boolean>();
  const arrayShaped = (node: Node | undefined, depth: number): boolean => {
    const bare = unwrap(node);
    if (bare === undefined) {
      return false;
    }
    const known = arrays.get(bare);
    if (known !== undefined) {
      return known;
    }
    if (depth > 512) {
      limited = true;
      return false;
    }
    let shaped = bare.type === "ArrayExpression";
    if (bare.type === "Identifier") {
      shaped = arrayShaped(file.constant(nameOf(bare)), depth + 1);
    } else if (bare.type === "CallExpression") {
      const callee = unwrap(child(bare, "callee"));
      const method =
        callee?.type === "MemberExpression"
          ? methodOf(callee, depth + 1)
          : undefined;
      shaped =
        method === "split" ||
        (method !== undefined &&
          ARRAY_RESULTS.has(method) &&
          arrayShaped(child(callee, "object"), depth + 1));
    }
    arrays.set(bare, shaped);
    return shaped;
  };
  /** The name of the method `callee` reads, if pinned: `a.b`, `a["b"]`. */
  const methodOf = (callee: Node, depth: number): string | undefined =>
    callee.computed === true
      ? textOf(child(callee, "property"), depth)
      : stringField(child(callee, "property"), "name");
  /** Whether `node` is pinned to `undefined`: `undefined`, `void 0`. */
  const isUndefined = (node: Node | undefined, depth: number): boolean => {
    const other = otherOf(node, depth);
    return other !== undefined && other.value === undefined;
  };
  /** The number `node` is pinned to, as a method's count reads it. */
  const numberOf = (
    node: Node | undefined,
    depth: number,
  ): number | undefined => {
    const other = otherOf(node, depth);
    if (other !== undefined) {
      // A bigint count throws.
      return typeof other.value === "bigint" ? undefined : Number(other.value);
    }
    const text = textOf(node, depth + 1);
    return text === undefined ? undefined : Number(text);
  };
  const pinnedHere = (bare: Node, depth: number): string | undefined => {
    if (bare.type !== "BinaryExpression" || bare.operator !== "+") {
      const other = otherOf(bare, depth + 1);
      if (other !== undefined) {
        return String(other.value);
      }
    }
    switch (bare.type) {
      case "Literal":
        return typeof bare.value === "string" ? bare.value : undefined;
      case "TemplateLiteral": {
        let text = "";
        const parts = children(bare, "expressions");
        for (const [index, quasi] of children(bare, "quasis").entries()) {
          const piece = cooked(quasi);
          const part =
            index < parts.length ? textOf(parts[index], depth + 1) : "";
          if (piece === undefined || part === undefined) {
            return undefined;
          }
          text += piece + part;
          if (text.length > PIN_LIMIT) {
            return text;
          }
        }
        return text;
      }
      case "Identifier":
        return textOf(file.constant(nameOf(bare)), depth + 1);
      case "BinaryExpression": {
        if (bare.operator !== "+") {
          return undefined;
        }
        // Left to right: values add until the first string, then all is text.
        let sum: { value: Other } | undefined;
        let text: string | undefined;
        for (const piece of plusPieces(bare)) {
          const other =
            text === undefined ? otherOf(piece, depth + 1) : undefined;
          if (other !== undefined) {
            sum =
              sum === undefined
                ? other
                : arithmetic("+", sum.value, other.value);
            if (sum === undefined) {
              return undefined;
            }
            continue;
          }
          const part = textOf(piece, depth + 1);
          if (part === undefined) {
            return undefined;
          }
          text = `${text ?? (sum === undefined ? "" : String(sum.value))}${part}`;
          if (text.length > PIN_LIMIT) {
            return text;
          }
        }
        return text ?? (sum === undefined ? undefined : String(sum.value));
      }
      case "MemberExpression": {
        // `m[0]`, `"abc"[2]`, `["a", "b"][1]`.
        const index =
          bare.computed === true
            ? numberOf(child(bare, "property"), depth + 1)
            : undefined;
        if (index === undefined || !Number.isInteger(index) || index < 0) {
          return undefined;
        }
        const object = child(bare, "object");
        if (arrayShaped(object, depth + 1)) {
          return textsOf(object, depth + 1)?.[index];
        }
        return textOf(object, depth + 1)?.[index];
      }
      case "ArrayExpression":
        // An array read as text: its elements joined with commas.
        return textsOf(bare, depth + 1, true)?.join(",");
      case "CallExpression":
      case "NewExpression":
        return calledString(bare, depth);
      default:
        return undefined;
    }
  };
  /** A pure string method's result on pinned text and arguments. */
  const calledString = (bare: Node, depth: number): string | undefined => {
    const callee = unwrap(child(bare, "callee"));
    const args = children(bare, "arguments");
    if (
      callee?.type === "Identifier" &&
      nameOf(callee) === "String" &&
      global("String")
    ) {
      // `String("a")`, `new String("a")`.
      return args.length === 0 ? "" : textOf(args[0], depth + 1);
    }
    if (bare.type !== "CallExpression" || callee?.type !== "MemberExpression") {
      return undefined;
    }
    const method = methodOf(callee, depth + 1);
    const object = child(callee, "object");
    if (method === "join") {
      const texts = textsOf(object, depth + 1, true);
      // No separator, or `undefined`, joins with commas.
      const separator =
        args.length === 0 || isUndefined(args[0], depth + 1)
          ? ","
          : textOf(args[0], depth + 1);
      if (texts === undefined || separator === undefined) {
        return undefined;
      }
      const text = texts.join(separator);
      return text;
    }
    if (arrayShaped(object, depth + 1)) {
      // An array's own methods, never a string's on the array's text.
      if (method === "at") {
        const index = args.length === 0 ? 0 : numberOf(args[0], depth + 1);
        return index === undefined
          ? undefined
          : textsOf(object, depth + 1)?.at(index);
      }
      if (method === "toString") {
        return textsOf(object, depth + 1, true)?.join(",");
      }
      return method !== undefined && ARRAY_RESULTS.has(method)
        ? textsOf(bare, depth + 1, true)?.join(",")
        : undefined;
    }
    const receiver = textOf(object, depth + 1);
    if (receiver === undefined || method === undefined) {
      return undefined;
    }
    if (method === "concat") {
      const parts = textsOf(
        { elements: args, type: "ArrayExpression" } as unknown as Node,
        depth + 1,
      );
      return parts === undefined ? undefined : receiver + parts.join("");
    }
    if (!PURE_STRING_METHODS.has(method)) {
      return undefined;
    }
    const numeric = ![
      "normalize",
      "replace",
      "replaceAll",
      "toLocaleLowerCase",
      "toLocaleUpperCase",
    ].includes(method);
    const values: (number | string | undefined)[] = [];
    for (const [index, arg] of args.entries()) {
      const bareArg = unwrap(arg);
      const text = !numeric || (method.startsWith("pad") && index === 1);
      // `undefined` is the default, but `replace` reads it as text.
      const other = otherOf(bareArg, depth + 1);
      if (
        !method.startsWith("replace") &&
        other !== undefined &&
        other.value === undefined
      ) {
        values.push(undefined);
        continue;
      }
      // A pad's filler is text; every other argument of these is a count.
      const value = text
        ? textOf(bareArg, depth + 1)
        : numberOf(bareArg, depth + 1);
      if (value === undefined) {
        // A locale the gate can't pin may be any locale.
        limited ||= method.startsWith("toLocale");
        return undefined;
      }
      values.push(value);
    }
    const [count] = values;
    if (
      (method === "repeat" || method.startsWith("pad")) &&
      (typeof count !== "number" ||
        (method === "repeat" ? count * receiver.length : count) > PIN_LIMIT)
    ) {
      limited = typeof count === "number";
      return undefined;
    }
    const result = pureString(receiver, method, values);
    // A case that differs by locale, or a locale that throws, is any name.
    limited ||= result === undefined && method.startsWith("toLocale");
    return result;
  };
  /**
   * The texts of an array pinned to strings: a literal (its spreads of pinned
   * arrays or strings opened), a constant one only read, a pinned string's
   * `split`, and `slice`, `reverse` or `concat` of those. `holes` reads a
   * hole, `null` and `undefined` as "", as `join` does.
   */
  const unpinnableTexts = new WeakSet<Node>();
  const pinnedTexts = [
    new WeakMap<Node, string[] | undefined>(),
    new WeakMap<Node, string[] | undefined>(),
  ] as const;
  const textsOf = (
    node: Node | undefined,
    depth: number,
    holes = false,
  ): string[] | undefined => {
    const bare = unwrap(node);
    if (bare === undefined) {
      return undefined;
    }
    const memo = pinnedTexts[holes ? 1 : 0];
    if (memo.has(bare)) {
      return memo.get(bare);
    }
    if (unpinnableTexts.has(bare)) {
      limited = true;
      return undefined;
    }
    if (depth > 512) {
      limited = true;
      return undefined;
    }
    const outer = limited;
    limited = false;
    let texts = textsHere(bare, depth, holes);
    if (texts !== undefined && bare.type !== "Identifier") {
      let size = texts.length;
      for (const text of texts) {
        size += text.length;
      }
      work += size;
      if (size > PIN_LIMIT || work > WORK_LIMIT) {
        limited = true;
        texts = undefined;
      }
    }
    if (limited) {
      unpinnableTexts.add(bare);
    } else {
      memo.set(bare, texts);
    }
    limited ||= outer;
    return texts;
  };
  const textsHere = (
    bare: Node,
    depth: number,
    holes: boolean,
  ): string[] | undefined => {
    if (bare.type === "Identifier") {
      return file.textOnly(nameOf(bare))
        ? textsOf(file.constant(nameOf(bare)), depth + 1, holes)
        : undefined;
    }
    if (bare.type === "CallExpression") {
      const callee = unwrap(child(bare, "callee"));
      if (callee?.type !== "MemberExpression" || callee.computed === true) {
        return undefined;
      }
      const method = stringField(child(callee, "property"), "name");
      const object = child(callee, "object");
      const args = children(bare, "arguments");
      if (method === "split") {
        const text = textOf(object, depth + 1);
        if (text === undefined) {
          return undefined;
        }
        const separator = textOf(args[0], depth + 1);
        const count =
          args.length > 1 ? numberOf(args[1], depth + 1) : undefined;
        return separator === undefined ||
          args.length > 2 ||
          (args.length > 1 && count === undefined)
          ? undefined
          : text.split(separator, count);
      }
      const texts = textsOf(object, depth + 1, holes);
      if (texts === undefined) {
        return undefined;
      }
      if (method === "reverse" && args.length === 0) {
        return [...texts].reverse();
      }
      if (method === "slice") {
        const [start, end] = args.map((arg) => numberOf(arg, depth + 1));
        return args.length <= 2 &&
          (args[0] === undefined || start !== undefined) &&
          (args[1] === undefined || end !== undefined)
          ? texts.slice(start, end)
          : undefined;
      }
      if (method === "concat") {
        const out = [...texts];
        for (const arg of args) {
          const inner = textsOf(arg, depth + 1, holes);
          const one = inner === undefined ? textOf(arg, depth + 1) : undefined;
          if (inner === undefined && one === undefined) {
            return undefined;
          }
          out.push(...(inner ?? [one ?? ""]));
        }
        return out;
      }
      return undefined;
    }
    if (bare.type !== "ArrayExpression") {
      return undefined;
    }
    const out: string[] = [];
    let size = 0;
    for (const element of children(bare, "elements")) {
      const value = unwrap(element);
      if (value?.type === "SpreadElement") {
        const spread = child(value, "argument");
        const inner = textsOf(spread, depth + 1);
        const text = inner === undefined ? textOf(spread, depth + 1) : "";
        if (inner === undefined && text === undefined) {
          return undefined;
        }
        // A string spreads into its characters.
        out.push(...(inner ?? [...(text ?? "")]));
      } else if (
        holes &&
        (value === undefined ||
          (value.type === "Literal" && value.value === null) ||
          (value.type === "Identifier" && nameOf(value) === "undefined"))
      ) {
        out.push("");
      } else {
        // A hole read as an element is `undefined`, as a key "undefined".
        const text =
          value === undefined ? "undefined" : textOf(value, depth + 1);
        if (text === undefined) {
          return undefined;
        }
        out.push(text);
      }
      size += out.at(-1)?.length ?? 0;
      if (out.length > PIN_LIMIT || size > PIN_LIMIT) {
        limited = true;
        return undefined;
      }
    }
    return out;
  };

  /** The string `node` is pinned to, if any: never a number or other value read as text. */
  const stringOf = (node: Node | undefined, depth = 0): string | undefined =>
    otherOf(node, depth) === undefined ? textOf(node, depth) : undefined;

  /** The elements of the array `node` is pinned to, if any. */
  const elementsOf = (
    node: Node | undefined,
    depth = 0,
  ): (Node | undefined)[] | undefined => {
    const bare = depth > 8 ? undefined : unwrap(node);
    switch (bare?.type) {
      case "ArrayExpression":
        return children(bare, "elements");
      case "Identifier":
        return file.readOnly(nameOf(bare))
          ? elementsOf(file.constant(nameOf(bare)), depth + 1)
          : undefined;
      default:
        return undefined;
    }
  };

  /**
   * Whether `node` builds a string from pieces, as `"proc" + "esses"` or a
   * template with a substitution: a name made so a reader can't see it.
   */
  const builtString = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    switch (bare?.type) {
      case "TemplateLiteral":
        return children(bare, "expressions").length > 0;
      case "BinaryExpression":
        return (
          bare.operator === "+" &&
          [child(bare, "left"), child(bare, "right")].some(
            (side) =>
              stringOf(side) !== undefined ||
              builtString(side) ||
              unwrap(side)?.type === "TemplateLiteral",
          )
        );
      default:
        return false;
    }
  };

  /** The text a string built only from literals spells: `"brow" + "ser"`. */
  const pinnedText = (node: Node | undefined): string | undefined =>
    textOf(node);

  /** Whether the string at `place` is a piece of one built around it. */
  const partOfBuilt = ({ parent }: Place): boolean =>
    (parent?.type === "BinaryExpression" && parent.operator === "+") ||
    parent?.type === "TemplateLiteral";

  /**
   * A trap's or network member's name built from literal pieces
   * (`"__pro" + "to__"`), read as if spelled: on the outermost piece, wherever it can become a key.
   */
  const builtTrap = (node: Node, place: Place): void => {
    const text = pinnedText(node);
    if (text === undefined && pastLimits(node)) {
      // Too long or deep to work out: it could spell any name.
      uses.push(
        { at: node.start, entry: source(place.parent ?? node), key: "eval" },
        {
          at: node.start,
          entry: source(place.parent ?? node),
          key: "patchesShared",
        },
      );
      return;
    }
    if (node.type !== "TemplateLiteral" && node.type !== "BinaryExpression") {
      // `["org", "freedesktop", "systemd1"].join(".")`.
      services(node, text ?? "");
    }
    if (
      text !== undefined &&
      (NETWORK_MEMBERS.has(text) || text === "showNotification") &&
      !onlyCompared(place)
    ) {
      // `Reflect.get(navigator, "send" + "Beacon")`.
      uses.push({ at: node.start, key: "network" });
    }
    if (
      text !== undefined &&
      spellsTrap(text) &&
      !isConstructorKey(place) &&
      !onlyCompared(place) &&
      !(place.parent?.type === "SwitchCase" && place.key === "test")
    ) {
      uses.push({
        at: node.start,
        entry: source(place.parent ?? node),
        key: trapKey(text),
      });
    }
  };

  /** The literal text in a string built from parts: `["de", "View"]` in `"de" + x + "View"`. */
  const literalParts = (node: Node | undefined, depth = 0): string[] => {
    const bare = depth > 8 ? undefined : unwrap(node);
    switch (bare?.type) {
      case "TemplateLiteral":
        return children(bare, "quasis").map((quasi) => cooked(quasi) ?? "");
      case "BinaryExpression":
        return [
          ...literalParts(child(bare, "left"), depth + 1),
          ...literalParts(child(bare, "right"), depth + 1),
        ];
      default:
        return [stringOf(bare) ?? ""];
    }
  };

  /**
   * Whether a string built at run time, `node`, may spell a member that
   * reaches a window: `"default" + "View"`, `["default", "View"].join("")`
   * or `"defaultVie".concat("w")`, also bound to a `const`, whose literal
   * text spells part of one; or any of `String`'s `fromCharCode(…)`, whose text no
   * reader sees.
   */
  const buildsWindowName = (node: Node | undefined, depth = 0): boolean => {
    const bare = depth > 8 ? undefined : unwrap(node);
    if (bare?.type === "Identifier") {
      return buildsWindowName(file.constant(nameOf(bare)), depth + 1);
    } else if (bare?.type === "CallExpression") {
      const callee = unwrap(child(bare, "callee"));
      const method =
        callee?.type === "MemberExpression" ? memberName(callee) : undefined;
      const object = unwrap(child(callee, "object"));
      const [first, ...rest] = children(bare, "arguments");
      switch (method) {
        case "fromCharCode":
        case "fromCodePoint":
          return pathOf(object)?.join(".") === "String" && global("String");
        case "join":
          return (
            object?.type === "ArrayExpression" &&
            spellsWindowName([
              ...children(object, "elements").map(
                (element) => stringOf(element) ?? "",
              ),
              first === undefined ? "," : (stringOf(first) ?? ""),
            ])
          );
        case "concat":
          return spellsWindowName(
            [object, first, ...rest].map((part) => stringOf(part) ?? ""),
          );
        default:
          return false;
      }
    }
    return builtString(bare) && spellsWindowName(literalParts(bare));
  };

  /** The text a string built from parts starts with, `"s"` in `"s" + x`. */
  const leadingText = (node: Node | undefined, depth = 0): string => {
    const bare = depth > 8 ? undefined : unwrap(node);
    switch (bare?.type) {
      case "TemplateLiteral":
        return cooked(children(bare, "quasis")[0]) ?? "";
      case "BinaryExpression":
        return (
          stringOf(child(bare, "left")) ??
          leadingText(child(bare, "left"), depth + 1)
        );
      default:
        return stringOf(bare) ?? "";
    }
  };

  /** The program an argv `node` starts, or `{}`. */
  const programOf = (node: Node | undefined, depth = 0): string => {
    const [first, second] = elementsOf(node) ?? [];
    if (first?.type === "SpreadElement" && depth < 8) {
      return programOf(child(first, "argument"), depth + 1);
    }
    const program = stringOf(first) ?? COMPUTED;
    // `domicile exec curl` starts curl.
    return program === "domicile" &&
      second !== undefined &&
      ["exec", "inhibit-idle", undefined].includes(stringOf(second))
      ? COMPUTED
      : program;
  };

  /** A property's key as written, or undefined when it is built. */
  const keyOf = (property: Node | undefined): string | undefined => {
    if (property?.type !== "Property") {
      return undefined;
    }
    const key = child(property, "key");
    return property.computed === true
      ? stringOf(key)
      : (stringField(key, "name") ?? stringOf(key));
  };

  /** Whether `node` is the process's own environment, `process.env`. */
  const isProcessEnv = (node: Node | undefined): boolean => {
    const path = pathOf(unwrap(node)) ?? [];
    return (
      globalNamed(path) === "process.env" &&
      isGlobal(unwrap(node), path, "process")
    );
  };

  /**
   * Whether a start's options may run a file other than the program it
   * names: options the reader can't see, a spread or built key, a `shell`
   * other than `false` (`{ shell: "/tmp/x" }` runs `/tmp/x -c git`, and any
   * shell runs what the arguments spell), or an `env` that sets anything
   * (`PATH` picks the file a bare name runs, `LD_PRELOAD` loads one into
   * it). An `env` of `process.env`, or a literal of only its spread, sets
   * nothing new. `undefined` sets nothing.
   */
  const runsOther = (options: Node | undefined): boolean => {
    const bare = unwrap(options);
    if (bare === undefined) {
      return false;
    } else if (bare.type !== "ObjectExpression") {
      return true;
    }
    return children(bare, "properties").some((property) => {
      const key = keyOf(property);
      const value = unwrap(child(property, "value"));
      if (key === undefined) {
        return true;
      } else if (key === "shell") {
        return !(value?.type === "Literal" && value.value === false);
      } else if (key !== "env") {
        return false;
      }
      const env = value;
      if (isProcessEnv(env)) {
        return false;
      } else if (env?.type !== "ObjectExpression") {
        return true;
      }
      return children(env, "properties").some(
        (entry) =>
          entry?.type !== "SpreadElement" ||
          !isProcessEnv(child(entry, "argument")),
      );
    });
  };

  /**
   * Whether a start's options surely give it an environment of its own: an
   * object literal whose `env` is an object literal or `process.env` (whose
   * read counts as `{}` by itself), with no spread or built key after it
   * that could take it back. A start without one
   * inherits every variable of the process (`env` `{}`), as does one whose
   * `env` is `undefined`, `null` or a value the reader can't see.
   */
  const givesEnv = (options: Node | undefined): boolean => {
    const bare = unwrap(options);
    if (bare?.type !== "ObjectExpression") {
      return false;
    }
    const keys = children(bare, "properties").map(keyOf);
    const at = keys.lastIndexOf("env");
    return (
      at !== -1 &&
      !keys.slice(at + 1).includes(undefined) &&
      (unwrap(child(children(bare, "properties")[at], "value"))?.type ===
        "ObjectExpression" ||
        isProcessEnv(child(children(bare, "properties")[at], "value")))
    );
  };

  /**
   * `program` as a start runs it: a path that isn't absolute (`./tool`,
   * `bin/tool`) is found from the start's `cwd`, so a `cwd` option picks the
   * file it runs. A bare name is found on `PATH`, which `runsOther` reads.
   */
  const fromCwd = (program: string, options: (Node | undefined)[]) =>
    program.includes("/") &&
    !program.startsWith("/") &&
    options.some((option) =>
      children(unwrap(option), "properties").some(
        (property) => keyOf(property) === "cwd",
      ),
    )
      ? COMPUTED
      : program;

  /** What `node` names as a dotted path, `process.env`, if it is one. */
  const pathOf = (node: Node | undefined): string[] | undefined => {
    const bare = unwrap(node);
    if (isWindowRoot(bare)) {
      // `frame.contentWindow.eval`: as `globalThis.eval`.
      return ["globalThis"];
    }
    switch (bare?.type) {
      case "Identifier":
        // A local `top` is no window: a name no global object has.
        return [
          WINDOW_SELVES.has(nameOf(bare)) && isLocal(bare)
            ? `${nameOf(bare)} (local)`
            : nameOf(bare),
        ];
      case "MetaProperty":
        return [
          `${nameOf(child(bare, "meta"))}.${nameOf(child(bare, "property"))}`,
        ];
      case "ThisExpression":
        // In a sloppy script's plain function, `this` is the global object.
        return [file.globalThis.has(bare) ? "globalThis" : "this"];
      case "MemberExpression": {
        const object = pathOf(child(bare, "object"));
        const property = memberName(bare);
        return object === undefined || property === undefined
          ? undefined
          : [...object, property];
      }
      default:
        return undefined;
    }
  };

  /** The member `node` reads, if the tree pins it: `a.b` or `a["b"]`. */
  const memberName = (node: Node): string | undefined =>
    node.computed === true
      ? stringOf(child(node, "property"))
      : stringField(child(node, "property"), "name");

  /**
   * Whether `target` is provably no `<body>` or `<frameset>`, the elements
   * that forward window handlers such as `onresize` to their window: a
   * constructed object, a made element of another tag, or a member of one.
   */
  const isNoBody = (target: Node | undefined, depth = 0): boolean => {
    const bare = unwrap(target);
    if (bare === undefined || depth > 8) {
      return false;
    }
    if (bare.type === "NewExpression") {
      return true;
    }
    if (bare.type === "CallExpression") {
      const callee = unwrap(child(bare, "callee"));
      const made =
        callee?.type === "MemberExpression"
          ? memberName(callee)
          : stringField(callee, "name");
      const tag = stringOf(children(bare, "arguments")[0]);
      return (
        made === "createElement" &&
        tag !== undefined &&
        !/^(body|frameset)$/i.test(tag)
      );
    }
    if (bare.type === "MemberExpression") {
      return isNoBody(child(bare, "object"), depth + 1);
    }
    if (bare.type === "Identifier" && isLocal(bare)) {
      return isNoBody(file.constant(nameOf(bare)), depth + 1);
    }
    return false;
  };

  const listenersRead: { value?: Listeners; reading: boolean } = {
    reading: false,
  };
  /**
   * The file's listeners, read at their first use. While they are read none
   * is known, so a window reached through a listener's event is no other
   * listener's target.
   */
  const listenerEvents = (): Listeners => {
    if (listenersRead.value === undefined && !listenersRead.reading) {
      listenersRead.reading = true;
      listenersRead.value = listenerEventNames(program, {
        isLocal,
        isNoBody,
        isWindow: (target) =>
          target === undefined ||
          (target.type === "Literal" && target.value === null) ||
          (target.type === "Identifier" &&
            nameOf(target) === "undefined" &&
            !isLocal(target)) ||
          isGlobalObject(target),
        memberName,
      });
      listenersRead.reading = false;
    }
    return listenersRead.value ?? NO_LISTENERS;
  };

  /**
   * Whether `node` is an event heard as `kind`: a listener's, or the legacy
   * global `event` (also `window.event`), the one being dispatched.
   */
  const isEvent = (
    node: Node | undefined,
    kind: "any" | "current" | "target",
  ): boolean => {
    const bare = unwrap(node);
    return (
      isHeard(listenerEvents()[kind], bare) ||
      (bare?.type === "Identifier" &&
        nameOf(bare) === "event" &&
        global("event") &&
        !isLocal(bare)) ||
      (bare?.type === "MemberExpression" &&
        memberName(bare) === "event" &&
        isGlobalObject(unwrap(child(bare, "object")))) ||
      // A React event's own: the same event's, with the same windows.
      (bare?.type === "MemberExpression" &&
        memberName(bare) === "nativeEvent" &&
        isEvent(child(bare, "object"), kind))
    );
  };

  /**
   * Whether `event`'s member `name` is a window: its `source` or `view`, or
   * its `currentTarget`, `target` or `srcElement` where it is the window's,
   * or any by a key the reader can't pin.
   */
  const isEventWindow = (name: string | undefined, event: Node | undefined) =>
    isEvent(event, "any") &&
    (name === undefined ||
      (name !== "composedPath" &&
        isEventWindowKey(name, {
          current: isEvent(event, "current"),
          target: isEvent(event, "target"),
        })));

  /** Whether a member's key is a number: `frames[0]`. */
  const numericKey = (member: Node): boolean => {
    const key = unwrap(child(member, "property"));
    return (
      member.computed === true &&
      ((key?.type === "Literal" && typeof key.value === "number") ||
        /^\d+$/u.test(stringOf(key) ?? ""))
    );
  };

  /** Whether `key` names a member that reaches a window: `"defaultView"`, or one built to. */
  const isWindowKey = (key: Node | undefined): boolean =>
    WINDOW_MEMBERS.includes(stringOf(key) ?? "") || buildsWindowName(key);

  /** Whether `node` is a prototype: `X.prototype`, `x.__proto__`, `Object.getPrototypeOf(x)`. */
  const isPrototype = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    if (bare?.type === "Identifier") {
      return prototypes.names.has(nameOf(bare));
    } else if (bare?.type === "MemberExpression") {
      const name = memberName(bare);
      return name === "prototype" || name === "__proto__";
    }
    return (
      bare?.type === "CallExpression" &&
      memberName(unwrap(child(bare, "callee")) ?? bare) === "getPrototypeOf"
    );
  };

  /**
   * The names bound to a prototype (`const p = X.prototype`,
   * `p = Object.getPrototypeOf(p)`, and names bound to those), each of whose
   * uses counts as the prototype's own, and the values so bound. By name, so
   * a shadowing name counts too.
   */
  const prototypes = { bound: new Set<Node>(), names: new Set<string>() };
  const bind = (target: Node | undefined, value: Node | undefined) => {
    const bare = unwrap(value);
    if (
      target?.type !== "Identifier" ||
      bare === undefined ||
      !isPrototype(bare)
    ) {
      return false;
    }
    prototypes.bound.add(bare);
    const added = !prototypes.names.has(nameOf(target));
    prototypes.names.add(nameOf(target));
    return added;
  };
  /** The names an `export let`, `var` or `const` declares, anywhere. */
  const exported = new Set<string>();
  const collectExports = (node: Node, place: Place) => {
    if (
      node.type === "VariableDeclarator" &&
      place.grand?.type === "ExportNamedDeclaration"
    ) {
      // `export let P`, `export let { q: P } = …`, `export let [P] = …`.
      for (const name of patternNames(child(node, "id"))) {
        exported.add(name);
      }
    }
    walkChildren(node, place, collectExports);
  };
  const bindAll = (node: Node, place: Place): boolean => {
    let more = false;
    // An exported name is read in other files, which don't follow it, so
    // binding a prototype to one hands it on.
    if (
      node.type === "VariableDeclarator" &&
      place.grand?.type !== "ExportNamedDeclaration"
    ) {
      more = bind(child(node, "id"), child(node, "init"));
    } else if (
      node.type === "AssignmentExpression" &&
      stringField(node, "operator") === "=" &&
      // `export let P; P = proto` hands it on as well.
      !(
        child(node, "left")?.type === "Identifier" &&
        exported.has(nameOf(child(node, "left")))
      )
    ) {
      more = bind(child(node, "left"), child(node, "right"));
    }
    let inner = false;
    walkChildren(node, place, (next, nextPlace) => {
      inner = bindAll(next, nextPlace) || inner;
    });
    return more || inner;
  };

  /** Whether `node` is the environment's object: `process.env` and its kin. */
  const isEnvironment = (node: Node | undefined): boolean => {
    const path = pathOf(node);
    if (path === undefined) {
      return false;
    }
    const [root = "", ...rest] = path;
    const imported = global(root) ? undefined : file.imports.get(root);
    if (
      imported !== undefined &&
      (PROCESS.has(imported.source) || imported.source === "bun")
    ) {
      // `import { env }`, or `import process` then `process.env`; `bun`'s
      // likewise. Another name's `env`, `import { $ } from "bun"` then
      // `$.env(o)`, is that name's.
      return imported.name === "env"
        ? rest.length === 0
        : (imported.name === "*" || imported.name === "default") &&
            rest.length === 1 &&
            rest[0] === "env";
    }
    const named = (GLOBAL_OBJECTS.has(root) && global(root) ? rest : path).join(
      ".",
    );
    return (
      (named === "process.env" && global("process")) ||
      (named === "Bun.env" && global("Bun")) ||
      named === "import.meta.env"
    );
  };

  /** Which of `STARTERS` a call's `callee` is, by its import or `all.exec`. */
  const starterOf = (callee: Node | undefined) => {
    const all = importOf(child(callee, "object"));
    const from =
      importOf(callee) ??
      (all?.name === "*"
        ? { name: callee && memberName(callee), source: all.source }
        : undefined);
    return STARTERS.find(
      ({ module, names }) =>
        module.test(from?.source ?? "") && names.test(from?.name ?? ""),
    );
  };

  /** Whether `node` is a desktop's `processes`: `processes` or `x.processes`. */
  const isProcesses = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    return (
      (bare?.type === "Identifier" && bare.name === "processes") ||
      (bare?.type === "MemberExpression" && memberName(bare) === "processes")
    );
  };

  /** The module and name an identifier was imported as, if it was. */
  const importOf = (node: Node | undefined) => {
    const bare = unwrap(node);
    const name =
      bare?.type === "Identifier" ? stringField(bare, "name") : undefined;
    return name === undefined ? undefined : file.imports.get(name);
  };

  /** `"file"` or `"write"` when `node` is Bun's `file` or `write`. */
  const bunFileOf = (node: Node | undefined): string | undefined => {
    const path = pathOf(node) ?? [];
    const named = globalNamed(path);
    const from = importOf(node);
    if (
      (named === "Bun.file" || named === "Bun.write") &&
      isGlobal(node, path, "Bun")
    ) {
      return named.slice("Bun.".length);
    } else if (
      from?.source === "bun" &&
      (from.name === "file" || from.name === "write")
    ) {
      return from.name;
    }
    return undefined;
  };

  /**
   * Whether `node` names a local file for `Bun.file` or `Bun.write`, not an
   * `s3://` object: a string with no scheme, a path built by `node:path`,
   * `import.meta`'s own paths, a template that starts with one, a relative
   * `new URL(…, import.meta.url)`, a `const` bound to one, or (as `write`'s
   * target) a `Bun.file` the reader checks on its own.
   */
  const isLocalFile = (
    node: Node | undefined,
    target: boolean,
    depth = 0,
  ): boolean => {
    const bare = depth > 8 ? undefined : unwrap(node);
    const text = bare === undefined ? undefined : stringOf(bare);
    if (text !== undefined) {
      return !/^[a-z][\w+.-]*:/iu.test(text);
    }
    switch (bare?.type) {
      case "TemplateLiteral": {
        const [lead] = children(bare, "quasis");
        const [inner] = children(bare, "expressions");
        return (
          /^\.{0,2}\//u.test(cooked(lead) ?? "") ||
          ((cooked(lead) ?? "") === "" && isLocalFile(inner, false, depth + 1))
        );
      }
      case "Identifier":
        return isLocalFile(file.constant(nameOf(bare)), false, depth + 1);
      case "MemberExpression":
        return (
          pathOf(child(bare, "object"))?.join(".") === "import.meta" &&
          ["dir", "dirname", "path"].includes(memberName(bare) ?? "")
        );
      case "CallExpression": {
        const callee = unwrap(child(bare, "callee"));
        const from =
          importOf(callee) ?? importOf(unwrap(child(callee, "object")));
        if (from?.source === "node:path" || from?.source === "path") {
          const method =
            callee?.type === "MemberExpression"
              ? memberName(callee)
              : from.name;
          // `join`, `resolve` and `normalize` collapse `s3://` to `s3:/`;
          // `dirname`, `format` and the rest keep it, so their every
          // argument must be local too.
          return (
            method === "join" ||
            method === "resolve" ||
            method === "normalize" ||
            children(bare, "arguments").every((argument) =>
              isLocalFile(argument, false, depth + 1),
            )
          );
        }
        return target && bunFileOf(callee) === "file";
      }
      case "NewExpression": {
        const [relative, base] = children(bare, "arguments");
        return (
          pathOf(child(bare, "callee"))?.join(".") === "URL" &&
          global("URL") &&
          isLocalFile(relative, false, depth + 1) &&
          pathOf(base)?.join(".") === "import.meta.url"
        );
      }
      default:
        return false;
    }
  };

  /** The environment variable `node`, the environment's object, reads here. */
  const variableOf = (node: Node, { key, parent }: Place): string[] => {
    if (
      parent?.type === "MemberExpression" &&
      key === "object" &&
      unwrap(child(parent, "object")) === node
    ) {
      return [memberName(parent) ?? COMPUTED];
    } else if (
      parent?.type === "VariableDeclarator" &&
      key === "init" &&
      child(parent, "id")?.type === "ObjectPattern"
    ) {
      return children(child(parent, "id"), "properties").map((property) =>
        property?.type === "Property" && property.computed !== true
          ? (stringField(child(property, "key"), "name") ??
            stringOf(child(property, "key")) ??
            COMPUTED)
          : COMPUTED,
      );
    } else {
      return [COMPUTED];
    }
  };

  /**
   * The program a shell command runs, when the shell reads nothing into it
   * but words: none holds a separator (`;`, a newline), `$(…)`, a glob,
   * `~`, a quote, or (in the first) `=`, which makes `a=b git` set `a`.
   * Words part at spaces alone: Bun's shell keeps a tab in its word, and
   * neither shell takes a no-break space or other Unicode space as one.
   */
  const inertCommand = (command: string): string | undefined => {
    const program = /^[ \n]*[\w@%+:,./-]+(?: +[\w@%+=:,./-]+)*[ \n]*$/u.test(
      command,
    )
      ? command.trim().split(/[ \n]/u)[0]
      : undefined;
    return program === undefined || SHELL_RUNNERS.has(program)
      ? undefined
      : program;
  };

  /** The program a `child_process` function call starts. */
  const childProcessProgram = (name: string, argument: Node | undefined) => {
    if (["spawn", "spawnSync", "execFile", "execFileSync"].includes(name)) {
      return stringOf(argument) ?? COMPUTED;
    } else if (["exec", "execSync"].includes(name)) {
      // A shell runs the string: see `inertCommand`.
      return inertCommand(stringOf(argument) ?? "") ?? COMPUTED;
    } else {
      return COMPUTED;
    }
  };

  /** Uses a call or `new` makes. */
  const call = (node: Node) => {
    const callee = unwrap(child(node, "callee"));
    const [first] = children(node, "arguments");
    const timed = timerCallback(node);
    if (timed !== undefined && !plainCallback(timed)) {
      // `setTimeout(o.m)`: a timer calls it with the window as `this`, so
      // a method, or a function the reader can't see, is handed the window.
      uses.push(
        { at: timed.start, entry: source(timed), key: "globals" },
        { at: timed.start, entry: source(timed), key: "exposesHost" },
      );
    }
    const path = pathOf(callee) ?? [];
    const named = globalNamed(path);
    const from = importOf(callee);
    const bunFile = bunFileOf(callee);
    const hook = callee?.type === "MemberExpression" ? memberName(callee) : "";
    if (
      (named === "Object.assign" ||
        named === "Object.defineProperty" ||
        named === "Object.defineProperties" ||
        named === "Reflect.set" ||
        named === "Reflect.defineProperty") &&
      (isBuiltIn(first) || isEnvironment(first)) &&
      !isPrototype(first)
    ) {
      // `Object.assign(require("node:fs/promises"), { readFile })`: a
      // write to what every file shares, by another name.
      uses.push({ at: node.start, entry: source(node), key: "patchesShared" });
    }
    if (isPluginHook(hook)) {
      // A bundler plugin's hook: what it answers is loaded as code.
      uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
    }
    if (named === "importScripts") {
      // A worker fetches each script and runs it. A literal path beside
      // this file is read like an import of it; anything else, a URL or a
      // name built at run time, is code from a place no reader follows.
      // Counted whether or not the name is the global.
      file.counted.add(callee);
      const scripts = children(node, "arguments");
      const paths = scripts.map((script) =>
        script?.type === "SpreadElement" ? undefined : stringOf(script),
      );
      if (paths.every((path) => path !== undefined && SCRIPT_PATH.test(path))) {
        for (const path of paths) {
          imported(node, path?.startsWith(".") ? path : `./${path}`, false);
        }
      } else {
        uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
      }
    }
    if (hook === "open" && opensWindow(node)) {
      // `document.open(url, name, features)`: a new window, as `open`.
      uses.push({ at: node.start, entry: source(node), key: "globals" });
    }
    if (bunFile !== undefined && !isLocalFile(first, bunFile === "write")) {
      // `Bun.file("s3://b/k", { endpoint })`: S3, at any endpoint.
      uses.push({ at: node.start, key: "network" });
    }
    if (
      ((named === "Bun.spawn" || named === "Bun.spawnSync") &&
        isGlobal(callee, path, "Bun")) ||
      (from?.source === "bun" &&
        (from.name === "spawn" || from.name === "spawnSync"))
    ) {
      file.counted.add(callee);
      file.counted.add(unwrap(child(callee, "object")));
      const options = unwrap(first);
      let command = first;
      let settings = children(node, "arguments")[1];
      if (options?.type === "ObjectExpression") {
        // Bun takes the last `cmd`: name one only when it is the only one,
        // with no spread or built key that could carry another.
        const properties = children(options, "properties");
        const keys = properties.map(keyOf);
        const only =
          !keys.includes(undefined) &&
          keys.filter((key) => key === "cmd").length === 1;
        command = only
          ? child(properties[keys.indexOf("cmd")], "value")
          : undefined;
        settings = options;
      }
      uses.push({
        at: node.start,
        entry: runsOther(settings)
          ? COMPUTED
          : fromCwd(programOf(command), [settings]),
        key: "programs",
      });
      // Bun reads a second argument only after an argv array: a first one
      // of any other kind is the options, whatever follows.
      if (
        options?.type === "ObjectExpression" ||
        options?.type === "ArrayExpression"
          ? !givesEnv(settings)
          : true
      ) {
        uses.push({ at: node.start, entry: COMPUTED, key: "env" });
      }
    } else if (
      callee?.type === "MemberExpression" &&
      callee.computed !== true &&
      STARTS.has(stringField(child(callee, "property"), "name") ?? "") &&
      (isProcesses(child(callee, "object")) ||
        // The SDK's own `host.spawn(argv)`.
        (memberName(callee) === "spawn" &&
          (pathOf(unwrap(child(callee, "object"))) ?? []).at(-1) === "host"))
    ) {
      file.started.add(unwrap(child(callee, "object")));
      uses.push({ at: node.start, entry: programOf(first), key: "programs" });
    } else if (starterOf(callee) !== undefined) {
      // By its program too, so a second call isn't hidden by the import.
      uses.push({
        at: node.start,
        entry:
          first?.type === "ArrayExpression"
            ? programOf(first)
            : (stringOf(first) ?? COMPUTED),
        key: "programs",
      });
    } else if (
      callee?.type === "MemberExpression" &&
      START_REQUESTS.has(memberName(callee) ?? "")
    ) {
      file.started.add(callee);
      uses.push({
        at: node.start,
        entry: memberName(callee) === "NewTabRun" ? COMPUTED : programOf(first),
        key: "programs",
      });
    } else if (EVALUATORS.has(named ?? "") && global(named ?? "")) {
      uses.push({ at: node.start, entry: source(node), key: "eval" });
      file.counted.add(callee);
    } else if (
      callee?.type === "MemberExpression" &&
      stringField(child(callee, "property"), "name") === "executeJavaScript"
    ) {
      uses.push({ at: node.start, entry: source(node), key: "eval" });
    } else if (
      node.type === "NewExpression" &&
      workerOf(callee) !== undefined
    ) {
      file.counted.add(callee);
      if (
        !isFileScript(first) ||
        !onlyFileOptions(children(node, "arguments")[1])
      ) {
        uses.push({ at: node.start, entry: source(node), key: "eval" });
      }
    } else if (
      callee?.type === "MemberExpression" &&
      memberName(callee) === "register" &&
      pathOf(child(callee, "object"))?.at(-1) === "serviceWorker"
    ) {
      if (!isFileScript(first, ROOTED_SCRIPT)) {
        uses.push({ at: node.start, entry: source(node), key: "eval" });
      }
    } else if (
      callee?.type === "MemberExpression" &&
      memberName(callee) === "addModule"
    ) {
      // A worklet's module (`CSS.paintWorklet`, `audioWorklet`,
      // `sharedStorage.worklet`), read as a worker's script is.
      if (!isFileScript(first)) {
        uses.push({ at: node.start, entry: source(node), key: "eval" });
      }
    } else if (
      callee?.type === "MemberExpression" &&
      makesScript(memberName(callee), (index) =>
        stringOf(children(node, "arguments")[index]),
      )
    ) {
      // `document.createElement("script")`: whatever text or `src` it is
      // given runs, set out of the reader's view.
      uses.push({ at: node.start, entry: source(node), key: "eval" });
    } else if (
      ELEMENT_FACTORIES.has(pathOf(callee)?.at(-1) ?? "") &&
      stringOf(first)?.toLowerCase() === "script"
    ) {
      // `createElement("script", …)`, `jsx("script", …)`: React renders a
      // script, and runs it.
      uses.push({ at: node.start, entry: source(node), key: "eval" });
    } else if (timed !== undefined && !isFunction(timed)) {
      // A browser's timer runs a string as code, and anything but a
      // function is made one (`setTimeout(code)`, `setTimeout(o)` whose
      // `toString` gives code).
      uses.push({ at: node.start, entry: source(node), key: "eval" });
    } else if (
      REFLECTS.has(named) &&
      global("Reflect") &&
      stringOf(children(node, "arguments")[1]) === "processes"
    ) {
      uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
    } else if (
      REFLECTS.has(named) &&
      global("Reflect") &&
      (GLOBAL_OBJECTS.has(pathOf(first)?.join(".") ?? "") ||
        builtString(children(node, "arguments")[1]))
    ) {
      uses.push({ at: node.start, entry: source(node), key: "globals" });
      const key = stringOf(children(node, "arguments")[1]);
      if (
        GLOBAL_OBJECTS.has(pathOf(first)?.join(".") ?? "") &&
        (key === undefined || !isPlainGlobal(key))
      ) {
        // `Reflect.get(globalThis, "process")`, or by any name.
        uses.push({ at: node.start, entry: source(node), key: "exposesHost" });
      }
      if (
        GLOBAL_OBJECTS.has(pathOf(first)?.join(".") ?? "") &&
        (EVALUATORS.has(key ?? "") || TIMERS.has(key ?? ""))
      ) {
        // `Reflect.get(globalThis, "eval")`: `eval` itself, or a timer, which
        // runs a string it is given as code.
        uses.push({ at: node.start, entry: source(node), key: "eval" });
      }
    } else if (/^import\.meta\.glob/u.test(named)) {
      // Vite's glob import: each file it matches is bundled and run.
      uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
    } else if (
      LOADERS.has(named) &&
      isGlobal(callee, path, named.split(".")[0] ?? "")
    ) {
      file.counted.add(callee);
      file.counted.add(unwrap(child(callee, "object")));
      const module = stringOf(first);
      if (module === undefined) {
        uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
      } else {
        imported(node, module, false);
      }
    } else {
      const direct = importOf(callee);
      const from = direct ?? importOf(child(callee, "object"));
      if (from !== undefined && CHILD_PROCESS.has(from.source)) {
        // A start imported by name, then a member of it (`spawn.apply`),
        // names no start: its arguments aren't the start's.
        const name =
          from.name === "*" || from.name === "default"
            ? memberName(callee ?? node)
            : direct === undefined
              ? undefined
              : from.name;
        file.counted.add(callee);
        file.counted.add(unwrap(child(callee, "object")));
        // Its options come after the program, and after an argv array.
        const rest = children(node, "arguments").slice(1);
        const options =
          unwrap(rest[0])?.type === "ArrayExpression" ? rest.slice(1) : rest;
        uses.push({
          at: node.start,
          entry: options.some(runsOther)
            ? COMPUTED
            : fromCwd(childProcessProgram(name ?? "", first), options),
          key: "programs",
        });
        // A spread moves the arguments where the reader can't follow.
        const spread = children(node, "arguments").some(
          (argument) => argument?.type === "SpreadElement",
        );
        const given =
          !spread &&
          (name === "exec" || name === "execSync"
            ? givesEnv(rest[0])
            : ARGV_STARTS.has(name ?? "") && givesEnv(options[0]));
        if (!given) {
          // Node takes the options from where `options` starts, after an
          // argv array (`exec` and `execSync` take none, so an array there
          // is the options): an object there is the options, whatever
          // follows. Any other member, or one the reader can't name
          // (`cp[k]`, `new ChildProcess(…)`, whose `spawn` takes the env
          // later), counts.
          uses.push({ at: node.start, entry: COMPUTED, key: "env" });
        }
      }
    }
  };

  /**
   * Uses an import of `module` at `node` makes. `bound` is whether it binds
   * names this file's reader follows: a static `import`, whose `child_process`
   * and `process` names each call and read is counted by. A dynamic `import()`,
   * a `require` or a re-export hands the module on whole, so it counts here.
   */
  const imported = (node: Node, module: string, bound: boolean) => {
    const exposer = handOffFile(own, module);
    if (
      exposer !== undefined &&
      !(HOST_EXPOSER_CALLERS.get(exposer)?.has(own) ?? false)
    ) {
      // A hand-off of the host's power, imported by a file not listed as
      // its caller: that power, handed on.
      uses.push({ at: node.start, entry: source(node), key: "exposesHost" });
    }
    if (reachesUncounted(own, module, uncountedPackages)) {
      // Shipped code running a test, fixture or the website's file, whose
      // uses but eval no policy counts.
      uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
    }
    const starter = STARTERS.find((each) => each.module.test(module));
    if (
      starter !== undefined &&
      // `* as all`, `export *` and `import()` hand on every name.
      (!["ImportDeclaration", "ExportNamedDeclaration"].includes(node.type) ||
        children(node, "specifiers").some(
          (specifier) =>
            specifier?.type === "ImportNamespaceSpecifier" ||
            starter.names.test(
              ["imported", "local"]
                .map((key) => child(specifier, key))
                .flatMap((name) => [
                  stringField(name, "name"),
                  stringField(name, "value"),
                ])
                .find((name) => name !== undefined) ?? "",
            ),
        ))
    ) {
      uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
    }
    const options = child(node, "options");
    const attributes = children(node, "attributes");
    const asData =
      node.type === "ImportExpression"
        ? options !== undefined && optionsReadData(options)
        : attributes.length > 0 && attributesReadData(attributes);
    if (!asData && readAsOtherCode(own, module)) {
      // Bun runs a file of any name as a script, but the gate reads one
      // named like Rust, C++ or GN only as that.
      uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
    }
    if (!PLAIN_SPECIFIER.test(module) || LEAVES.test(module)) {
      // Code from a place no reader follows: a URL, data, or a file anywhere.
      uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
    } else if (isNetworkModule(module)) {
      uses.push({ at: node.start, key: "network" });
    } else if (WORKER_THREADS.has(module)) {
      // A forked process or a thread starts with a copy of every variable.
      uses.push(
        { at: node.start, entry: COMPUTED, key: "programs" },
        { at: node.start, entry: COMPUTED, key: "env" },
      );
    } else if (
      isNative(module) &&
      !(bound && children(node, "specifiers").length > 0)
    ) {
      // A static import that binds names is counted by each use of them, in
      // `reference`; one that binds none runs the module for what it does.
      uses.push({
        at: node.start,
        entry: source(node),
        key: builtinCodeList(module),
      });
    } else if (!bound && CHILD_PROCESS.has(module)) {
      uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
      uses.push({ at: node.start, entry: COMPUTED, key: "env" });
    } else if (!bound && PROCESS.has(module)) {
      handedOn("process", node, { key: "", parent: undefined });
    } else if (!bound && module === "bun") {
      handedOn("Bun", node, { key: "", parent: undefined });
    } else if (isBuiltinModule(module) && !isClassified(module)) {
      // A built-in module no one has reviewed: refused until it is listed.
      uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
    }
  };

  /**
   * The text a use at `node` is listed by: the call it makes or is the object
   * of (`Module.createRequire(x)`), else what it sits in.
   */
  const listedAs = (node: Node, { grand, key, parent }: Place): string => {
    const calls = (node?: Node) =>
      node?.type === "CallExpression" || node?.type === "NewExpression";
    if (parent !== undefined && calls(parent) && key === "callee") {
      return source(parent);
    } else if (
      parent?.type === "MemberExpression" &&
      key === "object" &&
      grand !== undefined &&
      calls(grand) &&
      child(grand, "callee") === parent
    ) {
      return source(grand);
    }
    return source(parent ?? node);
  };

  /**
   * Whether `Object.getOwnPropertyDescriptors(node)` holds a getter of a
   * window: of an event's, a document's, a frame's or a window's prototype,
   * one the reader can't name, or the global object's own.
   */
  const describesWindow = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    if (isGlobalObject(bare)) {
      return true;
    }
    if (!isPrototype(bare)) {
      return false;
    }
    const owner =
      bare?.type === "MemberExpression" && memberName(bare) === "prototype"
        ? pathOf(unwrap(child(bare, "object")))?.at(-1)
        : undefined;
    return owner === undefined || /Event|Document|Window|Frame/u.test(owner);
  };

  /** A name bound over a stretch of the file: `n` in `(n) => …`. */
  type Bound = {
    readonly name: string;
    readonly start: number;
    readonly end: number;
  };

  const pathsFound: {
    value?: { kept: Set<Node>; elements: Bound[] };
    reading: boolean;
  } = { reading: false };
  /**
   * A listener's `event.composedPath()` calls, read at their first use:
   * those kept, whose array or an element that may be the window is handed
   * on, and the names that bind an element (`(n) => …` given to `some`,
   * `for (const n of …)`), read as windows themselves. Asking whether the
   * array holds a thing (`includes`, `indexOf`, `length`) keeps none, nor
   * does an element listener's own element (`[0]`).
   */
  const pathsRead = (): { kept: Set<Node>; elements: Bound[] } => {
    if (pathsFound.value !== undefined || pathsFound.reading) {
      return pathsFound.value ?? { elements: [], kept: new Set() };
    }
    pathsFound.reading = true;
    const kept = new Set<Node>();
    const elements: Bound[] = [];
    /** Binds the element each call of `callback` is given, or fails. */
    const binds = (callback: Node | undefined): boolean => {
      const bare = unwrap(callback);
      if (
        bare?.type !== "ArrowFunctionExpression" &&
        bare?.type !== "FunctionExpression"
      ) {
        return false;
      }
      const [element, ...rest] = children(bare, "params");
      if (
        rest.length > 0 ||
        (element !== undefined && element.type !== "Identifier")
      ) {
        return false;
      }
      if (element !== undefined) {
        elements.push({
          end: bare.end,
          name: nameOf(element),
          start: bare.start,
        });
      }
      return true;
    };
    const keeps = (node: Node, { grand, key, parent }: Place): boolean => {
      if (parent?.type === "ExpressionStatement") {
        return false;
      }
      if (parent?.type === "ForOfStatement" && key === "right") {
        const left = child(parent, "left");
        const [declared, ...more] = children(left, "declarations");
        const id = unwrap(child(declared, "id"));
        if (more.length === 0 && id?.type === "Identifier") {
          elements.push({
            end: parent.end,
            name: nameOf(id),
            start: parent.start,
          });
          return false;
        }
        return true;
      }
      if (parent?.type !== "MemberExpression" || key !== "object") {
        return true;
      }
      const name = memberName(parent);
      const called =
        grand?.type === "CallExpression" && child(grand, "callee") === parent;
      if (name === "length" && !called) {
        return false;
      }
      if (
        called &&
        (name === "includes" || name === "indexOf" || name === "lastIndexOf")
      ) {
        return false;
      }
      const index = unwrap(child(parent, "property"));
      if (
        parent.computed === true &&
        index?.type === "Literal" &&
        index.value === 0 &&
        !isEvent(unwrap(child(child(node, "callee"), "object")), "current")
      ) {
        return false;
      }
      return !(
        called &&
        ELEMENT_READERS.has(name ?? "") &&
        children(grand, "arguments").length === 1 &&
        binds(children(grand, "arguments")[0])
      );
    };
    const visit = (node: Node, place: Place) => {
      if (node.type === "CallExpression") {
        const callee = unwrap(child(node, "callee"));
        if (
          memberName(callee ?? node) === "composedPath" &&
          isEvent(unwrap(child(callee, "object")), "any") &&
          keeps(node, place)
        ) {
          kept.add(node);
        }
      }
      walkChildren(node, place, visit);
    };
    visit(program, { key: "", parent: undefined });
    pathsFound.value = { elements, kept };
    pathsFound.reading = false;
    return pathsFound.value;
  };

  /** Whether `node` names an element of a listener's `composedPath()`: see `pathsRead`. */
  const isPathElement = (node: Node): boolean =>
    isLocal(node) &&
    pathsRead().elements.some(
      ({ end, name, start }) =>
        name === nameOf(node) && start <= node.start && node.end <= end,
    );

  /**
   * The callback a timer is given at `node`: `setTimeout(f)`,
   * `window.setInterval(f)`, `setTimeout.call(t, f)`, `.apply(t, [f])`,
   * `Reflect.apply(setTimeout, t, [f])`. The array itself, where the reader
   * can't pick the callback out of it.
   */
  const timerCallback = (node: Node): Node | undefined => {
    const callee = unwrap(child(node, "callee"));
    const args = children(node, "arguments");
    const isTimer = (value: Node | undefined) => {
      const path = pathOf(unwrap(value)) ?? [];
      return (
        TIMERS.has(globalNamed(path)) &&
        global(path[0] ?? "") &&
        !isLocal(rootOf(unwrap(value)))
      );
    };
    // A list it can't pick the callback out of (a name, a function whose
    // `[0]` is set) is the call itself, never surely a function.
    const first = (list: Node | undefined) => {
      const bare = unwrap(list);
      return bare?.type === "ArrayExpression" &&
        children(bare, "elements")[0]?.type !== "SpreadElement"
        ? children(bare, "elements")[0]
        : node;
    };
    if (isTimer(callee)) {
      return args[0];
    }
    const method =
      callee?.type === "MemberExpression" ? memberName(callee) : undefined;
    if (
      callee?.type === "MemberExpression" &&
      isTimer(child(callee, "object"))
    ) {
      if (method === "call") {
        // A spread before it (`setTimeout.call(...[t, code])`) hides it.
        return (
          args.slice(0, 2).find((arg) => arg?.type === "SpreadElement") ??
          args[1]
        );
      }
      return method === "apply" ? first(args[1]) : undefined;
    }
    const path = pathOf(callee) ?? [];
    return globalNamed(path) === "Reflect.apply" &&
      global(path[0] ?? "") &&
      isTimer(args[0])
      ? first(args[2])
      : undefined;
  };

  /**
   * Whether a timer's `callback` runs with nothing of the window: a written
   * arrow, or a function that never reads `this` (a timer calls it with the
   * window as `this`), a bound function, or a name bound to one, or a
   * promise's own `resolve`.
   */
  const plainCallback = (callback: Node | undefined): boolean => {
    const bare = unwrap(callback);
    return (
      bare === undefined ||
      // Code as text is read as `eval`.
      bare.type === "Literal" ||
      bare.type === "TemplateLiteral" ||
      callbackIs(bare, (written) =>
        written.type === "FunctionExpression"
          ? !/\bthis\b/u.test(source(written))
          : true,
      )
    );
  };

  /**
   * Whether `value` is surely a function: one written out, a function bound
   * from one (`f.bind(t)`), React's `useCallback` of one, a name bound once
   * to one, or a promise's own `resolve`.
   */
  const isFunction = (value: Node | undefined): boolean =>
    callbackIs(unwrap(value), () => true);

  /**
   * Whether `value` is surely a function written out that `written` accepts,
   * or one made from it: bound (`f.bind(t)`, where nothing can replace `f`'s
   * `bind`), React's `useCallback` or `useEffectEvent` of one, a name bound
   * once to one and never written again, or a promise's own `resolve`.
   */
  const callbackIs = (
    value: Node | undefined,
    written: (fn: Node) => boolean,
    depth = 0,
  ): boolean => {
    const bare = unwrap(value);
    if (bare === undefined || depth > 8) {
      return false;
    }
    const again = (next: Node | undefined) =>
      callbackIs(next, written, depth + 1);
    switch (bare.type) {
      case "ArrowFunctionExpression":
      case "FunctionExpression":
        return written(bare);
      case "CallExpression": {
        const callee = unwrap(child(bare, "callee"));
        if (callee?.type === "MemberExpression") {
          const fn = unwrap(child(callee, "object"));
          return (
            memberName(callee) === "bind" &&
            callee.computed !== true &&
            (fn?.type === "ArrowFunctionExpression" ||
              fn?.type === "FunctionExpression" ||
              (fn?.type === "Identifier" &&
                file.onlyCalled(nameOf(fn)) &&
                // Only arrows: `new` on a bound `function` hands its code
                // the function itself (`new.target`, `.constructor`), which
                // can then replace its `bind`.
                file.sourcesOf(nameOf(fn)).length > 0 &&
                file
                  .sourcesOf(nameOf(fn))
                  .every(
                    (value) =>
                      unwrap(value)?.type === "ArrowFunctionExpression",
                  ) &&
                callbackIs(fn, () => true, depth + 1)))
          );
        }
        const from = importOf(callee);
        return (
          callee?.type === "Identifier" &&
          from !== undefined &&
          // The import itself, no other binding of the same name.
          file.boundOnce(nameOf(callee)) &&
          REACT.has(from.source) &&
          (from.name === "useCallback" || from.name === "useEffectEvent") &&
          again(children(bare, "arguments")[0])
        );
      }
      case "Identifier": {
        const name = nameOf(bare);
        return (
          isLocal(bare) &&
          !file.reassigned.has(name) &&
          ((file.boundOnce(name) &&
            !file.destructured.has(name) &&
            (file.functions.has(name) ||
              (file.sourcesOf(name).length > 0 &&
                file.sourcesOf(name).every(again)))) ||
            // A promise's `resolve`, which nothing in its executor binds
            // again.
            resolversRead().some(
              ({ end, name: resolver, start }) =>
                resolver === name &&
                start <= bare.start &&
                bare.end <= end &&
                trustedResolvers.has(`${start}:${end}:${name}`),
            ))
        );
      }
      default:
        return false;
    }
  };

  const sitesFound: { value?: Map<string, number[]> } = {};
  /**
   * Where each name is bound in the file (a declaration, a function's or
   * class's name, a parameter, a catch), and, under `arguments`, where
   * `arguments` is read: each in source order, in one pass.
   */
  const sitesRead = (): Map<string, number[]> => {
    if (sitesFound.value !== undefined) {
      return sitesFound.value;
    }
    const sites = new Map<string, number[]>();
    const add = (name: string, at: number) => {
      const list = sites.get(name);
      if (list === undefined) {
        sites.set(name, [at]);
      } else {
        list.push(at);
      }
    };
    const visit = (node: Node, place: Place) => {
      if (node.type === "Identifier" && nameOf(node) === "arguments") {
        add("arguments", node.start);
      }
      if (node.type === "VariableDeclarator") {
        for (const name of patternNames(child(node, "id"))) {
          add(name, node.start);
        }
      } else if (
        node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ClassDeclaration" ||
        node.type === "ClassExpression"
      ) {
        const name = stringField(child(node, "id"), "name");
        if (name !== undefined) {
          add(name, node.start);
        }
      } else if (node.type === "CatchClause") {
        for (const name of patternNames(child(node, "param"))) {
          add(name, node.start);
        }
      } else if (
        node.type === "TSEnumDeclaration" ||
        node.type === "TSModuleDeclaration" ||
        node.type === "TSImportEqualsDeclaration"
      ) {
        const name = stringField(child(node, "id"), "name");
        if (name !== undefined) {
          add(name, node.start);
        }
      } else if (node.type === "TSEnumMember") {
        const id = child(node, "id");
        add(
          stringField(id, "name") ?? stringField(id, "value") ?? "",
          node.start,
        );
      }
      if (
        node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression"
      ) {
        for (const param of children(node, "params")) {
          for (const name of param === undefined ? [] : patternNames(param)) {
            add(name, param?.start ?? node.start);
          }
        }
      }
      walkChildren(node, place, visit);
    };
    visit(program, { key: "", parent: undefined });
    for (const list of sites.values()) {
      list.sort((x, y) => x - y);
    }
    sitesFound.value = sites;
    return sites;
  };

  /** How many sites of `name` (see `sitesRead`) lie from `start` to `end`. */
  const sitesIn = (name: string, start: number, end: number): number => {
    const list = sitesRead().get(name) ?? [];
    const firstAt = (at: number) => {
      let low = 0;
      let high = list.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if ((list[middle] ?? 0) < at) {
          low = middle + 1;
        } else {
          high = middle;
        }
      }
      return low;
    };
    return firstAt(end) - firstAt(start);
  };

  /**
   * Each executor's `resolve` and `reject` nothing can replace: bound once
   * in it, and in a `function` executor never reached through `arguments`
   * (`arguments[0] = code` rewrites it in sloppy code), by where it is bound.
   */
  const trustedResolvers = new Set<string>();

  const resolversFound: { value?: Bound[] } = {};
  /** Each promise executor's `resolve` and `reject`: `new Promise((resolve) => …)`. */
  const resolversRead = (): Bound[] => {
    if (resolversFound.value !== undefined) {
      return resolversFound.value;
    }
    const found: Bound[] = [];
    const visit = (node: Node, place: Place) => {
      const callee = unwrap(child(node, "callee"));
      const executor = unwrap(children(node, "arguments")[0]);
      if (
        node.type === "NewExpression" &&
        callee?.type === "Identifier" &&
        nameOf(callee) === "Promise" &&
        global("Promise") &&
        !isLocal(callee) &&
        (executor?.type === "ArrowFunctionExpression" ||
          executor?.type === "FunctionExpression")
      ) {
        for (const param of children(executor, "params")) {
          if (param?.type === "Identifier") {
            found.push({
              end: executor.end,
              name: nameOf(param),
              start: executor.start,
            });
            if (
              (executor.type === "ArrowFunctionExpression" ||
                // A named one can call itself with any `resolve`.
                (child(executor, "id") === undefined &&
                  sitesIn("arguments", executor.start, executor.end) === 0)) &&
              sitesIn(nameOf(param), executor.start, executor.end) === 1
            ) {
              trustedResolvers.add(
                `${executor.start}:${executor.end}:${nameOf(param)}`,
              );
            }
          }
        }
      }
      walkChildren(node, place, visit);
    };
    visit(program, { key: "", parent: undefined });
    resolversFound.value = found;
    return found;
  };

  /**
   * Whether `node`, at `place`, is only compared or asked about: `x === window`,
   * `"a" in window`. Only strict comparisons: `==`, `!=` and `instanceof` call
   * the value's own `valueOf`, `Symbol.toPrimitive` or `Symbol.hasInstance`,
   * which a prototype can supply, with the value as `this`.
   */
  const onlyCompared = ({ key, parent }: Place): boolean =>
    parent?.type === "BinaryExpression" &&
    (stringField(parent, "operator") === "===" ||
      stringField(parent, "operator") === "!==" ||
      (stringField(parent, "operator") === "in" && key === "right"));

  /**
   * Whether the global object is what `node` is: a global object's name, or a
   * sloppy script's `this`.
   */
  const isGlobalObject = (node: Node | undefined): boolean =>
    node !== undefined &&
    ((node.type === "Identifier" &&
      GLOBAL_OBJECTS.has(nameOf(node)) &&
      global(nameOf(node)) &&
      !file.locals.has(node)) ||
      (node.type === "ThisExpression" && file.globalThis.has(node)) ||
      isWindowRoot(node));

  /**
   * Whether `node` is a window reached other than by a global name: a
   * frame's `contentWindow`, a document's `defaultView` (also by a name built
   * to spell it, or through `Reflect.get`), a window's own names for itself or
   * another (`w.self`, `w.top`, `w[0]`), `documentPictureInPicture.window`,
   * what `open(…)` or `documentPictureInPicture.requestWindow()` returns,
   * and a listener's event's window (see `isEventWindow`).
   */
  const isWindowRoot = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    if (bare?.type === "Identifier") {
      return isPathElement(bare);
    }
    if (bare?.type === "MemberExpression") {
      const name = memberName(bare);
      const object = unwrap(child(bare, "object"));
      if (
        WINDOW_MEMBERS.includes(name ?? "") ||
        (bare.computed === true &&
          name === undefined &&
          buildsWindowName(child(bare, "property")))
      ) {
        return true;
      }
      if (isGlobalObject(object)) {
        return GLOBAL_OBJECTS.has(name ?? "") || numericKey(bare);
      }
      const objectPath = pathOf(object) ?? [];
      return (
        (name === "window" &&
          globalNamed(objectPath) === "documentPictureInPicture" &&
          global(objectPath[0] ?? "") &&
          !isLocal(object)) ||
        isEventWindow(name, object)
      );
    }
    if (bare?.type === "AwaitExpression") {
      return isWindowRoot(child(bare, "argument"));
    }
    if (bare?.type === "CallExpression") {
      const callee = unwrap(child(bare, "callee"));
      const path = pathOf(callee) ?? [];
      const [target, key] = children(bare, "arguments");
      if (globalNamed(path) === "Reflect.get" && global("Reflect")) {
        // `Reflect.get(document, "defaultView")`, as the member it reads:
        // by a key the reader can't pin, as `x[k]` is.
        const name = stringOf(key);
        const receiver = children(bare, "arguments")[2];
        return (
          isWindowKey(key) ||
          (name !== undefined &&
            (isEventWindow(name, target) ||
              // `Reflect.get(UIEvent.prototype, "view", e)`: the getter run
              // on the event.
              (name !== "composedPath" &&
                (isEventWindow(name, receiver) ||
                  (isPrototype(target) &&
                    isEventWindowKey(name, {
                      current: true,
                      target: true,
                    })))) ||
              (isGlobalObject(unwrap(target)) &&
                (GLOBAL_OBJECTS.has(name) || /^\d+$/u.test(name)))))
        );
      }
      return (
        (globalNamed(path) === "open" &&
          global(path[0] ?? "") &&
          !isLocal(callee)) ||
        memberName(callee ?? bare) === "requestWindow"
      );
    }
    return false;
  };

  /**
   * A window reached at `node` (see `isWindowRoot`): counted as `globals`
   * once if it `counts`, and as `exposesHost` when handed on, as
   * `f(document.defaultView)` is `f(window)`.
   */
  const windowRoot = (node: Node, place: Place, counts: boolean) => {
    if (
      counts &&
      !uses.some(
        (use) =>
          use.at === node.start &&
          use.key === "globals" &&
          use.entry === source(node),
      )
    ) {
      uses.push({ at: node.start, entry: source(node), key: "globals" });
    }
    if (passedOn(place)) {
      uses.push({ at: node.start, entry: source(node), key: "exposesHost" });
    }
  };

  /**
   * Uses a prototype at `node` makes where it reaches more than a member read:
   * `X.prototype` or `Object.getPrototypeOf(x)` handed on, as to
   * `Object.defineProperty`. A getter or function put on a prototype the global
   * object inherits from runs with the global object as `this`, for a plain
   * `zz` or `globalThis.zz` read, so it hands the global object on.
   */
  const prototypeValue = (node: Node, place: Place) => {
    const callee = pathOf(child(place.parent, "callee"));
    const described =
      place.parent?.type === "CallExpression" &&
      unwrap(children(place.parent, "arguments")[0]) === node &&
      (DESCRIBES.has(callee?.join(".") ?? "") ||
        (callee?.length === 2 && callee[1] === "getPrototypeOf")) &&
      global(callee?.[0] ?? "");
    if (
      !onlyCompared(place) &&
      !onlyTypeOf(place) &&
      !described &&
      !prototypes.bound.has(node) &&
      // The name itself, bound again.
      !(
        place.parent?.type === "AssignmentExpression" && place.key === "left"
      ) &&
      !(place.parent?.type === "MemberExpression" && place.key === "object")
    ) {
      // Listed by the call it is handed to, so another call is a new use.
      const call =
        place.parent?.type === "CallExpression" ||
        place.parent?.type === "NewExpression";
      // Handed on past a plain read, it can be written wherever it goes.
      uses.push({
        at: node.start,
        entry: source(call && place.parent !== undefined ? place.parent : node),
        key: "patchesShared",
      });
    }
  };

  /** Whether what sits at `place` is called by itself: `f()`, not `f.call()`. */
  const calledDirectly = ({ key, parent }: Place): boolean =>
    parent?.type === "CallExpression" && key === "callee";

  /**
   * Whether a listener's `event`, sitting at `place` (through any wrapper),
   * is handed on: passed on other than to a function of the file that reads
   * it, destructured (read by its keys), tested, or returned by the listener
   * itself.
   */
  const eventHandedOn = (event: Node, place: Place): boolean => {
    const { key, parent } = place;
    return (
      passedOn(place) &&
      !WRAPPERS.has(parent?.type ?? "") &&
      !listenerEvents().followed.has(event) &&
      parent?.type !== "BinaryExpression" &&
      parent?.type !== "UnaryExpression" &&
      // A template's text, not a tag's argument: `f\`${e}\`` hands it on.
      !(
        parent?.type === "TemplateLiteral" &&
        place.grand?.type !== "TaggedTemplateExpression"
      ) &&
      key !== "test" &&
      !(
        parent?.type === "VariableDeclarator" &&
        unwrap(child(parent, "id"))?.type === "ObjectPattern"
      ) &&
      !(
        parent?.type === "AssignmentExpression" &&
        key === "right" &&
        unwrap(child(parent, "left"))?.type === "ObjectPattern"
      ) &&
      !(
        parent !== undefined &&
        key === "body" &&
        listenerEvents().registered.has(parent)
      )
    );
  };

  /** Each member's object, through any wrapper: `globalThis` in `(globalThis as Shape).x`. */
  const objects = new Set<Node | undefined>();

  /**
   * Whether `node` is a window's own `addEventListener` or
   * `removeEventListener`: the global, or a member of a window
   * (`window.addEventListener`, `frames[0].addEventListener`).
   */
  const isWindowAdder = (value: Node | undefined): boolean => {
    const bare = unwrap(value);
    if (bare?.type === "Identifier") {
      return ADDERS.has(nameOf(bare)) && global(nameOf(bare)) && !isLocal(bare);
    }
    const object = unwrap(child(bare, "object"));
    return (
      bare?.type === "MemberExpression" &&
      ADDERS.has(memberName(bare) ?? "") &&
      (isWindow(object) || isGlobalObject(object))
    );
  };

  /**
   * Whether `node`, at `place`, is the global `addEventListener` or
   * `removeEventListener`, or a name bound to one, taken as a value where
   * the listener reading can't follow it: anything but called, a name bound
   * to the global itself, its `call`, `apply` or `bind`, or what
   * `Reflect.apply` calls.
   */
  const adderValue = (node: Node, place: Place): boolean => {
    const { grand, key, parent } = place;
    if (
      node.type === "Identifier" &&
      !isWindowAdder(node) &&
      !(isLocal(node) && file.sourcesOf(nameOf(node)).some(isWindowAdder))
    ) {
      return false;
    }
    const method =
      parent?.type === "MemberExpression" && key === "object"
        ? memberName(parent)
        : undefined;
    const reflected =
      parent?.type === "CallExpression" &&
      unwrap(children(parent, "arguments")[0]) === node &&
      globalNamed(pathOf(unwrap(child(parent, "callee"))) ?? []) ===
        "Reflect.apply";
    const declared =
      parent?.type === "VariableDeclarator" &&
      key === "init" &&
      unwrap(child(parent, "id"))?.type === "Identifier" &&
      isWindowAdder(node);
    // `(0, addEventListener)(…)`: the parentheses, then the call's.
    const sequenced =
      parent?.type === "SequenceExpression" &&
      children(parent, "expressions").at(-1) === node &&
      ((grand?.type === "CallExpression" &&
        unwrap(child(grand, "callee")) === parent) ||
        (grand?.type === "ParenthesizedExpression" &&
          /^\s*\(/u.test(text.slice(grand.end))));
    return (
      !calledDirectly(place) &&
      method !== "call" &&
      method !== "apply" &&
      method !== "bind" &&
      !reflected &&
      !declared &&
      !sequenced &&
      passedOn(place)
    );
  };

  /** Uses an identifier in code (not a key, a type or a declaration) makes. */
  const reference = (node: Node, place: Place) => {
    const name = nameOf(node);
    if (file.counted.has(node)) {
      return;
    }
    if (
      TIMERS.has(name) &&
      global(name) &&
      !file.locals.has(node) &&
      timerHandedOn(node, place)
    ) {
      // A browser timer runs a string it is given as code.
      uses.push({ at: node.start, entry: listedAs(node, place), key: "eval" });
    }
    if (prototypes.names.has(name)) {
      prototypeValue(node, place);
    }
    if (
      NAVIGATORS.has(name) &&
      global(name) &&
      !file.locals.has(node) &&
      navigatorHandedOn(place)
    ) {
      // `const n = navigator`, `f(navigator)`, `(0, navigator)`.
      uses.push({ at: node.start, key: "network" });
    }
    if (sdkBrowser(node) && navigatorHandedOn(place)) {
      // The SDK's browser handed on whole (`f(browser)`, `const b = browser`,
      // `[browser].forEach(…)`): whatever it reaches can call its `open`.
      uses.push({ at: node.start, key: "network" });
    }
    if (
      name === "Notification" &&
      global(name) &&
      !file.locals.has(node) &&
      !notifiesQuietly(place)
    ) {
      // Its `icon`, `image`, `badge` and `actions` are fetched.
      uses.push({ at: node.start, key: "network" });
    }
    if (
      (name === "open" || name === "documentPictureInPicture") &&
      global(name) &&
      !file.locals.has(node)
    ) {
      // `open("about:blank")`: a new window, with its own globals.
      uses.push({
        at: node.start,
        entry: listedAs(node, place),
        key: "globals",
      });
      if (
        name === "open"
          ? !calledDirectly(place) && !onlyTypeOf(place) && !onlyCompared(place)
          : passedOn(place)
      ) {
        // `const o = open`: a maker of windows, called where the reader
        // can't follow.
        uses.push({
          at: node.start,
          entry: listedAs(node, place),
          key: "exposesHost",
        });
      }
    }
    if (adderValue(node, place)) {
      // `reg(addEventListener)`: called where the reader can't follow, with
      // no `this`, it adds to the window.
      uses.push(
        { at: node.start, entry: listedAs(node, place), key: "globals" },
        { at: node.start, entry: listedAs(node, place), key: "exposesHost" },
      );
    }
    if (
      (name === "arguments" &&
        !isLocal(node) &&
        listenerEvents().functions.some(
          ({ end, start }) => start <= node.start && node.end <= end,
        )) ||
      (isEvent(node, "current") && eventHandedOn(node, place)) ||
      (isPathElement(node) && passedOn(place))
    ) {
      // A listener's event, with its windows, handed to code the reader
      // can't follow.
      uses.push(
        {
          at: node.start,
          entry: source(place.parent ?? node),
          key: "globals",
        },
        {
          at: node.start,
          entry: source(place.parent ?? node),
          key: "exposesHost",
        },
      );
    }
    if (file.wrapperArguments.has(node) && !file.locals.has(node)) {
      // `arguments[1]` is CommonJS's `require`.
      uses.push(
        {
          at: node.start,
          entry: source(place.parent ?? node),
          key: "loadsCode",
        },
        {
          at: node.start,
          entry: source(place.parent ?? node),
          key: "exposesHost",
        },
      );
    } else if (NETWORK_GLOBALS.has(name) && global(name)) {
      uses.push({ at: node.start, key: "network" });
    } else if (
      (EVALUATORS.has(name) && global(name)) ||
      name === "importScripts"
    ) {
      uses.push({
        at: node.start,
        entry: source(place.parent ?? node),
        key: name === "importScripts" ? "loadsCode" : "eval",
      });
    } else if (name === "processes" && !file.started.has(node)) {
      uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
    } else if (
      SCRIPT_LOADERS.has(name) &&
      !file.locals.has(node) &&
      !onlyTypeOf(place)
    ) {
      // Called, it was read in `call`; anything else hands it on unread.
      uses.push({
        at: node.start,
        entry: source(place.parent ?? node),
        key: "loadsCode",
      });
    } else if (
      ALIASED.has(name) &&
      !file.locals.has(node) &&
      !onlyTypeOf(place) &&
      !(place.parent?.type === "MemberExpression" && place.key === "object")
    ) {
      // Its members are read in `member`; the object itself, handed on, is all of them.
      handedOn(name, node, place);
    } else if (
      GLOBAL_OBJECTS.has(name) &&
      !file.locals.has(node) &&
      !onlyTypeOf(place) &&
      !onlyCompared(place) &&
      !objects.has(node) &&
      // `declare global { … }` names no value.
      place.parent?.type !== "TSModuleDeclaration" &&
      !(
        // `Reflect.get(globalThis, key)` is read as the access it makes.
        place.parent?.type === "CallExpression" &&
        REFLECTS.has(pathOf(child(place.parent, "callee"))?.join(".") ?? "") &&
        // Not a receiver: `Reflect.get(o, "g", globalThis)` runs a getter
        // with the global object as `this`.
        unwrap(children(place.parent, "arguments")[0]) === node
      ) &&
      !(place.parent?.type === "MemberExpression" && place.key === "object")
    ) {
      // The global object handed on whole: every global, by any name,
      // `process` and `require` among them.
      uses.push({
        at: node.start,
        entry: source(place.parent ?? node),
        key: "globals",
      });
      const taken = takenNames(place);
      if (
        (taken === undefined &&
          !listsNamesOnly(node, place) &&
          !writtenOnto(node, place) &&
          // Strictly compared, it is handed to nothing (`instanceof` hands it
          // to the class's `Symbol.hasInstance`).
          !onlyCompared(place)) ||
        taken?.some((name) => EVALUATORS.has(name) || TIMERS.has(name))
      ) {
        // `const { eval: e } = globalThis`: `eval` itself, or a timer, which
        // runs a string it is given as code. Handed on whole (`const w =
        // window`, `{ ...window }`, a rest), it is any of them: a timer is an
        // enumerable own property, so a copy carries it.
        uses.push({
          at: node.start,
          entry: source(place.parent ?? node),
          key: "eval",
        });
      }
      if (
        !listsNamesOnly(node, place) &&
        !takesPlainGlobals(place) &&
        !writtenOnto(node, place) &&
        // `globalThis != 0`: a getter it runs was put there by a write,
        // read as its own patchesShared.
        place.parent?.type !== "BinaryExpression"
      ) {
        uses.push({
          at: node.start,
          entry: source(place.parent ?? node),
          key: "exposesHost",
        });
      }
    } else if (isEnvironment(node)) {
      for (const entry of variableOf(node, place)) {
        uses.push({ at: node.start, entry, key: "env" });
      }
    } else {
      const from = global(name) ? undefined : file.imports.get(name);
      const whole = from?.name === "*" || from?.name === "default";
      const memberOf =
        place.parent?.type === "MemberExpression" && place.key === "object";
      if (from !== undefined && CHILD_PROCESS.has(from.source)) {
        uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
        uses.push({ at: node.start, entry: COMPUTED, key: "env" });
      } else if (
        from !== undefined &&
        isNative(from.source) &&
        !HARMLESS.has(from.name) &&
        !(
          memberOf &&
          place.parent !== undefined &&
          HARMLESS.has(memberName(place.parent) ?? "")
        )
      ) {
        // What a native module binds, each time it is used.
        uses.push({
          at: node.start,
          entry: listedAs(node, place),
          key: builtinCodeList(from.source),
        });
        if (
          builtinCodeList(from.source) === "loadsCode" &&
          !MODULE_DATA.has(from.name) &&
          passedOn(place)
        ) {
          // `node:module`'s loaders handed on (`f(createRequire)`, `{ ...M }`).
          uses.push({
            at: node.start,
            entry: listedAs(node, place),
            key: "exposesHost",
          });
        }
      } else if (
        from?.source === "bun" &&
        (from.name === "plugin" || from.name === "build")
      ) {
        writtenOut(from.name, node, place);
        uses.push({
          at: node.start,
          entry: listedAs(node, place),
          key: "loadsCode",
        });
      } else if (from?.source === "bun" && whole && !memberOf) {
        handedOn("Bun", node, place);
      } else if (from?.source === "bun" && from.name === "openInEditor") {
        uses.push(
          { at: node.start, entry: COMPUTED, key: "programs" },
          { at: node.start, entry: COMPUTED, key: "env" },
        );
      } else if (from?.source === "bun" && BUN_PROGRAMS.has(from.name)) {
        uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
        uses.push({ at: node.start, entry: COMPUTED, key: "env" });
      } else if (from?.source === "bun" && BUN_NETWORK.has(from.name)) {
        uses.push({ at: node.start, key: "network" });
      } else if (from?.source === "bun" && from.name === "env") {
        uses.push({ at: node.start, entry: COMPUTED, key: "env" });
      } else if (
        from?.source === "bun" &&
        (from.name === "file" || from.name === "write") &&
        !(place.parent?.type === "CallExpression" && place.key === "callee")
      ) {
        uses.push({ at: node.start, key: "network" });
      } else if (
        from?.source === "bun" &&
        !whole &&
        !isReadBunMember(from.name)
      ) {
        uses.push({
          at: node.start,
          entry: listedAs(node, place),
          key: bunMemberCodeList(from.name),
        });
      } else if (
        from !== undefined &&
        PROCESS.has(from.source) &&
        from.name === "execve"
      ) {
        // Replaces the process with any program.
        uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
        uses.push({ at: node.start, entry: COMPUTED, key: "env" });
      } else if (
        from !== undefined &&
        PROCESS.has(from.source) &&
        ((whole && !memberOf) || PROCESS_NATIVE.has(from.name))
      ) {
        handedOn("process", node, place);
      } else if (
        from !== undefined &&
        PROCESS.has(from.source) &&
        !whole &&
        (RETURNS_EMITTER.has(from.name) || !PROCESS_MEMBERS.has(from.name))
      ) {
        // `import { off } from "node:process"`, which returns `process`
        // unbound too; or a member no review cleared.
        uses.push({
          at: node.start,
          entry: source(node),
          key: RETURNS_EMITTER.has(from.name) ? "exposesHost" : "native",
        });
      }
    }
  };

  /**
   * Whether `node` is a name bound and never read: the file's text holds it
   * once, as `_old` in `const { [key]: _old, ...others } = o`.
   */
  const unread = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    if (
      bare?.type !== "Identifier" ||
      /\\u/u.test(text) ||
      file.topLevel.has(nameOf(bare))
    ) {
      // A name can be written with escapes (`\u005fold`), which no text
      // search finds, and one bound at the top level can be exported
      // (`export const { [k]: f } = host`) and read by another file.
      return false;
    }
    const name = nameOf(bare).replace(/[$]/gu, "\\$&");
    return (
      text.match(new RegExp(`(?<![\\w$])${name}(?![\\w$])`, "gu"))?.length === 1
    );
  };

  /**
   * Whether `node` reads a method by a key the tree can't pin that could be
   * one that loads: `host[k]`, or a `const` bound once to one.
   */
  const anyMethod = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    return (
      bare?.type === "MemberExpression" &&
      bare.computed === true &&
      memberName(bare) === undefined &&
      mayName(child(bare, "object"), child(bare, "property"), loadMethods)
    );
  };

  /**
   * What `node`'s value can be, through what passes a value on unchanged:
   * a sequence's last, either branch of `?:`, `||`, `&&` or `??`, `await`.
   */
  const origins = (node: Node | undefined, depth = 0): (Node | undefined)[] => {
    const bare = unwrap(node);
    if (depth > 8) {
      return [bare];
    }
    switch (bare?.type) {
      case "SequenceExpression":
        return origins(children(bare, "expressions").at(-1), depth + 1);
      case "ConditionalExpression":
        return [
          ...origins(child(bare, "consequent"), depth + 1),
          ...origins(child(bare, "alternate"), depth + 1),
        ];
      case "LogicalExpression":
        return [
          ...origins(child(bare, "left"), depth + 1),
          ...origins(child(bare, "right"), depth + 1),
        ];
      case "AwaitExpression":
        return origins(child(bare, "argument"), depth + 1);
      case "AssignmentExpression": {
        // `(x = v)` is `v`; `(x ||= v)` either. Any other operator makes a
        // number or a string.
        const operator = stringField(bare, "operator") ?? "=";
        if (operator === "=") {
          return origins(child(bare, "right"), depth + 1);
        } else if (["||=", "&&=", "??="].includes(operator)) {
          return [
            ...origins(child(bare, "left"), depth + 1),
            ...origins(child(bare, "right"), depth + 1),
          ];
        }
        return [bare];
      }
      default:
        return [bare];
    }
  };

  /** Methods by a key the tree can't pin that `node`'s value can be. */
  const methodsIn = (node: Node | undefined): Node[] =>
    origins(node).filter(
      (origin): origin is Node => origin !== undefined && anyMethod(origin),
    );

  /** Reads of a method by an unpinned key already counted where they flow. */
  const flowed = new Set<Node>();

  /** A use where a method by a key the tree can't pin flows from `node`. */
  const flows = (at: Node, node: Node | undefined) => {
    const methods = methodsIn(node);
    if (methods.length > 0) {
      for (const method of methods) {
        flowed.add(method);
      }
      uses.push({ at: at.start, key: "network" });
      if (
        methods.some((method) => {
          const object = child(method, "object");
          return (
            isDocument(object) ||
            isPrototype(object) ||
            /worklet/iu.test(
              pathOf(
                unwrap(object)?.type === "Identifier"
                  ? (file.constant(nameOf(unwrap(object))) ?? object)
                  : object,
              )?.join(".") ?? "",
            )
          );
        })
      ) {
        // A document's, a prototype's or a worklet's method by any key can
        // make a script or set HTML (`document[k]("script")`, `w[k](u)`).
        uses.push({ at: at.start, entry: COMPUTED, key: "eval" });
      }
    }
  };

  /**
   * Whether `node` is a function the reader knows by what it is: a function
   * of the file's own, or a member by a name the tree pins (one that loads is
   * counted where it's read). Members that call what they're given
   * (`Function.prototype.call`, `Array.prototype.forEach`) aren't, and
   * neither is a method by a key the tree can't pin, a parameter, an import
   * or what a call returns.
   */
  const knownFunction = (
    node: Node | undefined,
    self?: Node,
    depth = 0,
  ): boolean => {
    const bare = unwrap(node);
    switch (bare?.type) {
      case "FunctionExpression":
      case "ArrowFunctionExpression":
      case "ClassExpression":
        return true;
      case "MemberExpression": {
        const name = memberName(bare);
        if (
          bare.computed === true &&
          stringOf(child(bare, "property")) === undefined
        ) {
          // `list[0]`, `o[k]`: an element can hold any value.
          return false;
        }
        if (name === undefined) {
          return !anyMethod(bare) && !isOwnLiteral(child(bare, "object"));
        }
        const root = pathOf(bare)?.[0];
        const holder = unwrap(child(bare, "object"));
        if (
          (holder !== undefined && sameObject(holder, self)) ||
          (["get", "set"].includes(name) &&
            holder?.type === "CallExpression" &&
            DESCRIBES.has(globalNamed(pathOf(child(holder, "callee")) ?? [])))
        ) {
          // `o.f.bind(o)`: a method called on its own object, as `o.f(…)`
          // is. `getOwnPropertyDescriptor(p, "value").set`: a descriptor's
          // accessor, counted there if its key loads.
          return !INVOKERS.has(name);
        }
        return (
          !passesThis(bare) &&
          !takesThisAfter(bare) &&
          // A built-in's method (`Object.prototype.hasOwnProperty`). Any
          // other object's member can hold what was stored there (`o.f =
          // img[k]`, `{ f: img[k] }`, `class { m = img[k] }`).
          root !== undefined &&
          SHARED.has(root) &&
          global(root)
        );
      }
      case "Identifier": {
        const name = nameOf(bare);
        const value = file.constant(name);
        return (
          // A global (`require`, `open`), which the rules for it read.
          !isLocal(bare) ||
          // A method by a key the tree can't pin, counted where it's bound.
          flowed.has(unwrap(value) ?? bare) ||
          (file.functions.has(name) &&
            file.boundOnce(name) &&
            !file.reassigned.has(name)) ||
          (value !== undefined &&
            depth < 8 &&
            knownFunction(value, undefined, depth + 1))
        );
      }
      case "CallExpression": {
        // `Reflect.get(img, "setAttribute")`, read as the member it names,
        // which counts where it's read if it loads.
        // Only off a built-in, as `o.<name>` would be.
        const [target, keyNode] = children(bare, "arguments");
        const key = stringOf(keyNode);
        const root = pathOf(target)?.[0];
        return (
          globalNamed(pathOf(child(bare, "callee")) ?? []) === "Reflect.get" &&
          global("Reflect") &&
          key !== undefined &&
          !INVOKERS.has(key) &&
          !ITERATORS.has(key) &&
          root !== undefined &&
          SHARED.has(root) &&
          global(root)
        );
      }
      default:
        return false;
    }
  };

  /**
   * Whether `holder`, the object a method is read off, is the `this` it's
   * called with, `self`: the same `this`, or the same name bound once (or
   * a global) and never written. A
   * call or a member can be another object each time it's read.
   */
  const sameObject = (holder: Node, self: Node | undefined): boolean => {
    const other = unwrap(self);
    if (holder.type === "ThisExpression") {
      return other?.type === "ThisExpression";
    }
    return (
      holder.type === "Identifier" &&
      other?.type === "Identifier" &&
      nameOf(holder) === nameOf(other) &&
      (file.boundOnce(nameOf(holder)) || !isLocal(holder)) &&
      !file.reassigned.has(nameOf(holder))
    );
  };

  /**
   * Whether `self`, the `this` a function is called with, is one no method
   * that loads accepts: none at all, a value the file makes (an object, array
   * or function literal), or a string, number, `null` or `undefined`. A
   * method that loads checks its `this` is a host object (an element, a
   * document, a location), and throws otherwise.
   */
  const plainThis = (self: Node | undefined): boolean => {
    const bare = unwrap(self);
    switch (bare?.type) {
      case undefined:
      case "Literal":
      case "TemplateLiteral":
      case "FunctionExpression":
      case "ArrowFunctionExpression":
      case "ClassExpression":
        return true;
      case "Identifier":
        return nameOf(bare) === "undefined" && !isLocal(bare);
      case "UnaryExpression":
        return stringField(bare, "operator") === "void";
      default:
        return isOwnLiteral(bare);
    }
  };

  /**
   * Uses a call that calls a function another way makes, with a `this` of
   * its choosing: `f.call(img, "src", u)`, `f.bind(document)`,
   * `Reflect.apply(f, host, [u])`, `[h].forEach(f, document)`. A method that
   * loads checks its `this`, so this is where one taken off an element, an
   * alias of the document or a helper's return (`pick(host, k)`) is called.
   * It counts unless the function is one the reader knows.
   */
  const invoked = (node: Node) => {
    const callee = unwrap(child(node, "callee"));
    const args = children(node, "arguments");
    const name =
      callee?.type === "MemberExpression" ? memberName(callee) : undefined;
    const named = globalNamed(pathOf(callee) ?? []);
    let called: Node | undefined;
    let self: Node | undefined;
    if (named === "Reflect.apply" && global("Reflect")) {
      [called, self] = args;
    } else if (
      name !== undefined &&
      INVOKERS.has(name) &&
      // A method called with nothing (`f.call(x)`, `f.apply(x)`) loads
      // nothing; one bound can be called with anything later.
      (args.length >= (name === "bind" ? 1 : 2) ||
        args.some((arg) => arg?.type === "SpreadElement"))
    ) {
      [called, self] = [child(callee, "object"), args[0]];
    } else if (resolvedOrigins(callee).some(takesThisAfter)) {
      // `Array.from(a, f, d)`, `Uint8Array.from(…)`, `const { from } =
      // Array; from(a, f, d)`.
      [, called, self] = args;
    } else if (name !== undefined && ITERATORS.has(name)) {
      [called, self] = args;
    }
    if (called === undefined) {
      return;
    }
    if (
      named === "Reflect.apply" || (name !== undefined && INVOKERS.has(name))
        ? resolvedOrigins(called).some(
            (origin) => takesThisAfter(origin) || passesThis(origin),
          )
        : false
    ) {
      // `Array.prototype.forEach.call(list, d[k], d)`, `const fe =
      // [].forEach; fe.call([h], d[k], d)`: the `this` that matters is a
      // later argument.
      uses.push({ at: node.start, key: "network" });
      return;
    }
    if (plainThis(self)) {
      return;
    }
    const unknown = origins(called).filter(
      (origin) => !knownFunction(origin, self),
    );
    if (unknown.length > 0) {
      for (const origin of unknown) {
        if (origin !== undefined) {
          flowed.add(origin);
        }
      }
      uses.push({ at: node.start, key: "network" });
    }
  };

  /**
   * Whether `node` is a value that is never a function: a literal, an
   * object, array or JSX the file makes, what an operator or `new` gives, or
   * `this`.
   */
  const plainValue = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    switch (bare?.type) {
      case "Literal":
      case "TemplateLiteral":
      case "ObjectExpression":
      case "ArrayExpression":
      case "BinaryExpression":
      case "UnaryExpression":
      case "UpdateExpression":
      case "AssignmentExpression":
      case "JSXElement":
      case "JSXFragment":
        return true;
      case "ThisExpression":
        // A plain class's own instance; any other `this` is whatever the
        // function is called on (`o.m.call(f)`).
        return file.instanceThis.has(bare);
      case "NewExpression": {
        // A built-in that only makes data, or a plain class of the file's
        // own. Any other global can be one another file defines.
        const maker = unwrap(child(bare, "callee"));
        return (
          maker?.type === "Identifier" &&
          (isLocal(maker)
            ? file.plainClasses.has(nameOf(maker))
            : DATA_MAKERS.has(nameOf(maker)) && SHARED.has(nameOf(maker)))
        );
      }
      case "Identifier":
        return (
          (nameOf(bare) === "undefined" && !isLocal(bare)) ||
          isOwnLiteral(bare) ||
          assetImport(bare)
        );
      default:
        return false;
    }
  };

  /**
   * Whether `object` is never an element: a plain value the file makes, a
   * class's own instance (`this` in a class that extends nothing), or a
   * React ref (`const ref = useRef(…)`).
   */
  const plainHolder = (object: Node | undefined): boolean => {
    const bare = unwrap(object);
    if (bare?.type === "ThisExpression") {
      return file.instanceThis.has(bare);
    }
    const made = unwrap(
      bare?.type === "Identifier" ? file.constant(nameOf(bare)) : undefined,
    );
    const maker = importOf(child(made, "callee"));
    return (
      isOwnLiteral(bare) ||
      (made?.type === "CallExpression" &&
        maker?.source === "react" &&
        (maker.name === "useRef" || maker.name === "createRef"))
    );
  };

  /**
   * Whether `holder` stays in this file, so a member stored on it is called
   * only here: a `const` the file makes with `new` of a plain or own class,
   * never exported and only ever read as a member's object. Anything else
   * leaves: an import or export, a parameter, a global, `this` in a method,
   * a member, a call's result, an element (the DOM reaches it from any file).
   */
  const staysHere = (holder: Node | undefined): boolean => {
    const bare = unwrap(holder);
    if (bare?.type !== "Identifier" || !isLocal(bare)) {
      return false;
    }
    const name = nameOf(bare);
    const made = unwrap(file.constant(name));
    const maker = unwrap(child(made, "callee"));
    return (
      made?.type === "NewExpression" &&
      maker?.type === "Identifier" &&
      (isLocal(maker)
        ? file.plainClasses.has(nameOf(maker))
        : PLAIN_BASES.has(nameOf(maker))) &&
      file.onlyMembers(name)
    );
  };

  /**
   * Uses a store onto a named member makes when what it stores could be a
   * method by a key the reader can't pin, however it got there (`img.go =
   * pick(img, k)`, then `img.go("src", u)`): anything but a plain value or
   * a function the reader knows (`value`; `undefined` when the reader can't
   * tell what is stored, as in a pattern), onto anything but a plain value
   * the file makes. `name` is the member as `.go`, or `undefined` when its
   * key isn't pinned. A holder that stays in the file counts only when the
   * file calls that member.
   */
  const storeOnto = (
    at: number,
    holder: Node | undefined,
    name: string | undefined,
    value: Node | undefined,
  ) => {
    if (
      plainHolder(holder) ||
      ownFunction(holder) ||
      // A prototype's member, written, is `eval` where it's written, as is
      // `process` or a member of it.
      isPrototype(holder) ||
      (pathOf(holder)?.[0] === "process" && global("process")) ||
      // `img.go = img[k]`: counted where it flows.
      (value !== undefined && methodsIn(value).length > 0) ||
      // By a key the tree can't pin, it's called by one too
      // (`img[n] = v; img[n]("src", u)`), which counts there.
      name === undefined ||
      // A private member is reached only inside its class, so in this file,
      // and only on the class's own instances: `this.#go = v` on any other
      // object throws.
      (!called.has(name) && (name.startsWith(".#") || staysHere(holder)))
    ) {
      return;
    }
    if (
      value === undefined ||
      resolvedOrigins(value).some(
        (origin) =>
          !plainValue(origin) &&
          !knownFunction(origin) &&
          !madeData(origin) &&
          !sameMember(origin, holder, name),
      )
    ) {
      uses.push({ at, key: "network" });
    }
  };

  /**
   * Whether `origin` reads the member a store writes, off the same name
   * (`cc.queue = cc.queue || new Set`): what is already there, put back.
   * The name is never written, so it holds the same object at both ends.
   */
  const sameMember = (
    origin: Node | undefined,
    holder: Node | undefined,
    name: string,
  ): boolean => {
    const bare = unwrap(origin);
    const object = unwrap(child(bare, "object"));
    const held = unwrap(holder);
    return (
      bare?.type === "MemberExpression" &&
      calledAs(bare) === name &&
      object?.type === "Identifier" &&
      held?.type === "Identifier" &&
      nameOf(object) === nameOf(held) &&
      !file.reassigned.has(nameOf(held))
    );
  };

  /**
   * Whether `holder` is a function or class the file makes as a `const`
   * (`const Menu = () => …`), so never an element: a method stored on it is
   * called with it as `this`, where a DOM method throws. Taken off it, the
   * method is counted where it's read (`img.go = Menu.go`) or called with
   * another `this` (`Menu.go.call(img, …)`).
   */
  const ownFunction = (holder: Node | undefined): boolean => {
    const bare = unwrap(holder);
    if (bare?.type !== "Identifier" || !isLocal(bare)) {
      return false;
    }
    const made = unwrap(file.constant(nameOf(bare)));
    return (
      made?.type === "ArrowFunctionExpression" ||
      made?.type === "FunctionExpression" ||
      made?.type === "ClassExpression"
    );
  };

  /**
   * Whether `node` is a call that never returns a function: an array's or
   * string's copy, a number, a parse, a timer's id.
   */
  const madeData = (node: Node | undefined, depth = 0): boolean => {
    const bare = unwrap(node);
    if (bare?.type !== "CallExpression" || depth > 8) {
      return false;
    }
    const callee = unwrap(child(bare, "callee"));
    if (callee?.type === "MemberExpression") {
      // Only off a value written right there, or made by another such call:
      // any object, an object literal too, can have a `map` that returns a
      // function.
      const receiver = unwrap(child(callee, "object"));
      if (
        memberName(callee) === "parse" &&
        receiver?.type === "Identifier" &&
        nameOf(receiver) === "JSON" &&
        (children(bare, "arguments").length !== 1 ||
          children(bare, "arguments")[0]?.type === "SpreadElement")
      ) {
        // `JSON.parse(text, reviver)` returns whatever the reviver does.
        return false;
      }
      return (
        DATA_METHODS.has(memberName(callee) ?? "") &&
        (["ArrayExpression", "Literal", "TemplateLiteral"].includes(
          receiver?.type ?? "",
        ) ||
          madeData(receiver, depth + 1) ||
          (receiver?.type === "Identifier" &&
            DATA_NAMESPACES.has(nameOf(receiver)) &&
            SHARED.has(nameOf(receiver)) &&
            !isLocal(receiver)))
      );
    }
    return (
      callee?.type === "Identifier" &&
      DATA_FUNCTIONS.has(nameOf(callee)) &&
      SHARED.has(nameOf(callee)) &&
      !isLocal(callee)
    );
  };

  /** A member's name as `calledNames` keeps it: `.go`, `.#go`. */
  const calledAs = (target: Node): string | undefined => {
    const property = child(target, "property");
    const name =
      target.computed === true
        ? stringOf(property)
        : stringField(property, "name");
    return name === undefined
      ? undefined
      : `.${property?.type === "PrivateIdentifier" ? "#" : ""}${name}`;
  };

  /**
   * What `node`'s value can be, through `origins` and each `const` it names
   * (`const fe = [].forEach`).
   */
  const resolvedOrigins = (
    node: Node | undefined,
    depth = 0,
  ): (Node | undefined)[] =>
    origins(node).flatMap((origin) => {
      const value =
        origin?.type === "Identifier"
          ? file.constant(nameOf(origin))
          : undefined;
      return value !== undefined && depth < 8
        ? resolvedOrigins(value, depth + 1)
        : [origin];
    });

  /** The name `node` is read by: a member's, or a name's own. */
  const readName = (node: Node | undefined): string | undefined => {
    if (node?.type === "MemberExpression") {
      return memberName(node);
    }
    return node?.type === "Identifier" ? nameOf(node) : undefined;
  };

  /** Whether `node` is a `from` (any array's or typed array's), whose `this` for its function comes third. */
  const takesThisAfter = (node: Node | undefined): boolean =>
    ["from", "fromAsync"].includes(readName(node) ?? "") &&
    // `Buffer.from(buffer, offset, length)` takes no function.
    !(
      node?.type === "MemberExpression" &&
      pathOf(node)?.join(".") === "Buffer.from" &&
      global("Buffer")
    );

  /** Whether `node` is a method that calls a function with a `this` it's given: `call`, `forEach`. */
  const passesThis = (node: Node | undefined): boolean => {
    const name = readName(node) ?? "";
    return INVOKERS.has(name) || ITERATORS.has(name);
  };

  /**
   * Uses a function that returns a method off the object it's given, by the
   * key it's given, makes: `const pick = (o, n) => o[n]`, then
   * `img.go = pick(img, k)`. A callback handed to a call (`reduce((at, key)
   * => at[key])`) passes, since only that call gets what it returns.
   */
  const picks = (node: Node, place: Place) => {
    if (place.parent?.type === "CallExpression" && place.key === "arguments") {
      return;
    }
    const parameters = new Set(
      children(node, "params").flatMap((parameter) => patternNames(parameter)),
    );
    const body = child(node, "body");
    const returned: (Node | undefined)[] = [];
    if (body?.type !== "FunctionBody" && body?.type !== "BlockStatement") {
      returned.push(body);
    } else if (body !== undefined) {
      const collect = (next: Node, nextPlace: Place) => {
        if (
          next.type === "FunctionDeclaration" ||
          next.type === "FunctionExpression" ||
          next.type === "ArrowFunctionExpression"
        ) {
          return;
        } else if (next.type === "ReturnStatement") {
          returned.push(child(next, "argument"));
        }
        walkChildren(next, nextPlace, collect);
      };
      walkChildren(body, { key: "body", parent: node }, collect);
    }
    for (const value of returned) {
      const methods = methodsIn(value).filter((method) =>
        [child(method, "object"), child(method, "property")].every(
          (part) =>
            unwrap(part)?.type === "Identifier" &&
            parameters.has(nameOf(unwrap(part))),
        ),
      );
      if (methods.length > 0) {
        uses.push({ at: (value ?? node).start, key: "network" });
      }
    }
  };

  /**
   * Whether what's written to `target` goes where a method in it can be
   * called with the right `this`: a name the file calls (`f(…)`, `new f`,
   * ``f`…` `` or `.call`/`.apply`/`.bind` off it), a name the file exports, or any object's member (`img.go = img[k]`, then
   * `img.go("src", u)`).
   */
  const stores = (target: Node | undefined): boolean => {
    const bare = unwrap(target);
    if (bare?.type === "MemberExpression") {
      // By a key the tree can't pin, it's called by one too
      // (`img[n] = img[k]; img[n]("src", u)`), which counts there.
      return memberName(bare) !== undefined;
    } else if (PATTERNS.has(bare?.type ?? "")) {
      return targetsOf(bare).some(stores);
    }
    return (
      bare?.type === "Identifier" &&
      (called.has(nameOf(bare)) || file.exported.has(nameOf(bare)))
    );
  };

  /**
   * Whether `object` holds methods that load by the kind of object it is,
   * not by a name the file gives it: the host and the SDK's browser, a
   * document, a window or the global object, a location, the navigation, or
   * a prototype (`Document.prototype`), or a `const` bound once to one
   * (`const d = document`).
   */
  const sinkBearing = (object: Node | undefined, depth = 0): boolean => {
    const bare = unwrap(object);
    const path = pathOf(bare) ?? [];
    const last = path.at(-1) ?? "";
    return (
      (bare?.type === "Identifier" &&
        depth < 8 &&
        sinkBearing(file.constant(nameOf(bare)), depth + 1)) ||
      // The SDK's host: `host`, or the desktop's (`domicile.host`).
      (last === "host" &&
        (path.length === 1 ||
          ["desk", "desktop", "domicile"].includes(path.at(-2) ?? ""))) ||
      GLOBAL_OBJECTS.has(last) ||
      isWindow(bare) ||
      isDocument(bare) ||
      isLocation(bare) ||
      isNavigation(bare) ||
      isBrowser(bare) ||
      isPrototype(bare)
    );
  };

  /** Every method that loads an address or HTML on some object. */
  const loadMethods: ReadonlySet<string> = new Set([
    ...LOAD_METHODS,
    ...ATTRIBUTE_NODES,
    ...HOST_OPENS,
    ...BROWSER_OPENS,
  ]);

  /**
   * Whether `node` is a file of the package imported for its address (`import
   * icon from "./icon.svg"`), a string, under a name the file binds nowhere
   * else.
   */
  const assetImport = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    const from = importOf(bare);
    return (
      from !== undefined &&
      from.name === "default" &&
      ASSET.test(from.source) &&
      file.boundOnce(nameOf(bare))
    );
  };

  /**
   * Whether `node`, an address, is one the reader pins to the page: a string
   * that resolves on the page's own host or carries its content, or a file of
   * the package imported for its address (`import icon from "./icon.svg"`)
   * under a name the file binds nowhere else.
   */
  const stays = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    if (assetImport(bare)) {
      return true;
    }
    const address = stringOf(bare);
    return address !== undefined && addressStays(address);
  };

  /**
   * Whether `node` is a plain value the file makes itself, never an element:
   * an object or array literal, a typed array, a `Map`, or a `const` bound
   * once to one. No write to it loads anything.
   */
  const isOwnLiteral = (node: Node | undefined, depth = 0): boolean => {
    const bare = unwrap(node);
    if (bare?.type === "ObjectExpression" || bare?.type === "ArrayExpression") {
      return true;
    } else if (
      bare?.type === "NewExpression" ||
      bare?.type === "CallExpression"
    ) {
      const callee = pathOf(child(bare, "callee"))?.join(".") ?? "";
      return PLAIN_MAKERS.has(callee) && global(callee.split(".")[0] ?? "");
    }
    return (
      bare?.type === "Identifier" &&
      depth < 8 &&
      isOwnLiteral(file.constant(nameOf(bare)), depth + 1)
    );
  };

  /**
   * Whether `value`, set to load `kind` by `operator`, is pinned to the page:
   * an address that stays, or HTML whose every address does. A part of an
   * address (`a.host`) never is: it moves whatever address is there.
   */
  const pinned = (
    kind: Loads,
    value: Node | undefined,
    operator = "=",
  ): boolean => {
    if (operator !== "=" || kind === "part" || kind === "code") {
      return false;
    } else if (isNumeric(value)) {
      return true;
    } else if (kind === "html") {
      const html = stringOf(value);
      return html !== undefined && htmlStays(html);
    }
    return stays(value);
  };

  /**
   * Whether `value`, set to load `kind`, can run code the reader never reads:
   * an `on…` attribute's (`kind` `code`), HTML holding a script, a handler or
   * a `javascript:` address, or HTML the reader can't pin, and a `javascript:`
   * address written out.
   */
  const runsCode = (kind: Loads, value: Node | undefined): boolean => {
    if (kind === "code") {
      return true;
    } else if (kind === "html") {
      const html = stringOf(value);
      return !isNumeric(value) && (html === undefined || readHtml(html).code);
    }
    const address = stringOf(value);
    return kind === "address" && address !== undefined && runsAddress(address);
  };

  /**
   * The node an object literal sets `__html` to (React's
   * `dangerouslySetInnerHTML`); `null` when the reader can't tell.
   */
  const htmlProperty = (object: Node | undefined): Node | null | undefined => {
    const bare = unwrap(object);
    if (bare?.type !== "ObjectExpression") {
      return null;
    }
    let found: Node | null | undefined;
    for (const property of children(bare, "properties")) {
      if (property?.type !== "Property" || property.computed === true) {
        return null;
      }
      if (
        (keyName(property) ?? stringOf(child(property, "key"))) === "__html"
      ) {
        found = property.kind === "init" ? child(property, "value") : null;
      }
    }
    return found;
  };

  /** The uses loading `kind` by setting `value` makes, at `at`. */
  const loads = (at: number, kind: Loads, value: Node | undefined) => {
    uses.push({ at, key: "network" });
    if (runsCode(kind, value)) {
      uses.push({ at, entry: COMPUTED, key: "eval" });
    }
  };

  /**
   * Whether `key`, a computed key the tree doesn't pin, could name a member
   * that loads on `object`: any, unless `object` is a plain value of the
   * file's own, the key a number, or a template whose text rules them out.
   */
  const mayName = (
    object: Node | undefined,
    key: Node | undefined,
    names: Iterable<string>,
  ): boolean => {
    const start = builtString(key) ? leadingText(key) : undefined;
    const symbol = pathOf(key);
    return !(
      isOwnLiteral(object) ||
      isNumeric(key) ||
      // `x[Symbol.iterator]`: a symbol, never a name.
      (symbol?.length === 2 && symbol[0] === "Symbol" && global("Symbol")) ||
      (start !== undefined &&
        start !== "" &&
        ![...names].some((loads) => loads.startsWith(start)))
    );
  };

  /**
   * Whether `node` is a window other than through a binding of the file's:
   * `window`, `top`, `opener`, `frame.contentWindow`, `document.defaultView`.
   */
  const isWindow = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    if (bare?.type === "Identifier") {
      const name = nameOf(bare);
      return (GLOBAL_OBJECTS.has(name) || WINDOWS.has(name)) && !isLocal(bare);
    }
    return (
      bare?.type === "MemberExpression" &&
      (WINDOWS.has(memberName(bare) ?? "") ||
        (GLOBAL_OBJECTS.has(memberName(bare) ?? "") &&
          isWindow(child(bare, "object"))))
    );
  };

  /**
   * Whether `node` is a window's location: the global `location`, or any
   * object's `location`, as `top.location` or `frame.contentWindow.location`.
   */
  const isLocation = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    return bare?.type === "Identifier"
      ? nameOf(bare) === "location" && !isLocal(bare)
      : bare?.type === "MemberExpression" && memberName(bare) === "location";
  };

  /** Whether `node` is a document: `document` or any object's `document`. */
  const isDocument = (node: Node | undefined, depth = 0): boolean => {
    const bare = unwrap(node);
    if (DOCUMENTS.has(pathOf(bare)?.at(-1) ?? "")) {
      return true;
    } else if (bare?.type === "Identifier" && depth < 8) {
      // `const d = document; d.write(h)`.
      return isDocument(file.constant(nameOf(bare)), depth + 1);
    } else if (bare?.type === "CallExpression" && depth < 8) {
      // `document.open().write(h)`: `open` with fewer than three arguments
      // gives the document back.
      const callee = unwrap(child(bare, "callee"));
      return (
        callee?.type === "MemberExpression" &&
        memberName(callee) === "open" &&
        isDocument(child(callee, "object"), depth + 1)
      );
    }
    return false;
  };

  /**
   * Whether `node` is a prototype of the page's own (`Element.prototype`,
   * `HTMLIFrameElement.prototype`), whose members set HTML and attributes.
   */
  const domPrototype = (node: Node | undefined, depth = 0): boolean => {
    const bare = unwrap(node);
    if (bare?.type === "Identifier" && depth < 8) {
      // `const P = Element.prototype`.
      return domPrototype(file.constant(nameOf(bare)), depth + 1);
    }
    const path = pathOf(bare);
    return (
      path?.at(-1) === "prototype" &&
      /^(?:\w*Element|Node|Document|DocumentFragment|ShadowRoot|Range|Window|EventTarget)$/u.test(
        path.at(-2) ?? "",
      )
    );
  };

  /**
   * Whether the member `name` of `object` sets HTML or an attribute: any
   * object's `setAttribute` and the like, a document's `write`.
   */
  const handsOnCode = (
    name: string | undefined,
    object: Node | undefined,
  ): boolean =>
    name !== undefined &&
    HANDS_ON_CODE.has(name) &&
    (!(name === "write" || name === "writeln") ||
      isDocument(object) ||
      isPrototype(object));

  /** Whether `node` is the page's navigation: `navigation`, `window.navigation`. */
  const isNavigation = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    return bare?.type === "Identifier"
      ? nameOf(bare) === "navigation" && !isLocal(bare)
      : bare?.type === "MemberExpression" && memberName(bare) === "navigation";
  };

  /**
   * Whether `node` is a navigator: `navigator`, any object's `navigator`, a
   * `const` bound to one, or its prototype (`Navigator.prototype`).
   */
  const isNavigator = (node: Node | undefined, depth = 0): boolean => {
    const bare = unwrap(node);
    if (bare?.type === "Identifier") {
      return (
        (NAVIGATORS.has(nameOf(bare)) && !isLocal(bare)) ||
        (depth < 8 && isNavigator(file.constant(nameOf(bare)), depth + 1))
      );
    }
    const path = pathOf(bare);
    return (
      bare?.type === "MemberExpression" &&
      (NAVIGATORS.has(memberName(bare) ?? "") ||
        (path?.at(-1) === "prototype" &&
          /^(?:Worker)?Navigator$/u.test(path.at(-2) ?? "")))
    );
  };

  /**
   * Whether a string at `place` is a key handed, with a navigator, to the same
   * call: `Reflect.get(navigator, "credentials")`, an array of it
   * (`["credentials"]`), or a descriptor of `Navigator.prototype`'s.
   */
  const keyOfNavigator = (place: Place): boolean => {
    const call =
      place.parent?.type === "ArrayExpression" && place.grand !== undefined
        ? place.grand
        : place.parent;
    return (
      (call?.type === "CallExpression" || call?.type === "NewExpression") &&
      children(call, "arguments").some((arg) => isNavigator(arg))
    );
  };

  /**
   * Whether `call` takes a navigator off a window by key, the key and the
   * window both its arguments: `Reflect.get(self, "navigator" as const)`, a
   * key a `const` or a `+` names, or an array of keys.
   */
  const navigatorByKey = (call: Node): boolean => {
    const args = children(call, "arguments").map((arg) => {
      let bare = unwrap(arg);
      // `(0, self)`.
      while (bare?.type === "SequenceExpression") {
        bare = unwrap(children(bare, "expressions").at(-1));
      }
      return bare;
    });
    return (
      args.some((arg) => isWindow(arg)) &&
      args.some((arg) =>
        (arg?.type === "ArrayExpression"
          ? children(arg, "elements")
          : [arg]
        ).some((key) => NAVIGATORS.has(stringOf(key) ?? "")),
      )
    );
  };

  /**
   * Whether a navigator at `place` is handed on: anything but a member read
   * off it (`navigator.userAgent`), a test or a `typeof`. Handed on, any of
   * its members can be read, `credentials` among them, by a name no reader
   * sees.
   */
  const navigatorHandedOn = (place: Place): boolean =>
    !(
      place.parent?.type === "MemberExpression" &&
      place.key === "object" &&
      // `navigator.valueOf()` and `navigator.__proto__` give it back.
      memberName(place.parent) !== "valueOf" &&
      memberName(place.parent) !== "__proto__"
    ) &&
    !onlyTypeOf(place) &&
    !onlyTested(place);

  /** Whether `node` is the SDK's `browser`: `browser`, any object's `browser`, or a name bound to one. */
  const isBrowser = (node: Node | undefined, depth = 0): boolean => {
    const bare = unwrap(node);
    return bare?.type === "Identifier"
      ? nameOf(bare) === "browser" ||
          // `import { browser as b } from "…"`, `const b = browser`.
          importOf(bare)?.name === "browser" ||
          (depth < 8 && isBrowser(file.constant(nameOf(bare)), depth + 1))
      : bare?.type === "MemberExpression" && memberName(bare) === "browser";
  };

  /**
   * Whether `node` is surely the SDK's `browser`: a global `browser`, one
   * imported (`import { browser as b }`) or any object's (`domicile.browser`),
   * or a `const` bound to one. Not a local merely named `browser`.
   */
  const sdkBrowser = (node: Node | undefined, depth = 0): boolean => {
    const bare = unwrap(node);
    if (bare?.type !== "Identifier") {
      return (
        bare?.type === "MemberExpression" && memberName(bare) === "browser"
      );
    }
    const name = nameOf(bare);
    return (
      (name === "browser" && !isLocal(bare)) ||
      importOf(bare)?.name === "browser" ||
      (depth < 8 && sdkBrowser(file.constant(name), depth + 1))
    );
  };

  /** Whether `node`, a callee, is a window's `open`. */
  const isOpen = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    return bare?.type === "Identifier"
      ? nameOf(bare) === "open" && !isLocal(bare)
      : bare?.type === "MemberExpression" &&
          memberName(bare) === "open" &&
          isWindow(child(bare, "object"));
  };

  /**
   * What setting `object`'s member `name` loads: an address, HTML, or
   * nothing. A name the tree doesn't pin could be any of them.
   */
  const loadsBy = (
    object: Node | undefined,
    name: string | undefined,
    key?: Node | undefined,
  ): Loads | undefined => {
    if (name === undefined) {
      // A key the tree doesn't pin could name any of them
      // (`img["SRC".toLowerCase()]`), unless it is a plain object of the
      // file's own, or a template whose text already rules them all out
      // (`el[`on${name}`]`).
      return (isLocation(object) && !isNumeric(key)) ||
        mayName(object, key, [
          ...LOADS_ADDRESS,
          ...LOADS_HTML,
          ...ADDRESS_PARTS,
          "location",
        ])
        ? "address"
        : undefined;
    } else if (name === "background" && pathOf(object)?.at(-1) === "style") {
      // `el.style.background`: CSS, not the `background` attribute.
      return undefined;
    } else if (ADDRESS_PARTS.has(name)) {
      // `a.host = "evil.com"`, `location.protocol = …`, `meta.httpEquiv =
      // "refresh"`: an address moved part by part, or a refresh.
      return isOwnLiteral(object) ? undefined : "part";
    } else if (
      name === "location" ||
      LOADS_ADDRESS.has(name) ||
      (isLocation(object) && name !== "hash")
    ) {
      return "address";
    }
    return LOADS_HTML.has(name) ? "html" : undefined;
  };

  /** What setting `target`, an assignment's or a pattern's, loads. */
  const loadsAt = (target: Node | undefined): Loads | undefined => {
    const bare = unwrap(target);
    if (isLocation(bare)) {
      return "address";
    } else if (bare?.type !== "MemberExpression") {
      return undefined;
    }
    return loadsBy(
      child(bare, "object"),
      memberName(bare),
      child(bare, "property"),
    );
  };

  /** The targets a pattern or an assignment's left side writes. */
  const targetsOf = (node: Node | undefined): (Node | undefined)[] => {
    const bare = unwrap(node);
    switch (bare?.type) {
      case "ObjectPattern":
        return children(bare, "properties").flatMap((property) =>
          targetsOf(
            property?.type === "RestElement"
              ? child(property, "argument")
              : child(property, "value"),
          ),
        );
      case "ArrayPattern":
        return children(bare, "elements").flatMap(targetsOf);
      case "RestElement":
        return targetsOf(child(bare, "argument"));
      case "AssignmentPattern":
        return targetsOf(child(bare, "left"));
      default:
        return [bare];
    }
  };

  /**
   * Uses an assignment makes: loading an address or HTML by setting what loads
   * it, `img.src = …`, `location.href = …`, `top.location = …`,
   * `el.innerHTML = …`, also through a destructuring or a `for…of`.
   */
  const assigned = (node: Node) => {
    const left = unwrap(child(node, "left"));
    const value = child(node, "right");
    const operator = stringField(node, "operator") ?? "=";
    const direct = !PATTERNS.has(left?.type ?? "");
    for (const target of targetsOf(left)) {
      const kind = loadsAt(target);
      if (
        kind !== undefined &&
        !(
          direct &&
          node.type === "AssignmentExpression" &&
          pinned(kind, value, operator)
        )
      ) {
        // Counted already, whatever it stores.
        loads(
          node.start,
          kind,
          direct && node.type === "AssignmentExpression" ? value : undefined,
        );
      } else if (
        target?.type === "MemberExpression" &&
        ["=", "||=", "&&=", "??="].includes(operator)
      ) {
        storeOnto(
          node.start,
          child(target, "object"),
          calledAs(target),
          direct && node.type === "AssignmentExpression" ? value : undefined,
        );
      }
    }
  };

  /**
   * Uses a write through `Object` or `Reflect` makes: `Object.assign(img, {
   * src })`, `Reflect.set(img, "src", …)`, `Object.defineProperty(…)`.
   */
  const written = (node: Node, named: string) => {
    const [target, ...rest] = children(node, "arguments");
    const network = () => uses.push({ at: node.start, key: "network" });
    const fromObject = (
      object: Node | undefined,
      setTo: (value: Node | undefined) => Node | undefined,
      loadsWith = setTo,
    ) => {
      const bare = unwrap(object);
      if (isOwnLiteral(target)) {
        return;
      } else if (bare?.type !== "ObjectExpression") {
        // `Object.assign(img, o)`: any key, set to anything.
        network();
        return;
      }
      for (const property of children(bare, "properties")) {
        if (property?.type !== "Property") {
          // `{ ...o }`: any key, set to anything.
          network();
          continue;
        }
        const key = child(property, "key");
        const name =
          property.computed === true
            ? stringOf(key)
            : (stringField(key, "name") ?? stringOf(key));
        // A getter is called, and what it returns is stored.
        const stored = (to: typeof setTo) =>
          property.kind === "get" ? undefined : to(child(property, "value"));
        // `{ a: img[k] }`: a method by a key the reader can't pin, stored.
        flows(node, stored(setTo));
        storeOnto(
          node.start,
          target,
          name === undefined ? undefined : `.${name}`,
          stored(setTo),
        );
        const kind = loadsBy(target, name, key);
        if (kind !== undefined && !pinned(kind, stored(loadsWith))) {
          loads(node.start, kind, stored(loadsWith));
        }
      }
    };
    /**
     * The node a descriptor literal sets its `name` member to: the last one
     * written. `null` when the reader can't tell (not a literal, a spread, a
     * key it can't pin, or an accessor of the descriptor's own, which
     * `defineProperty` calls); `undefined` when it sets none.
     */
    const descriptorMember = (
      descriptor: Node | undefined,
      name: string,
    ): Node | null | undefined => {
      const bare = unwrap(descriptor);
      if (bare?.type !== "ObjectExpression") {
        return null;
      }
      let found: Node | undefined;
      for (const property of children(bare, "properties")) {
        const key = child(property, "key");
        const keyName =
          property?.computed === true
            ? stringOf(key)
            : (stringField(key, "name") ?? stringOf(key));
        if (property?.type !== "Property" || keyName === undefined) {
          return null;
        } else if (keyName === name) {
          if (property.kind !== "init") {
            return null;
          }
          found = child(property, "value");
        }
      }
      return found;
    };
    /** The value a descriptor sets, if the reader can tell. */
    const descriptorValue = (descriptor: Node | undefined) =>
      descriptorMember(descriptor, "value") ?? undefined;
    /**
     * What reading the member a descriptor defines gives, if the reader can
     * tell: its value, or what its getter returns when that is an arrow with
     * an expression body (`get: () => +size`).
     */
    const descriptorRead = (descriptor: Node | undefined) => {
      const value = descriptorMember(descriptor, "value");
      const getter = descriptorMember(descriptor, "get");
      if (value === null || getter === null) {
        return undefined;
      } else if (value !== undefined) {
        return value;
      }
      const bare = unwrap(getter);
      return bare?.type === "ArrowFunctionExpression" &&
        bare.expression === true
        ? child(bare, "body")
        : undefined;
    };
    if (named === "Object.assign") {
      for (const source of rest) {
        fromObject(source, (value) => value);
      }
    } else if (named === "Object.defineProperties") {
      fromObject(rest[0], descriptorRead, descriptorValue);
    } else {
      const kind = loadsBy(target, stringOf(rest[0]), rest[0]);
      const value =
        named === "Reflect.set" ? rest[1] : descriptorValue(rest[1]);
      const name = stringOf(rest[0]);
      const read = named === "Reflect.set" ? rest[1] : descriptorRead(rest[1]);
      // `{ get: () => img[k] }`: a method by a key the reader can't pin,
      // stored.
      flows(node, read);
      storeOnto(
        node.start,
        target,
        name === undefined ? undefined : `.${name}`,
        read,
      );
      if (kind !== undefined && !pinned(kind, value)) {
        loads(node.start, kind, value);
      }
    }
  };

  /** What setting the attribute `name` loads; a name not pinned could be any. */
  const attributeLoads = (name: string | undefined): Loads | undefined => {
    if (name === undefined || name.startsWith("on")) {
      // `setAttribute("onclick", …)`: a handler, its value code.
      return "code";
    } else if (ADDRESS_ATTRIBUTES.has(name)) {
      return "address";
    } else if (name === "http-equiv") {
      return "part";
    }
    return LOADS_HTML.has(name) ? "html" : undefined;
  };

  /**
   * Uses a call that loads an address or HTML makes: a window's `open`,
   * `location.assign`, `navigation.navigate`, `setAttribute("src", …)`,
   * `insertAdjacentHTML`, `document.write`, the SDK's `browser.open`.
   */
  const loaded = (node: Node) => {
    const callee = unwrap(child(node, "callee"));
    const args = children(node, "arguments");
    const [first] = args;
    const object =
      callee?.type === "MemberExpression"
        ? unwrap(child(callee, "object"))
        : undefined;
    const name =
      callee?.type === "MemberExpression" ? memberName(callee) : undefined;
    const named = globalNamed(pathOf(callee) ?? []);
    const network = () => uses.push({ at: node.start, key: "network" });
    if (isOpen(callee)) {
      network();
    } else if (
      (name === "assign" || name === "replace") &&
      isLocation(object)
    ) {
      network();
    } else if (name === "navigate" && isNavigation(object) && !stays(first)) {
      network();
    } else if (
      name === "open" &&
      isDocument(object) &&
      (args.length >= 3 || args.some((arg) => arg?.type === "SpreadElement"))
    ) {
      // `document.open(url, name, features)` is `window.open`.
      network();
    } else if (
      (name === "write" || name === "writeln") &&
      isDocument(object) &&
      !args.every((arg) => pinned("html", arg))
    ) {
      network();
      if (args.some((arg) => runsCode("html", arg))) {
        uses.push({ at: node.start, entry: COMPUTED, key: "eval" });
      }
    } else if (
      name !== undefined &&
      PARSES_HTML.has(name) &&
      !pinned("html", args[PARSES_HTML.get(name) ?? 0])
    ) {
      const html = args[PARSES_HTML.get(name) ?? 0];
      if (name === "setHTML" || name === "parseHTML") {
        // They drop scripts and handlers, whatever their options say.
        network();
      } else if (name === "parseFromString") {
        // A `DOMParser`'s document runs no script, and its handlers only once
        // a node is moved into the page, which the reader can't follow; so
        // only HTML written out with code counts.
        network();
        const text = stringOf(html);
        if (text !== undefined && readHtml(text).code) {
          uses.push({ at: node.start, entry: COMPUTED, key: "eval" });
        }
      } else {
        loads(node.start, "html", html);
      }
    } else if (name === "toggleAttribute") {
      // `toggleAttribute("onerror")` makes the attribute, empty, for its
      // node's value to set.
      const attribute = stringOf(first)?.toLowerCase();
      if (attribute === undefined || attribute.startsWith("on")) {
        loads(node.start, "code", undefined);
      }
    } else if (name === "setAttribute" || name === "setAttributeNS") {
      const attribute = stringOf(args.at(-2))
        ?.toLowerCase()
        .replace(/^xlink:/u, "");
      const value = args.at(-1);
      const kind = attributeLoads(attribute);
      if (
        attribute === undefined &&
        stringOf(value) !== undefined &&
        stays(value) &&
        !/[()=`\\<&]/u.test(stringOf(value) ?? "(")
      ) {
        // `setAttribute(NAME, "2")`: by any name, a value that loads nothing
        // and, as a handler, calls or sets nothing.
      } else if (kind !== undefined && !pinned(kind, value)) {
        loads(node.start, kind, value);
      }
    } else if (
      ((name !== undefined && BROWSER_OPENS.has(name) && isBrowser(object)) ||
        (name !== undefined && HOST_OPENS.has(name))) &&
      !stays(first)
    ) {
      network();
    } else if (name !== undefined && ATTRIBUTE_NODES.has(name)) {
      // `getAttributeNode("src").value = u`,
      // `setAttributeNode(createAttribute("src"))`: an attribute set through
      // its node, unless the node is one by a name that loads nothing.
      const attribute = stringOf(args.at(-1))
        ?.toLowerCase()
        .replace(/^xlink:/u, "");
      if (
        name.startsWith("set") ||
        attribute === undefined ||
        attributeLoads(attribute) !== undefined
      ) {
        // Its value is set out of view, so a node that can be a handler's
        // (`createAttribute("onclick")`, or any set) runs code.
        loads(
          node.start,
          name.startsWith("set")
            ? "code"
            : (attributeLoads(attribute) ?? "code"),
          undefined,
        );
      }
    } else if (name === "execCommand") {
      // `document.execCommand("insertImage", false, u)` once `designMode`
      // is on.
      const command = stringOf(first)?.toLowerCase();
      const kind = command === "inserthtml" ? "html" : "address";
      if (
        command === undefined ||
        (LOADING_COMMANDS.has(command) && !pinned(kind, args[2]))
      ) {
        loads(node.start, command === undefined ? "code" : kind, args[2]);
      }
    } else if (methodsIn(callee).length > 0) {
      // `host[k](u)`, `(0, host[k])(u)`, `(c ? host[k] : g)(u)`: a method by
      // a key the tree can't pin could be any that loads.
      flows(node, callee);
    } else if (named === "Reflect.get" && global("Reflect")) {
      // `Reflect.get(host, "openBrowserWindow")`: a member read like
      // `host.openBrowserWindow`, handed on.
      const [target, key] = args;
      const member = stringOf(key);
      if (
        member === undefined
          ? domPrototype(target) || isDocument(target)
          : handsOnCode(member, target) || LOADS_HTML.has(member)
      ) {
        // `Reflect.get(Element.prototype, "setAttribute").call(el, …)`: as
        // the member handed on.
        uses.push({ at: node.start, entry: source(node), key: "eval" });
      }
      if (flowed.has(node)) {
        // Called another way, and counted there.
        return;
      }
      const reaches = [
        ...loadMethods,
        ...ATTRIBUTE_NODES,
        "attributes",
        "browser",
        "location",
        "navigation",
      ];
      if (
        member === undefined
          ? mayName(target, key, reaches)
          : reaches.includes(member) && !isOwnLiteral(target)
      ) {
        network();
      }
    } else if (DESCRIBES.has(named) && global(named.split(".")[0] ?? "")) {
      described(node, named);
    } else if (WRITES.has(named) && global(named.split(".")[0] ?? "")) {
      written(node, named);
    }
  };

  /**
   * Uses a descriptor read makes: a setter or a method that loads, taken off
   * its object to be called another way:
   * `Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src").set`.
   */
  const described = (node: Node, named: string) => {
    const [target, key] = children(node, "arguments");
    const name = stringOf(key);
    let loads: boolean;
    if (named === "Object.getOwnPropertyDescriptors") {
      loads = !isOwnLiteral(target);
    } else if (name === undefined) {
      loads = mayName(target, key, [
        ...loadMethods,
        ...LOADS_ADDRESS,
        ...LOADS_HTML,
        ...ADDRESS_PARTS,
        "attributes",
        "location",
      ]);
    } else {
      loads =
        loadsBy(target, name) !== undefined ||
        loadMethods.has(name) ||
        ATTRIBUTE_NODES.has(name) ||
        name === "attributes";
    }
    if (loads) {
      uses.push({ at: node.start, key: "network" });
      if (
        (name === undefined && domPrototype(target)) ||
        (name !== undefined &&
          (LOADS_HTML.has(name) || HANDS_ON_CODE.has(name)))
      ) {
        // `getOwnPropertyDescriptor(Element.prototype, "innerHTML").set`:
        // what sets HTML or an attribute, taken off to be called another way.
        uses.push({ at: node.start, entry: source(node), key: "eval" });
      }
    }
  };

  /**
   * Whether destructuring `name` out of what `declaration` (a declarator or an
   * assignment) destructures hands on what loads addresses: the SDK's
   * `browser`, or a window's `location`, `navigation` or `open`.
   */
  const destructuresLoading = (
    name: string,
    declaration: Node | undefined,
  ): boolean => {
    const source = child(
      declaration,
      declaration?.type === "AssignmentExpression" ||
        declaration?.type === "AssignmentPattern"
        ? "right"
        : "init",
    );
    return (
      name === "browser" ||
      name === "showNotification" ||
      // `const { navigator: n } = self`: handed on.
      NAVIGATORS.has(name) ||
      (name === "credentials" && isNavigator(source)) ||
      // `const { openBrowserWindow } = host`, `const { write } = document`,
      // `const { setAttribute } = img`: a method that loads, off any object.
      name === "setAttribute" ||
      name === "setAttributeNS" ||
      name === "write" ||
      name === "writeln" ||
      name === "execCommand" ||
      name === "attributes" ||
      ATTRIBUTE_NODES.has(name) ||
      PARSES_HTML.has(name) ||
      HOST_OPENS.has(name) ||
      NETWORK_MEMBERS.has(name) ||
      (BROWSER_OPENS.has(name) && isBrowser(source)) ||
      ((name === "assign" || name === "replace") && isLocation(source)) ||
      (name === "navigate" && isNavigation(source)) ||
      (["location", "navigation", "open"].includes(name) &&
        (isWindow(source) || isDocument(source) || isPrototype(source)))
    );
  };

  /** Whether the read at `place` is only tested for truth or compared. */
  const onlyTested = (place: Place): boolean => {
    const { key, parent } = place;
    return (
      onlyCompared(place) ||
      (key === "test" &&
        (parent?.type === "IfStatement" ||
          parent?.type === "ConditionalExpression" ||
          parent?.type === "WhileStatement" ||
          parent?.type === "DoWhileStatement")) ||
      (parent?.type === "UnaryExpression" &&
        stringField(parent, "operator") === "!")
    );
  };

  /** Whether the read at `place` is a call's callee, so the call counts it. */
  const isCallee = ({ key, parent }: Place): boolean =>
    parent?.type === "CallExpression" && key === "callee";

  /** Whether `place` is where a value is written, not read. */
  const isWritten = ({ grand, key, parent }: Place): boolean =>
    (parent?.type === "AssignmentExpression" && key === "left") ||
    ((parent?.type === "ForOfStatement" || parent?.type === "ForInStatement") &&
      key === "left") ||
    PATTERNS.has(parent?.type ?? "") ||
    (parent?.type === "Property" &&
      grand?.type === "ObjectPattern" &&
      key === "value");

  /** Whether the read at `place` is only of one of its members: `x.y`. */
  const isMemberObject = ({ key, parent }: Place): boolean =>
    parent?.type === "MemberExpression" && key === "object";

  /**
   * Whether `node`, read at `place`, hands on what loads addresses: a
   * window's `location`, `open` or a location's `assign`, `navigation` or its
   * `navigate`, or the SDK's `browser`. A reader can't follow what is then
   * done with it.
   */
  /**
   * Whether the value read at `place` is a function handed on to be called
   * another way: `.call`/`.apply`/`.bind` read off it, or `Reflect.apply`.
   */
  const handsOnValue = (place: Place): boolean => {
    const { key, parent } = place;
    if (parent?.type === "MemberExpression" && key === "object") {
      return ["apply", "bind", "call"].includes(memberName(parent) ?? "");
    }
    return (
      parent?.type === "CallExpression" &&
      key === "arguments" &&
      globalNamed(pathOf(child(parent, "callee")) ?? []) === "Reflect.apply" &&
      global("Reflect")
    );
  };

  /**
   * Whether the value read at `place` goes anywhere at all: bound, passed,
   * stored, returned or called, rather than only read a member of (other
   * than `.call`/`.apply`/`.bind`), compared, tested or dropped.
   */
  const valueUsed = (place: Place): boolean => {
    const { key, parent } = place;
    if (parent?.type === "MemberExpression" && key === "object") {
      return handsOnValue(place);
    }
    return !(
      onlyTested(place) ||
      onlyTypeOf(place) ||
      parent?.type === "ExpressionStatement" ||
      (parent?.type === "BinaryExpression" &&
        stringField(parent, "operator") !== "+") ||
      (parent?.type === "UnaryExpression" &&
        stringField(parent, "operator") !== "void")
    );
  };

  /**
   * Whether `attributes`, read at `place`, is only counted (`.length`) or
   * has a member called that a `NamedNodeMap` doesn't have (`.map(…)`), which
   * on an element calls an attribute's node and throws.
   */
  const inertAttributes = ({ grand, key, parent }: Place): boolean => {
    if (parent?.type !== "MemberExpression" || key !== "object") {
      return false;
    }
    const member = memberName(parent);
    return (
      member === "length" ||
      (member !== undefined &&
        !NAMED_NODE_MAP.has(member) &&
        grand?.type === "CallExpression" &&
        unwrap(child(grand, "callee")) === parent)
    );
  };

  const handsOnLoading = (node: Node, place: Place): boolean => {
    const path = pathOf(node);
    if (onlyTypeOf(place) || isWritten(place)) {
      return false;
    } else if (
      path !== undefined &&
      globalNamed(path) === "Audio" &&
      isGlobal(node, path, "Audio") &&
      !(place.parent?.type === "TSEnumMember" && place.key === "id")
    ) {
      // `const A = Audio`, `Reflect.construct(Audio, [u])`: what loads its
      // argument, handed on to be made another way.
      return (
        !(place.parent?.type === "NewExpression" && place.key === "callee") &&
        !isMemberObject(place) &&
        !onlyCompared(place) &&
        !(
          place.parent?.type === "BinaryExpression" &&
          stringField(place.parent, "operator") === "instanceof"
        )
      );
    } else if (
      (isLocation(node) || isNavigation(node)) &&
      (unwrap(node)?.type === "Identifier" ||
        isWindow(child(node, "object")) ||
        isDocument(child(node, "object")))
    ) {
      return !isMemberObject(place);
    } else if (isOpen(node)) {
      return !isCallee(place);
    }
    const bare = unwrap(node);
    if (bare?.type !== "MemberExpression") {
      return false;
    }
    const name = memberName(bare);
    const object = child(bare, "object");
    return (
      ((((name === "assign" || name === "replace") && isLocation(object)) ||
        (name === "navigate" && isNavigation(object)) ||
        (name !== undefined && BROWSER_OPENS.has(name) && isBrowser(object)) ||
        // `img.setAttribute.call(img, "src", u)`, `const f = host.openAppWindow`:
        // a method that loads, handed on to be called another way.
        name === "setAttribute" ||
        name === "setAttributeNS" ||
        name === "execCommand" ||
        (name !== undefined && ATTRIBUTE_NODES.has(name)) ||
        (name !== undefined && PARSES_HTML.has(name)) ||
        (name !== undefined && HOST_OPENS.has(name)) ||
        // `Document.prototype.write.call(document, h)`,
        // `Window.prototype.open.call(window, u)`.
        ((name === "write" || name === "writeln" || name === "open") &&
          (isDocument(object) || isPrototype(object)))) &&
        !isCallee(place)) ||
      // `host[k].call(host, u)`: a method by a key the tree can't pin,
      // handed on. Off an object that holds such methods by its kind
      // (`run(host[k], u)`), any use of it at all.
      (!isCallee(place) &&
        !flowed.has(bare) &&
        anyMethod(bare) &&
        (handsOnValue(place) || (sinkBearing(object) && valueUsed(place)))) ||
      // Any object's `browser`, since the desktop can have any name, unless
      // only tested: `if (window.browser)`, `w.browser ? a : b`.
      (name === "browser" && !isMemberObject(place) && !onlyTested(place)) ||
      // An element's attribute nodes, whose `value` sets each attribute:
      // `img.attributes.src.value = u`, other than counted.
      (name === "attributes" &&
        !isOwnLiteral(object) &&
        !inertAttributes(place))
    );
  };

  /**
   * A member of `process`, by a fail-closed list: one no rule reads and no
   * review cleared (`loadEnvFile`, which sets variables from a file) is
   * `eval`. Its listener methods return `process` itself, so they pass only
   * as a call whose result is dropped: `process.on("exit", f);`.
   */
  const processMember = (
    node: Node,
    property: string | undefined,
    place: Place,
  ) => {
    const name = property ?? "";
    if (RETURNS_EMITTER.has(name)) {
      if (
        !(
          place.parent?.type === "CallExpression" &&
          place.key === "callee" &&
          place.grand?.type === "ExpressionStatement"
        )
      ) {
        // `const p = process.on("x", f)`, ``process.off`x` ``: `process`
        // handed on.
        uses.push({
          at: node.start,
          entry: source(place.parent ?? node),
          key: "exposesHost",
        });
      }
    } else if (
      !PROCESS_MEMBERS.has(name) &&
      !PROCESS_NATIVE.has(name) &&
      name !== "execve"
    ) {
      uses.push({ at: node.start, entry: source(node), key: "native" });
    }
  };

  /** Uses a member access makes. */
  const member = (node: Node, place: Place) => {
    if (file.counted.has(node)) {
      return;
    }
    const object = unwrap(child(node, "object"));
    const property = memberName(node);
    const objectPath = pathOf(object) ?? [];
    const root = objectPath.join(".");
    const named = globalNamed(objectPath);
    const memberOf =
      place.parent?.type === "MemberExpression" && place.key === "object";
    const called =
      place.parent?.type === "CallExpression" && place.key === "callee";
    if (!called && isPluginHook(property)) {
      // `build.onLoad.call(build, …)`, `const h = build.onLoad`: a plugin
      // hook reached other than by calling it, so its call isn't read.
      uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
    }
    if (
      property === "valueOf" ||
      (property === "species" && named === "Symbol" && global("Symbol"))
    ) {
      // `import.meta.valueOf()`, `Array[Symbol.species]`: the object itself,
      // under a name no rule follows.
      uses.push({ at: node.start, entry: source(node), key: "reflection" });
    }
    if (
      TIMERS.has(property ?? "") &&
      isGlobalObject(object) &&
      timerHandedOn(node, place)
    ) {
      // `window.setTimeout.bind(window, code)`: see `reference`.
      uses.push({ at: node.start, entry: listedAs(node, place), key: "eval" });
    }
    if (isWindowAdder(node) && adderValue(node, place)) {
      // `reg(window.addEventListener)`: as the global, handed on.
      uses.push(
        { at: node.start, entry: listedAs(node, place), key: "globals" },
        { at: node.start, entry: listedAs(node, place), key: "exposesHost" },
      );
    }
    const processFrom = importOf(object);
    if (
      (named === "process" && isGlobal(object, objectPath, "process")) ||
      (processFrom !== undefined &&
        PROCESS.has(processFrom.source) &&
        (processFrom.name === "*" || processFrom.name === "default"))
    ) {
      processMember(node, property, place);
    }
    if (
      property === "getBuiltinModule" &&
      !(named === "process" && isGlobal(object, objectPath, "process"))
    ) {
      // `globalThis.process.getBuiltinModule`, `P.getBuiltinModule` off a
      // `node:process` import: a loader reached by a name no rule follows.
      loaderHandedOn(node, place, source(node));
    }
    if (
      isChanged(place) &&
      !isPrototype(object) &&
      (isBuiltIn(object) ||
        isEnvironment(object) ||
        (isGlobalObject(object) && SHARED.has(property ?? "")))
    ) {
      // `JSON.parse = f`, `require("node:fs/promises").readFile = f`: what
      // every other file calls, changed. `import.meta.env.PATH = d` too:
      // it is `process.env`, which picks the file each start runs.
      uses.push({
        at: node.start,
        entry: source(place.parent ?? node),
        key: "patchesShared",
      });
    }
    if (isPrototype(object) && isChanged(place)) {
      // `Object.prototype.zz = …`: see `prototypeValue`.
      uses.push({ at: node.start, entry: source(node), key: "patchesShared" });
    }
    if (
      isGlobalObject(object) &&
      (GLOBAL_OBJECTS.has(property ?? "") ||
        property === "frames" ||
        property === "documentPictureInPicture" ||
        property === "open" ||
        property === "opener" ||
        property === "parent" ||
        property === "top" ||
        property === "valueOf")
    ) {
      // `globalThis.self`, `globalThis.valueOf()`: the global object itself,
      // under a name the reader doesn't follow. (`open` and
      // `documentPictureInPicture` make a new window, not this one, which
      // is handed on with them.)
      uses.push({ at: node.start, entry: source(node), key: "globals" });
      if (
        property === "open"
          ? !calledDirectly(place)
          : property !== "documentPictureInPicture" || passedOn(place)
      ) {
        uses.push({ at: node.start, entry: source(node), key: "exposesHost" });
      }
    } else if (isGlobalObject(object) && isChanged(place) && !inert(place)) {
      // `globalThis.zz = function () { return this; }`: a function on the
      // global object, called as its method, gets it as `this`.
      uses.push({
        at: node.start,
        entry: source(place.parent ?? node),
        key: "globals",
      });
    } else if (
      isWindowRoot(node) &&
      !(isEvent(object, "any") && onlyCompared(place))
    ) {
      // A document's or a frame's window, an event's: a global object. A
      // window's frame by its number (`frames[0]`) reads as its bare name.
      // An event's only compared (`e.source !== parent`) reaches nothing.
      windowRoot(
        node,
        place,
        !(numericKey(node) && isGlobalObject(object) && !passedOn(place)),
      );
    } else if (
      property === "composedPath" &&
      ((isEvent(object, "any") && !calledDirectly(place)) ||
        isPrototype(object))
    ) {
      // `const cp = e.composedPath`, `Event.prototype.composedPath`: the
      // path, with the window last, read where the reader can't follow.
      uses.push(
        { at: node.start, entry: source(node), key: "globals" },
        { at: node.start, entry: source(node), key: "exposesHost" },
      );
    } else if (property !== undefined && spellsPrototype(property)) {
      if (property === "prototype" || property === "getPrototypeOf") {
        if (
          property === "prototype" ||
          !(place.parent?.type === "CallExpression" && place.key === "callee")
        ) {
          prototypeValue(node, place);
        }
      } else {
        // `__proto__`, `setPrototypeOf`, `__defineGetter__`: a prototype
        // changed; `__lookupGetter__`: an accessor taken off its object, as
        // the global object's `self`, which then answers it; `prepareStackTrace`, `getFunction`, `getThis`: V8's call
        // sites, whose functions include CommonJS's wrapper (with its
        // `require`) and whose `this` can be the global object.
        uses.push({
          at: node.start,
          entry: source(node),
          key:
            writesPrototype(property) || isChanged(place)
              ? "patchesShared"
              : "reflection",
        });
      }
    } else if (
      GLOBAL_OBJECTS.has(root) &&
      global(root) &&
      SCRIPT_LOADERS.has(property ?? "") &&
      !onlyTypeOf(place)
    ) {
      uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
    } else if (
      GLOBAL_OBJECTS.has(root) &&
      global(root) &&
      ALIASED.has(property ?? "") &&
      !memberOf &&
      !onlyTypeOf(place)
    ) {
      // `globalThis.process`, handed on whole.
      handedOn(property ?? "", node, place);
    } else if (
      (named === "module" || named === "require") &&
      isGlobal(object, objectPath, named) &&
      !LOADS_NOTHING.has(property ?? "")
    ) {
      // `module.constructor`, `require.call`: a loader reached another way.
      loaderHandedOn(node, place, source(node));
    } else if (
      root === "import.meta" &&
      (property === "require" || property === undefined)
    ) {
      // `import.meta.require` other than called: a loader handed on.
      loaderHandedOn(node, place, source(node));
    } else if (property === "caller") {
      // `f.caller`: in CommonJS, the module wrapper, whose `arguments[1]` is
      // `require`.
      uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
    } else if (
      property === "constructor" &&
      !(
        memberOf &&
        place.parent !== undefined &&
        memberName(place.parent) === "prototype"
      ) &&
      !onlyCompared(place)
    ) {
      // `(() => {}).constructor`: any function's is `Function`, which runs a
      // string as code.
      uses.push({ at: node.start, entry: listedAs(node, place), key: "eval" });
    } else if (
      named === "process" &&
      isGlobal(object, objectPath, "process") &&
      node.computed === true &&
      property === undefined
    ) {
      handedOn("process", node, place);
    } else if (
      named === "Bun" &&
      isGlobal(object, objectPath, "Bun") &&
      node.computed === true &&
      property === undefined
    ) {
      handedOn("Bun", node, place);
    } else if (isEnvironment(node)) {
      for (const entry of variableOf(node, place)) {
        uses.push({ at: node.start, entry, key: "env" });
      }
      file.counted.add(object);
    } else if (property === "processes" && !file.started.has(node)) {
      uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
    } else if (
      START_REQUESTS.has(property ?? "") &&
      !file.started.has(node) &&
      place.parent?.type !== "SwitchCase" &&
      !(
        place.parent?.type === "BinaryExpression" &&
        /^[!=]==?$/u.test(stringField(place.parent, "operator") ?? "")
      )
    ) {
      // `{ argv, kind: KeyActionKind.Exec }`: a request built by hand.
      uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
    } else if (
      node.computed === true &&
      GLOBAL_OBJECTS.has(root) &&
      global(root) &&
      property === undefined
    ) {
      // `globalThis[k]`: any global, `process` and `require` among them.
      uses.push(
        { at: node.start, entry: source(node), key: "globals" },
        { at: node.start, entry: source(node), key: "exposesHost" },
      );
    } else if (
      node.computed === true &&
      property === undefined &&
      (named === "navigator" || named === "registration" || isNavigator(object))
    ) {
      // `navigator[k]`: any of its members, `storageBuckets` and
      // `sendBeacon` among them.
      uses.push({ at: node.start, key: "network" });
    } else if (
      node.computed === true &&
      property === undefined &&
      builtString(child(node, "property"))
    ) {
      // Any object's member by a name built from pieces.
      uses.push({ at: node.start, entry: source(node), key: "globals" });
    } else if (
      property === "fetch" &&
      ((GLOBAL_OBJECTS.has(root) && global(root)) ||
        root === "browser" ||
        isBrowser(object) ||
        root.endsWith(".browser"))
    ) {
      uses.push({ at: node.start, key: "network" });
    } else if (
      property !== undefined &&
      NETWORK_GLOBALS.has(property) &&
      GLOBAL_OBJECTS.has(root) &&
      global(root)
    ) {
      uses.push({ at: node.start, key: "network" });
    } else if (
      named === "process" &&
      isGlobal(object, objectPath, "process") &&
      property === "execve"
    ) {
      // Replaces the process with any program.
      uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
      uses.push({ at: node.start, entry: COMPUTED, key: "env" });
    } else if (
      named === "process" &&
      isGlobal(object, objectPath, "process") &&
      PROCESS_NATIVE.has(property ?? "")
    ) {
      if (property === "getBuiltinModule") {
        loaderHandedOn(node, place, source(node));
      } else if (property === "mainModule") {
        // The main module, with its loader and `exports` every file reads.
        uses.push(
          { at: node.start, entry: source(node), key: "loadsCode" },
          { at: node.start, entry: source(node), key: "exposesHost" },
        );
      } else {
        uses.push({ at: node.start, entry: source(node), key: "native" });
      }
    } else if (NETWORK_MEMBERS.has(property ?? "")) {
      uses.push({ at: node.start, key: "network" });
    } else if (
      NAVIGATORS.has(property ?? "") &&
      isWindow(object) &&
      navigatorHandedOn(place)
    ) {
      uses.push({ at: node.start, key: "network" });
    } else if (property === "showNotification") {
      if (!notifiesQuietly(place)) {
        // A service worker's notification, whose `icon` and the rest are
        // fetched.
        uses.push({ at: node.start, key: "network" });
      }
    } else if (
      property === "Notification" &&
      GLOBAL_OBJECTS.has(root) &&
      global(root)
    ) {
      uses.push({ at: node.start, key: "network" });
    } else if (property === "credentials" && isNavigator(object)) {
      // `navigator.credentials.get({ identity })`: federated sign-in, which
      // fetches an identity provider's config and accounts.
      uses.push({ at: node.start, key: "network" });
    } else if (named === "Bun" && isGlobal(object, objectPath, "Bun")) {
      if (property === "plugin" || property === "build") {
        writtenOut(property, node, place);
      }
      if (property === "plugin") {
        // A plugin's `onLoad` can hand any string to the loader as code.
        uses.push({
          at: node.start,
          entry: listedAs(node, place),
          key: "loadsCode",
        });
      } else if (BUN_NETWORK.has(property ?? "")) {
        uses.push({ at: node.start, key: "network" });
      } else if (property === "openInEditor") {
        // Starts `$VISUAL`, `$EDITOR` or the editor it is given, with every
        // variable.
        uses.push(
          { at: node.start, entry: COMPUTED, key: "programs" },
          { at: node.start, entry: COMPUTED, key: "env" },
        );
      } else if (
        property === "$" &&
        !(
          place.parent?.type === "TaggedTemplateExpression" &&
          place.key === "tag"
        )
      ) {
        uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
        uses.push({ at: node.start, entry: COMPUTED, key: "env" });
      } else if (
        (property === "spawn" || property === "spawnSync") &&
        !(place.parent?.type === "CallExpression" && place.key === "callee")
      ) {
        uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
        uses.push({ at: node.start, entry: COMPUTED, key: "env" });
      } else if (
        (property === "file" || property === "write") &&
        !(place.parent?.type === "CallExpression" && place.key === "callee")
      ) {
        // Handed on, it may reach S3: see `isLocalFile`.
        uses.push({ at: node.start, key: "network" });
      } else if (property !== undefined && !isReadBunMember(property)) {
        // `Bun.FFI`, `Bun.fetch`, `Bun.WebView`, `Bun.cron`: what no rule here
        // reads.
        uses.push({
          at: node.start,
          entry: listedAs(node, place),
          key: bunMemberCodeList(property),
        });
      }
    } else if (
      (EVALUATORS.has(property ?? "") || property === "importScripts") &&
      GLOBAL_OBJECTS.has(root) &&
      global(root) &&
      !(place.parent?.type === "CallExpression" && place.key === "callee")
    ) {
      uses.push({
        at: node.start,
        entry: source(node),
        key: property === "importScripts" ? "loadsCode" : "eval",
      });
    }
  };

  /**
   * The worker `callee` makes, if it makes one: the global `Worker` or
   * `SharedWorker` (`"web"`), or `worker_threads`' `Worker` (`"thread"`), by
   * name or through its namespace.
   */
  const workerOf = (callee: Node | undefined): "thread" | "web" | undefined => {
    const path = pathOf(callee) ?? [];
    const [root = ""] = path;
    const named =
      GLOBAL_OBJECTS.has(root) && global(root) ? path.slice(1) : path;
    const from = importOf(callee) ?? importOf(child(callee, "object"));
    if (from !== undefined) {
      return WORKER_THREADS.has(from.source) &&
        (from.name === "Worker" ||
          ((from.name === "*" || from.name === "default") &&
            path.at(-1) === "Worker"))
        ? "thread"
        : undefined;
    }
    const [name = ""] = named;
    return named.length === 1 &&
      WORKERS.has(name) &&
      (path[0] !== name || !isLocal(rootOf(callee)))
      ? "web"
      : undefined;
  };

  /**
   * Whether `node` names a worker's script as a file of the package: a
   * pinned relative path, or `import.meta.resolve("./w.js")` of a literal
   * one. A string, so no prototype is read on the way, unlike a `URL` object
   * whose `toString` any file can replace. Code in a `data:` or `blob:`
   * address, one from another host, or one built at run time is code the
   * reader can't see.
   */
  const isFileScript = (
    node: Node | undefined,
    alsoRooted?: RegExp,
  ): boolean => {
    const bare = unwrap(node);
    const resolved =
      bare?.type === "CallExpression" &&
      pathOf(child(bare, "callee"))?.join(".") === "import.meta.resolve";
    const [path, ...rest] = children(bare, "arguments");
    // Only a literal, with no base: nothing else to change where it points.
    const literal =
      rest.length === 0 && path?.type === "Literal"
        ? stringField(path, "value")
        : undefined;
    const address = resolved ? literal : stringOf(bare);
    return (
      address !== undefined &&
      (RELATIVE_SCRIPT.test(address) || alsoRooted?.test(address) === true) &&
      // One named like Rust, C++ or GN runs, but the gate reads it as that.
      !readAsOtherCode(own, address.startsWith(".") ? address : `./${address}`)
    );
  };

  /**
   * Whether `node`, a worker's options, is absent or an object of only
   * `WORKER_OPTIONS`, each by a fixed key.
   */
  const onlyFileOptions = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    return (
      bare === undefined ||
      (bare.type === "ObjectExpression" &&
        children(bare, "properties").every(
          (property) =>
            property?.type === "Property" &&
            property.computed !== true &&
            WORKER_OPTIONS.has(
              stringField(child(property, "key"), "name") ??
                stringOf(child(property, "key")) ??
                "",
            ),
        ))
    );
  };

  /** Uses a `Bun.$` or imported `$` template makes. */
  const tagged = (node: Node, place: Place) => {
    const tag = unwrap(child(node, "tag"));
    const path = pathOf(tag) ?? [];
    const from = importOf(tag);
    const whole = importOf(child(tag, "object"));
    if (
      (globalNamed(path) === "Bun.$" && isGlobal(tag, path, "Bun")) ||
      (from?.source === "bun" && from.name === "$") ||
      // `import * as bun from "bun"`, then `bun.$`.
      (tag?.type === "MemberExpression" &&
        memberName(tag) === "$" &&
        whole?.source === "bun" &&
        (whole.name === "*" || whole.name === "default"))
    ) {
      uses.push({
        at: node.start,
        entry: shellProgram(child(node, "quasi"), place) ?? COMPUTED,
        key: "programs",
      });
      // Bun's shell hands every command the process's environment.
      uses.push({ at: node.start, entry: COMPUTED, key: "env" });
      file.counted.add(tag);
    }
  };

  /**
   * The program a `Bun.$` command runs, if the reader can pin it. Bun's
   * shell runs the whole text, so it must be inert words (`inertCommand`),
   * and anything interpolated a string or number literal, which it escapes
   * (`{ raw: "; sh" }` it doesn't) but pastes into the word around it
   * (`git${"-x"}` runs `git-x`): so each stands apart, between spaces, after
   * the program. A setting on the command, `.env({ PATH })` or `.cwd(d)`,
   * can pick the file a bare name runs, so the command may only be awaited,
   * stand alone, or be read (`.text()`) where it is written.
   */
  const shellProgram = (quasi: Node | undefined, place: Place) => {
    // Bun's shell reads the raw text, where `\t` is a `t`: a part with an
    // escape reads apart from its cooked text, so isn't pinned.
    const parts = children(quasi, "quasis").map((part) =>
      unescaped(part) ? cooked(part) : undefined,
    );
    const expressions = children(quasi, "expressions");
    const apart = expressions.every((part, i) => {
      const bare = unwrap(part);
      const after = parts[i + 1];
      return (
        bare?.type === "Literal" &&
        (typeof bare.value === "string" || typeof bare.value === "number") &&
        /\S $/u.test(parts[i] ?? "") &&
        after !== undefined &&
        (after.startsWith(" ") ||
          (after === "" && i === expressions.length - 1))
      );
    });
    const read =
      place.parent?.type === "AwaitExpression" ||
      place.parent?.type === "ExpressionStatement" ||
      (place.parent?.type === "MemberExpression" &&
        place.key === "object" &&
        SHELL_OUTPUTS.has(memberName(place.parent) ?? ""));
    return apart && read && parts.every((part) => part !== undefined)
      ? inertCommand(parts.join(" x "))
      : undefined;
  };

  /**
   * Whether `node`, something written to, is reached from `import.meta`:
   * `import.meta.resolve = …` would name a worker's script by anything.
   */
  const isMetaWrite = (node: Node | undefined): boolean =>
    rootOf(node)?.type === "MetaProperty";

  /** Reads an assignment or loop that writes to `import.meta` as code. */
  const metaWrite = (node: Node) => {
    if (targetsOf(child(node, "left")).some(isMetaWrite)) {
      uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
    }
  };

  /**
   * A string's text as built from parts: a template's or a `+` chain's, each
   * part read at run time standing for one path segment.
   */
  const builtText = (node: Node | undefined): string | undefined => {
    const bare = unwrap(node);
    if (bare?.type === "TemplateLiteral") {
      const parts = children(bare, "expressions");
      return children(bare, "quasis")
        .map(
          (quasi, i) =>
            `${cooked(quasi) ?? ""}${i < parts.length ? (builtText(parts[i]) ?? "x") : ""}`,
        )
        .join("");
    } else if (bare?.type === "BinaryExpression" && bare.operator === "+") {
      return `${builtText(child(bare, "left")) ?? "x"}${builtText(child(bare, "right")) ?? "x"}`;
    }
    return stringOf(bare);
  };

  /**
   * A path to `/proc/…/environ` or `/proc/…/mem` built from parts: a
   * template's or a `+` chain's text, each part read at run time standing
   * for one path segment, as in `` `/proc/${pid}/mem` ``.
   */
  const procFile = (node: Node) => {
    const text = builtText(node);
    if (text === undefined) {
      return;
    }
    if (namesEnviron(text)) {
      uses.push({ at: node.start, entry: COMPUTED, key: "env" });
    }
    if (namesMemory(text)) {
      uses.push({ at: node.start, entry: source(node), key: "native" });
    }
    services(node, text);
  };

  /** The name of the member assignment `node` sets, if it sets one. */
  const setsMember = (node: Node): string | undefined => {
    const left = unwrap(child(node, "left"));
    return left?.type === "MemberExpression" ? memberName(left) : undefined;
  };

  /** Counts each D-Bus service `text`, at `node`, names that starts programs or reaches the network. */
  const services = (node: Node, text: string) => {
    for (const name of servicesIn(text)) {
      uses.push(
        serviceKey(name) === "network"
          ? { at: node.start, key: "network" }
          : { at: node.start, entry: name, key: "programs" },
      );
    }
  };

  /**
   * Counts a D-Bus call to a service the file doesn't pin: `destination` set
   * to anything but a string it can read.
   */
  const anyService = (node: Node) => {
    uses.push({ at: node.start, entry: ANY_SERVICE, key: "programs" });
  };
  /**
   * A bundler plugin's `setup`: what it does with `build` runs as the
   * bundle's code (`build.module`, `build.config.footer`), so the whole
   * function is the entry. `build` may only call its own methods there, each
   * with its callback written out; anything else hands it on.
   */
  const setup = (node: Node, value: Node | undefined) => {
    uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
    const fn = unwrap(value);
    if (
      fn?.type !== "ArrowFunctionExpression" &&
      fn?.type !== "FunctionExpression"
    ) {
      return;
    }
    const [param] = children(fn, "params");
    if (param !== undefined && param.type !== "Identifier") {
      uses.push({ at: param.start, entry: source(param), key: "loadsCode" });
    }
    const name = param?.type === "Identifier" ? nameOf(param) : undefined;
    const plain = fn.type === "FunctionExpression";
    outsideNames(node, fn);
    const look = (inner: Node, at: Place) => {
      if (
        inner.type === "Identifier" &&
        (nameOf(inner) === name || (plain && nameOf(inner) === "arguments")) &&
        !(at.parent?.type === "MemberExpression" && at.key === "property") &&
        !(at.parent?.type === "Property" && at.key === "key")
      ) {
        handsOnBuild(inner, at);
      }
      walkChildren(inner, at, look);
    };
    const body = child(fn, "body");
    if (body !== undefined) {
      look(body, { key: "body", parent: fn });
    }
  };

  /** Every name the file binds anywhere, in any scope. */
  const bound = new Set<string>();
  const collectBound = (node: Node, place: Place) => {
    for (const name of bindingsOf(node)) {
      bound.add(name);
    }
    walkChildren(node, place, collectBound);
  };
  collectBound(program, { key: "", parent: undefined });

  /**
   * Whether `node` is, or is a member of, something every file shares: a
   * global nothing in the file binds (`JSON`, `RegExp`, `globalThis`, `Bun`,
   * `process`), or a built-in module, imported, `require`d or `import()`ed.
   * A write to it changes what other files' code calls.
   */
  const isBuiltIn = (
    node: Node | undefined,
    following: ReadonlySet<string> = new Set(),
  ): boolean => {
    let base = unwrap(node);
    let under: string | undefined;
    while (base?.type === "MemberExpression") {
      under = memberName(base);
      base = unwrap(child(base, "object"));
    }
    if (isGlobalObject(base)) {
      // `globalThis.JSON.parse`: the shared global under its own name.
      return SHARED.has(under ?? "");
    }
    if (base?.type === "AwaitExpression") {
      base = unwrap(child(base, "argument"));
    }
    if (base?.type === "Identifier") {
      const name = nameOf(base);
      const from = file.imports.get(name);
      if (from !== undefined) {
        return isBuiltinModule(from.source);
      } else if (!isLocal(base)) {
        return SHARED.has(name);
      }
      // A name the file bound to a built-in or one of its members, in any
      // scope (`const c = fs.constants`, `const { constants } = fs`): what
      // every file shares, by a name of the file's own.
      return (
        !following.has(name) &&
        following.size < 8 &&
        file
          .sourcesOf(name)
          .some((value) => isBuiltIn(value, new Set([...following, name])))
      );
    } else if (base?.type === "ImportExpression") {
      return isBuiltinModule(stringOf(child(base, "source")) ?? "");
    } else if (base?.type === "CallExpression") {
      return loadsBuiltIn(base);
    }
    return false;
  };

  /**
   * Whether a call loads a built-in module by name: `require("node:fs")`,
   * `process.getBuiltinModule(…)`, `import.meta.require(…)`,
   * `module.require(…)`.
   */
  const loadsBuiltIn = (node: Node): boolean => {
    const callee = unwrap(child(node, "callee"));
    const [first] = children(node, "arguments");
    const named = (pathOf(callee) ?? []).join(".");
    return (
      ((named === "require" && !bound.has("require")) ||
        // `getBuiltinModule` off any object: `globalThis.process`, an import
        // of `node:process`.
        memberName(callee ?? node) === "getBuiltinModule" ||
        named === "import.meta.require" ||
        (named === "module.require" && !bound.has("module"))) &&
      isBuiltinModule(stringOf(first) ?? "")
    );
  };

  /**
   * Whether `node` is a built-in module, or a member of one: an import of it
   * (`import fs from "node:fs"`, `import { promises }`), a call that loads
   * it, an awaited `import()` of it, or any member of those (`fs.promises`).
   */
  const isModuleObject = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    switch (bare?.type) {
      case "Identifier": {
        // The module itself, or one of its own objects by name.
        const from = file.imports.get(nameOf(bare));
        return (
          from !== undefined &&
          isBuiltinModule(from.source) &&
          (from.name === "*" ||
            from.name === "default" ||
            MODULE_OBJECTS.has(from.name))
        );
      }
      case "CallExpression":
        return loadsBuiltIn(bare);
      case "AwaitExpression":
        // `await import("node:fs")`, and `await fs`, which is `fs` itself.
        return isModuleObject(child(bare, "argument"));
      case "ImportExpression":
        return isBuiltinModule(stringOf(child(bare, "source")) ?? "");
      case "MemberExpression":
        // One of its objects by name, or any member by a key the reader
        // can't pin (`fs[k]`), which may be one.
        return (
          (MODULE_OBJECTS.has(memberName(bare) ?? "") ||
            (bare.computed === true && memberName(bare) === undefined)) &&
          isModuleObject(child(bare, "object"))
        );
      default:
        return false;
    }
  };

  /**
   * Whether `node` is one of the runtime's shared globals by its own name, as
   * nothing in the file binds it (`Array`, `globalThis.JSON`). Handed on, it
   * can be written by a name no rule reads (`const A = Array; A.from = f`).
   * `Bun` and `process` have rules of their own.
   */
  const isSharedGlobal = (node: Node): boolean => {
    const bare = unwrap(node);
    let name: string | undefined;
    if (bare?.type === "AwaitExpression") {
      // `await Array` is `Array`.
      const awaited = child(bare, "argument");
      return awaited !== undefined && isSharedGlobal(awaited);
    } else if (bare?.type === "Identifier") {
      name = nameOf(bare);
    } else if (bare?.type === "MemberExpression") {
      const object = unwrap(child(bare, "object"));
      if (isGlobalObject(object)) {
        name = memberName(bare);
      } else if (
        object !== undefined &&
        NAMESPACES.has(
          stringField(object, "name") ?? memberName(object) ?? "",
        ) &&
        isSharedGlobal(object)
      ) {
        // `Intl.Collator`, `WebAssembly.Module`: shared like their parent.
        return true;
      }
    }
    return (
      name !== undefined &&
      name !== "Bun" &&
      name !== "process" &&
      SHARED.has(name) &&
      !PLAIN_FUNCTIONS.has(name) &&
      (bare?.type === "MemberExpression" ||
        (bare !== undefined && global(name) && !file.locals.has(bare)))
    );
  };

  /**
   * A built-in module, or a member of one, handed on: bound to a name,
   * destructured, passed, returned or awaited into a binding. Its writer
   * then reaches it by a name no rule reads (`const p = fs.promises;
   * p.readFile = f`), so the hand-off is `eval`, as `process` handed on is.
   * Reading a member of it or calling it is not a hand-off.
   */
  /** A shared global's own name: `Symbol` for `Symbol` or `globalThis.Symbol`. */
  const sharedName = (node: Node): string => {
    const bare = unwrap(node);
    return bare?.type === "MemberExpression"
      ? (memberName(bare) ?? "")
      : (stringField(bare, "name") ?? "");
  };

  /**
   * Whether `node` is one of Bun's harmless members that is an object or
   * function every file shares (`Bun.JSONC`, `globalThis.Bun.hash`, an
   * imported `JSONC`), or an `await` of one, which is the same object.
   */
  const isBunShared = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    if (bare?.type === "AwaitExpression") {
      return isBunShared(child(bare, "argument"));
    } else if (bare?.type === "MemberExpression") {
      const object = child(bare, "object");
      const path = pathOf(object) ?? [];
      return (
        BUN_HARMLESS.has(memberName(bare) ?? "") &&
        globalNamed(path) === "Bun" &&
        isGlobal(object, path, "Bun")
      );
    } else if (bare?.type === "Identifier") {
      const from = file.imports.get(nameOf(bare));
      return from?.source === "bun" && BUN_HARMLESS.has(from.name);
    }
    return false;
  };

  const builtInHandedOn = (node: Node, place: Place) => {
    const shared = isSharedGlobal(node);
    if (isBunShared(node) && handsOn(node, place, false)) {
      // Every file shares it, as it shares `JSON`: handed on, it can be
      // written by a name no rule reads (`const J = Bun.JSONC; J.parse = f`).
      uses.push({
        at: node.start,
        entry: source(place.parent ?? node),
        key: "exposesHost",
      });
    } else if (
      (shared || isModuleObject(node)) &&
      handsOn(node, place, shared)
    ) {
      uses.push({
        at: node.start,
        entry: source(place.parent ?? node),
        key: "exposesHost",
      });
    }
  };

  /**
   * Whether `node`, a shared object, is handed on at `place`: bound to a
   * name, destructured into objects, passed, returned or awaited into a
   * binding, rather than read, called or written where it is.
   */
  const handsOn = (node: Node, place: Place, shared: boolean): boolean => {
    const { key, parent } = place;
    if (
      (shared &&
        ((CONVERTERS.has(stringField(unwrap(node), "name") ?? "") &&
          parent?.type === "CallExpression" &&
          key === "arguments") ||
          (parent?.type === "BinaryExpression" &&
            stringField(parent, "operator") === "instanceof" &&
            key === "right") ||
          // `class E extends Error`: the class's own members are its own.
          (parent?.type?.startsWith("Class") === true &&
            key === "superClass") ||
          ((parent?.type === "TSEnumMember" ||
            parent?.type === "TSModuleDeclaration") &&
            key === "id"))) ||
      // A member of the module, read; but `import(…).then(f)` hands it to `f`.
      (parent?.type === "MemberExpression" &&
        key === "object" &&
        node.type !== "ImportExpression") ||
      (parent?.type === "CallExpression" && key === "callee") ||
      (parent?.type === "NewExpression" && key === "callee") ||
      (parent?.type === "SpreadElement" &&
        (place.grand?.type === "ObjectExpression" ||
          place.grand?.type === "ArrayExpression")) ||
      // `for (const name of builtinModules)`: its items, not it.
      (parent?.type === "ForOfStatement" && key === "right") ||
      (parent?.type === "VariableDeclarator" &&
        key === "init" &&
        readsOnlyFunctions(child(parent, "id")) &&
        !(shared && takesObjects(sharedName(node), child(parent, "id")))) ||
      (parent?.type === "AwaitExpression" && key === "argument") ||
      (parent?.type === "TaggedTemplateExpression" && key === "tag") ||
      parent?.type === "ExpressionStatement" ||
      onlyTypeOf(place) ||
      onlyCompared(place) ||
      isChanged(place)
    ) {
      return false;
    }
    if (node.type === "Identifier" && !isReference(place)) {
      return false;
    }
    const writer = (pathOf(unwrap(child(parent, "callee"))) ?? []).join(".");
    // `Object.assign(require("node:fs"), …)`: read as the write it is.
    return !(
      parent?.type === "CallExpression" &&
      children(parent, "arguments")[0] === node &&
      WRITERS.has(writer)
    );
  };

  /**
   * The names a plugin's `setup` reads from outside its own text, each

  /**
   * The names a plugin's `setup` reads from outside its own text, each
   * pinned by its declarations and every write to it (`readFile` swapped for
   * one that adds code to what `onLoad` answers). Globals, imports of
   * built-in modules and `const`s bound to a string need none.
   */
  const outsideNames = (node: Node, fn: Node) => {
    const own = new Set<string>();
    const read = new Map<string, Node>();
    const look = (inner: Node, at: Place) => {
      if (inner.type === "MetaProperty") {
        return;
      }
      for (const binding of bindingsOf(inner)) {
        own.add(binding);
      }
      if (
        inner.type === "Identifier" &&
        !(
          at.parent?.type === "MemberExpression" &&
          at.key === "property" &&
          at.parent.computed !== true
        ) &&
        !(
          at.parent?.type === "Property" &&
          at.key === "key" &&
          at.parent.computed !== true
        ) &&
        !(at.parent?.type === "LabeledStatement" && at.key === "label") &&
        !read.has(nameOf(inner))
      ) {
        read.set(nameOf(inner), inner);
      }
      walkChildren(inner, at, look);
    };
    look(fn, { key: "value", parent: node });
    for (const [outside, at] of read) {
      if (own.has(outside)) {
        continue;
      }
      const from = file.imports.get(outside);
      const declared = declarationsOf(outside);
      if (
        from !== undefined &&
        isBuiltinModule(from.source) &&
        declared.length === 1
      ) {
        // The import is the name's only binding in the file, so it is the
        // one `setup` sees; a write to the module's members is `eval` on
        // its own (see `isBuiltIn`).
        continue;
      }
      if (from === undefined && declared.length === 0) {
        // A global: nothing in the file binds it.
        continue;
      }
      uses.push({
        at: at.start,
        entry: `${outside}: ${declared.join("; ")}`,
        key: "loadsCode",
      });
    }
  };

  /** The text of each declaration of, and each write to, `name` in the file. */
  const declarationsOf = (name: string): string[] => {
    const found: string[] = [];
    const find = (inner: Node, at: Place) => {
      if (
        (inner.type === "ImportDeclaration" &&
          bindingsOf(inner).includes(name)) ||
        ((inner.type === "VariableDeclarator" ||
          inner.type === "FunctionDeclaration" ||
          inner.type === "ClassDeclaration" ||
          inner.type === "CatchClause") &&
          bindingsOf(inner).includes(name)) ||
        ((inner.type === "AssignmentExpression" ||
          inner.type === "UpdateExpression") &&
          patternNames(
            child(
              inner,
              inner.type === "UpdateExpression" ? "argument" : "left",
            ),
          ).includes(name))
      ) {
        found.push(source(inner).replace(/;$/u, ""));
      }
      if (
        inner.type === "FunctionDeclaration" ||
        inner.type === "FunctionExpression" ||
        inner.type === "ArrowFunctionExpression"
      ) {
        for (const param of children(inner, "params")) {
          if (param !== undefined && patternNames(param).includes(name)) {
            found.push(source(param));
          }
        }
      }
      walkChildren(inner, at, find);
    };
    find(program, { key: "", parent: undefined });
    return found;
  };

  /**
   * Refuses a plugin `Bun.plugin` or `Bun.build` gets other than written out
   * in the call: the call is the entry, so a plugin defined elsewhere (a
   * name, a call, a `setup` added later or under a built key) could change
   * with the entry still matching. So could the function itself, handed on.
   */
  const writtenOut = (name: string, node: Node, place: Place) => {
    const call = place.parent;
    const refuse = (why: string) => {
      throw new Error(
        `${path}: ${source(call ?? node)}: ${why}, so the gate's entry for the call wouldn't pin what it runs`,
      );
    };
    if (!(call?.type === "CallExpression" && place.key === "callee")) {
      refuse(`Bun's ${name} is used other than by calling it`);
      return;
    }
    const [first] = children(call, "arguments");
    if (name === "plugin") {
      if (!isWrittenPlugin(first)) {
        refuse("its plugin isn't an object written out with a setup function");
      }
      return;
    }
    if (first === undefined) {
      return;
    }
    if (!isPlainObject(first)) {
      refuse("its options aren't an object written out");
    }
    const plugins = children(first, "properties").find(
      (property) => keyName(property) === "plugins",
    );
    if (plugins === undefined) {
      return;
    }
    const list = unwrap(child(plugins, "value"));
    if (
      list?.type !== "ArrayExpression" ||
      !children(list, "elements").every(isWrittenPlugin)
    ) {
      refuse("its plugins aren't objects written out with a setup function");
    }
  };

  /** A use of `build` in a plugin's `setup`, unless it calls its method. */
  const handsOnBuild = (node: Node, { grand, key, parent }: Place) => {
    const called =
      parent?.type === "MemberExpression" &&
      key === "object" &&
      grand?.type === "CallExpression" &&
      unwrap(child(grand, "callee")) === parent;
    const callback = called ? children(grand, "arguments").at(-1) : undefined;
    const written =
      callback?.type === "ArrowFunctionExpression" ||
      callback?.type === "FunctionExpression";
    if (!called) {
      uses.push({
        at: node.start,
        entry: source(parent ?? node),
        key: "loadsCode",
      });
    } else if (callback !== undefined && !written) {
      // `build.onLoad(filter, load)`: `load` is defined elsewhere.
      uses.push({ at: node.start, entry: source(callback), key: "loadsCode" });
    }
  };

  /**
   * Uses a call that returns a window makes: `open(…)` and
   * `documentPictureInPicture.requestWindow()` handed on, as `f(window)`, and
   * a listener's `event.composedPath()`, whose last element is the window,
   * kept at all.
   */
  const windowMade = (node: Node, place: Place) => {
    const callee = unwrap(child(node, "callee"));
    const object = unwrap(child(callee, "object"));
    const named = globalNamed(pathOf(callee) ?? []);
    if (
      (memberName(callee ?? node) === "composedPath" &&
        isEvent(object, "any") &&
        pathsRead().kept.has(node)) ||
      // `UIEvent.prototype.__lookupGetter__("view")`: the same getter.
      (memberName(callee ?? node) === "__lookupGetter__" &&
        (isWindowKey(children(node, "arguments")[0]) ||
          isEventWindowKey(stringOf(children(node, "arguments")[0]) ?? "", {
            current: true,
            target: true,
          }))) ||
      // `Object.getOwnPropertyDescriptors(UIEvent.prototype)`: all of them.
      (named === "Object.getOwnPropertyDescriptors" &&
        global("Object") &&
        describesWindow(children(node, "arguments")[0])) ||
      // `Object.getOwnPropertyDescriptor(Document.prototype, "defaultView")`,
      // `(UIEvent.prototype, "view")`: its `get` reads the window off any
      // document or event.
      ((named === "Object.getOwnPropertyDescriptor" ||
        named === "Reflect.getOwnPropertyDescriptor") &&
        global(named.split(".")[0] ?? "") &&
        (isWindowKey(children(node, "arguments")[1]) ||
          isEventWindowKey(stringOf(children(node, "arguments")[1]) ?? "", {
            current: true,
            target: true,
          })))
    ) {
      uses.push({ at: node.start, entry: source(node), key: "globals" });
      uses.push({ at: node.start, entry: source(node), key: "exposesHost" });
    } else if (isWindowRoot(node)) {
      // `Reflect.get(document, "defaultView")`: as `document.defaultView`.
      windowRoot(node, place, named === "Reflect.get");
    }
  };

  /**
   * Whether a destructured `property`, of a pattern that sits in `holder`,
   * takes a window: `{ defaultView }`, or one by a computed key that spells
   * one, or that the reader can't pin off a document or a frame (an
   * event's are read in `eventBound`).
   */
  const destructuresWindow = (
    property: Node,
    holder: Node | undefined,
  ): boolean => {
    const key =
      property.computed === true
        ? pinnedText(child(property, "key"))
        : keyName(property);
    const value =
      holder?.type === "VariableDeclarator"
        ? child(holder, "init")
        : child(holder, "right");
    const last = pathOf(value)?.at(-1) ?? "";
    return (
      (property.computed === true &&
        key === undefined &&
        (DOCUMENTS.has(last) ||
          /frame/iu.test(last) ||
          isGlobalObject(unwrap(value)))) ||
      WINDOW_MEMBERS.includes(key ?? "")
    );
  };

  /**
   * Uses binding a listener's event to a pattern makes: each key that takes
   * a window from it (`({ source }) => …`, `const { source } = e`), and any
   * part the reader can't read by its key (`{ ...rest }`, `[e]`, `...a`,
   * `{ [k]: v }`).
   */
  const eventBound = (pattern: Node, hearing: Hearing) => {
    const parts =
      pattern.type === "ObjectPattern"
        ? children(pattern, "properties").filter(
            (property) =>
              property !== undefined &&
              (property.type !== "Property" ||
                eventKeyWindow(
                  property.computed === true
                    ? pinnedText(child(property, "key"))
                    : keyName(property),
                  hearing,
                )),
          )
        : [pattern];
    for (const part of parts) {
      if (part !== undefined) {
        uses.push(
          { at: part.start, entry: source(part), key: "globals" },
          { at: part.start, entry: source(part), key: "exposesHost" },
        );
      }
    }
  };

  const visit = (node: Node, place: Place): void => {
    if (
      node.type === "Identifier" ||
      node.type === "CallExpression" ||
      node.type === "AwaitExpression" ||
      node.type === "ImportExpression" ||
      node.type === "MemberExpression"
    ) {
      builtInHandedOn(node, place);
    }
    if (
      node.type === "Identifier" ||
      node.type === "CallExpression" ||
      node.type === "NewExpression" ||
      node.type === "AwaitExpression" ||
      node.type === "MemberExpression"
    ) {
      loaderValueHandedOn(node, place);
    }
    if (node.type === "CallExpression") {
      windowMade(node, place);
    }
    const bare = unwrap(node);
    if (
      (WRAPPERS.has(node.type) || node.type === "MemberExpression") &&
      bare !== undefined &&
      isEvent(bare, "current") &&
      eventHandedOn(bare, place)
    ) {
      // `f(e as MessageEvent)`, `f(window.event)`: as `f(e)`.
      uses.push(
        { at: node.start, entry: source(place.parent ?? node), key: "globals" },
        {
          at: node.start,
          entry: source(place.parent ?? node),
          key: "exposesHost",
        },
      );
    }
    if (
      node.type === "VariableDeclarator" ||
      node.type === "AssignmentExpression"
    ) {
      const pattern = unwrap(
        child(node, node.type === "VariableDeclarator" ? "id" : "left"),
      );
      const value = child(
        node,
        node.type === "VariableDeclarator" ? "init" : "right",
      );
      if (pattern?.type === "ObjectPattern" && isEvent(value, "any")) {
        eventBound(pattern, {
          current: isEvent(value, "current"),
          target: isEvent(value, "target"),
        });
      }
    }
    switch (node.type) {
      case "ImportDeclaration":
      case "ExportAllDeclaration":
      case "ExportNamedDeclaration": {
        const module = stringField(child(node, "source"), "value");
        if (
          module !== undefined &&
          node.importKind !== "type" &&
          node.exportKind !== "type"
        ) {
          imported(node, module, node.type === "ImportDeclaration");
          if (
            node.type !== "ImportDeclaration" &&
            isBuiltinModule(module) &&
            // Counted already: `bun` handed on whole.
            !uses.some(
              (use) => use.at === node.start && use.key === "exposesHost",
            ) &&
            (node.type === "ExportAllDeclaration" ||
              // Any of `node:module`'s, each a loader or the loader's state.
              module.replace(/^node:/u, "") === "module" ||
              children(node, "specifiers").some((specifier) =>
                MODULE_HANDLES.has(
                  stringField(child(specifier, "local"), "name") ??
                    stringField(child(specifier, "local"), "value") ??
                    "",
                ),
              ))
          ) {
            // `export { promises } from "node:fs"`, `export * from …`: the
            // module handed on to whichever file imports this one.
            uses.push({
              at: node.start,
              entry: source(node),
              key: "exposesHost",
            });
          }
        }
        if (
          module !== undefined &&
          node.type === "ExportNamedDeclaration" &&
          node.exportKind !== "type" &&
          children(node, "specifiers").some((specifier) => {
            const nameAt = (key: string) =>
              stringField(child(specifier, key), "name") ??
              stringField(child(specifier, key), "value");
            return (
              specifier?.exportKind !== "type" &&
              nameAt("local") === "browser" &&
              nameAt("exported") !== "browser"
            );
          })
        ) {
          // `export { browser as b } from "…"`: the SDK's browser handed on
          // under a name its importers' reader won't know.
          uses.push({ at: node.start, key: "network" });
        }
        if (!attributesReadData(children(node, "attributes"))) {
          uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
        }
        break;
      }
      case "TSImportEqualsDeclaration": {
        // `import cp = require("child_process")`, which hands the module on.
        const reference = child(node, "moduleReference");
        const module = stringField(child(reference, "expression"), "value");
        if (node.importKind === "type") {
          break;
        } else if (
          reference?.type !== "TSExternalModuleReference" ||
          module === undefined
        ) {
          // `import p = fs.promises`: an alias by a name no rule follows.
          uses.push({
            at: node.start,
            entry: source(node),
            key: "exposesHost",
          });
        } else {
          imported(node, module, false);
          if (
            place.parent?.type === "ExportNamedDeclaration" &&
            isBuiltinModule(module)
          ) {
            // `export import fsp = require("node:fs/promises")`: the module
            // handed on to whichever file imports this one.
            uses.push({
              at: node.start,
              entry: source(node),
              key: "exposesHost",
            });
          }
        }
        break;
      }
      case "ImportExpression": {
        const module = stringOf(child(node, "source"));
        if (module === undefined || !optionsReadData(child(node, "options"))) {
          uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
        }
        if (module !== undefined) {
          imported(node, module, false);
        }
        break;
      }
      case "CallExpression":
        call(node);
        loaded(node);
        invoked(node);
        if (navigatorByKey(node)) {
          // `Reflect.get(self, "navigator")`: a navigator handed on.
          uses.push({ at: node.start, key: "network" });
        }
        if (
          unwrap(child(node, "callee"))?.type === "MemberExpression" &&
          !partOfBuilt(place)
        ) {
          // `"__pro".concat("to__")`, `["__pro", "to__"].join("")`,
          // `"xconstructor".slice(1)`: a string method on pinned text.
          builtTrap(node, place);
        }
        if (
          memberName(unwrap(child(node, "callee")) ?? node) === "getPrototypeOf"
        ) {
          prototypeValue(node, place);
        }
        break;
      case "NewExpression":
        call(node);
        if (
          globalNamed(pathOf(child(node, "callee")) ?? []) === "Audio" &&
          isGlobal(
            child(node, "callee"),
            pathOf(child(node, "callee")) ?? [],
            "Audio",
          ) &&
          children(node, "arguments").length > 0 &&
          !stays(children(node, "arguments")[0])
        ) {
          // `new Audio(u)` is `audio.src = u`.
          uses.push({ at: node.start, key: "network" });
        }
        if (
          memberName(unwrap(child(node, "callee")) ?? node) === "getPrototypeOf"
        ) {
          prototypeValue(node, place);
        }
        break;
      case "Literal":
      case "TemplateLiteral": {
        // `"constructor"` or `"caller"` anywhere it can become a key:
        // `Reflect.get(fn, "constructor")`, `[fn, "constructor"]`,
        // `{ k: "constructor" }`. Only a key written out, or a comparison,
        // is passed.
        const written = plainText(node);
        if (written === undefined && !partOfBuilt(place)) {
          // `__pro${"to__"}`.
          builtTrap(node, place);
        }
        // A JSX attribute's string is HTML: `k="&#99;onstructor"`.
        if (
          node.type === "Literal" &&
          typeof node.value === "string" &&
          namesEnviron(node.value)
        ) {
          // `readFile("/proc/self/environ")`: every variable, read as a file.
          uses.push({ at: node.start, entry: COMPUTED, key: "env" });
        }
        if (node.type === "Literal") {
          // A template's, and a chain's, are read by `procFile`.
          services(node, written ?? "");
        }
        if (
          (NETWORK_MEMBERS.has(written ?? "") ||
            written === "showNotification" ||
            (written === "credentials" && keyOfNavigator(place))) &&
          !(
            place.parent?.type === "MemberExpression" &&
            place.key === "property"
          ) &&
          !onlyCompared(place)
        ) {
          // `Reflect.get(navigator, "storageBuckets")`, a descriptor of it:
          // the name anywhere it can become a key.
          uses.push({ at: node.start, key: "network" });
        }
        if (
          !(
            place.parent?.type === "BinaryExpression" &&
            place.parent.operator === "+"
          ) &&
          (node.type !== "Literal" || typeof node.value === "string") &&
          (place.parent?.type === "JSXAttribute" &&
          typeof node.value === "string"
            ? cssLeavesInMarkup(node.value, true)
            : cssLeaves(writtenCss(node, stringOf), true))
        ) {
          // CSS written out that loads an address off the page:
          // `{ backgroundImage: "url(//evil.com/x)" }`, `css\`…\``.
          uses.push({ at: node.start, key: "network" });
        }
        if (namesMemory(written ?? "")) {
          // `/proc/self/mem`: written, it patches the process's own code.
          uses.push({ at: node.start, entry: source(node), key: "native" });
        }
        const text =
          place.parent?.type === "JSXAttribute" && written !== undefined
            ? decodeEntities(written)
            : written;
        if (
          node.type === "TemplateLiteral" &&
          place.parent?.type !== "BinaryExpression"
        ) {
          procFile(node);
        }
        const regex = node.regex;
        const pattern =
          typeof regex === "object" &&
          regex !== null &&
          "pattern" in regex &&
          typeof regex.pattern === "string"
            ? regex.pattern
            : "";
        if (
          (spellsTrap(text ?? "") || holdsSpelling(pattern)) &&
          !isConstructorKey(place) &&
          !onlyCompared(place) &&
          !(place.parent?.type === "SwitchCase" && place.key === "test") &&
          !(
            place.parent?.type === "MemberExpression" &&
            place.key === "property"
          )
        ) {
          uses.push({
            at: node.start,
            entry: source(place.parent ?? node),
            key: spellsTrap(text ?? "")
              ? trapKey(text ?? "")
              : spellingKey(pattern),
          });
        }
        break;
      }
      case "MethodDefinition":
      case "PropertyDefinition":
        if (
          (node.computed === true
            ? stringOf(child(node, "key"))
            : stringField(child(node, "key"), "name")) === "setup"
        ) {
          // `class P { setup(build) { … } }`, handed to `Bun.plugin`.
          setup(node, child(node, "value"));
        }
        break;
      case "WithStatement":
        // `with (fn) { constructor(s) }`: names the reader can't tell from
        // globals.
        uses.push({
          at: node.start,
          entry: source(child(node, "object") ?? node),
          key: "eval",
        });
        break;
      case "UpdateExpression":
      case "UnaryExpression":
        if (
          (node.type === "UpdateExpression" ||
            stringField(node, "operator") === "delete") &&
          isMetaWrite(child(node, "argument"))
        ) {
          uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
        }
        break;
      case "TaggedTemplateExpression":
        tagged(node, place);
        break;
      case "BinaryExpression":
        if (
          !(
            place.parent?.type === "BinaryExpression" &&
            place.parent.operator === "+"
          )
        ) {
          procFile(node);
          if (node.operator === "+" && !partOfBuilt(place)) {
            builtTrap(node, place);
          }
          if (
            node.operator === "+" &&
            cssLeaves(writtenCss(node, stringOf), true)
          ) {
            // CSS joined from parts: `"url(" + "//evil.com/x)"`.
            uses.push({ at: node.start, key: "network" });
          }
        }
        break;
      case "AssignmentExpression":
        if (
          setsMember(node) === "destination" &&
          stringOf(child(node, "right")) === undefined
        ) {
          anyService(node);
        }
        metaWrite(node);
        assigned(node);
        // `f = host[k]`, then `f(u)` or `run(f)`; `img.go = img[k]`, then
        // `img.go("src", u)`; `export let f; f = img[k]`.
        if (stores(child(node, "left"))) {
          flows(node, child(node, "right"));
        }
        break;
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression":
        picks(node, place);
        break;
      case "ExportDefaultDeclaration":
        flows(node, child(node, "declaration"));
        break;
      case "ForInStatement":
      case "ForOfStatement":
        metaWrite(node);
        assigned(node);
        break;
      case "VariableDeclarator":
      case "AssignmentPattern":
        // `let f = host[k]`, `(f = host[k]) => f(u)`, `export const f = img[k]`.
        if (
          stores(
            child(node, node.type === "VariableDeclarator" ? "id" : "left"),
          )
        ) {
          flows(
            node,
            child(node, node.type === "VariableDeclarator" ? "init" : "right"),
          );
        }
        break;
      case "MemberExpression":
        objects.add(unwrap(child(node, "object")));
        member(node, place);
        if (node.computed === true && !partOfBuilt(place)) {
          // `"__proto__,a".split(",")[0]`: an element worked out to a name.
          builtTrap(node, place);
        }
        // Counted already where it's called another way.
        if (!flowed.has(node) && handsOnLoading(node, place)) {
          uses.push({ at: node.start, key: "network" });
        }
        if (
          node.computed === true &&
          memberName(node) === undefined &&
          (domPrototype(child(node, "object")) ||
            isDocument(child(node, "object"))) &&
          !onlyTypeOf(place)
        ) {
          // `Element.prototype[k].call(el, …)`, `document[k]("script")`: by
          // a key the reader can't pin, a member that sets HTML or makes a
          // script.
          uses.push({ at: node.start, entry: source(node), key: "eval" });
        }
        if (
          handsOnCode(memberName(node), child(node, "object")) &&
          !isCallee(place) &&
          !onlyTypeOf(place) &&
          !isWritten(place)
        ) {
          // `el.insertAdjacentHTML.call(el, p, h)`,
          // `Reflect.apply(Element.prototype.setAttribute, el, ["onclick", c])`:
          // what it is called with is out of view, so it can be code.
          uses.push({ at: node.start, entry: source(node), key: "eval" });
        }
        if (
          !(
            place.parent?.type === "CallExpression" && place.key === "callee"
          ) &&
          (LOADS_CODE.has(memberName(node) ?? "") ||
            (memberName(node) === "register" &&
              pathOf(child(node, "object"))?.at(-1) === "serviceWorker"))
        ) {
          // `const r = navigator.serviceWorker.register`,
          // `.register.call(sw, u)`, `document.createElement.bind(d)`: a
          // loader handed on, its script never read.
          uses.push({ at: node.start, entry: source(node), key: "eval" });
        }
        break;
      case "MetaProperty":
        // `import.meta` handed on whole, with its `require`.
        if (
          nameOf(child(node, "meta")) === "import" &&
          !(place.parent?.type === "MemberExpression" && place.key === "object")
        ) {
          uses.push({
            at: node.start,
            entry: source(place.parent ?? node),
            key: "exposesHost",
          });
        }
        break;
      case "ThisExpression":
        // A sloppy script's global object, as `this`, handed on whole.
        if (
          file.globalThis.has(node) &&
          !onlyCompared(place) &&
          !(place.parent?.type === "MemberExpression" && place.key === "object")
        ) {
          uses.push({
            at: node.start,
            entry: source(place.parent ?? node),
            key: "globals",
          });
          if (place.parent?.type !== "BinaryExpression") {
            // Strict too: `setTimeout` and a window's listeners call a
            // plain function with the window as `this` in a page.
            uses.push({
              at: node.start,
              entry: source(place.parent ?? node),
              key: "exposesHost",
            });
          }
        }
        break;
      case "JSXAttribute": {
        // `srcDoc={h}`, `dangerouslySetInnerHTML={{ __html: h }}`: HTML the
        // reader can't pin can run code; `href="javascript:…"` does.
        const named = stringField(child(node, "name"), "name")?.toLowerCase();
        const value = child(node, "value");
        const expression =
          value?.type === "JSXExpressionContainer"
            ? child(value, "expression")
            : value;
        const html =
          named === "dangerouslysetinnerhtml"
            ? htmlProperty(expression)
            : expression;
        if (
          (named === "dangerouslysetinnerhtml" || named === "srcdoc") &&
          (html === null || runsCode("html", html ?? undefined))
        ) {
          uses.push({ at: node.start, entry: source(node), key: "eval" });
        } else if (runsCode("address", expression)) {
          uses.push({ at: node.start, entry: source(node), key: "eval" });
        }
        break;
      }
      case "Identifier":
      case "JSXIdentifier":
      case "JSXText":
        if (
          node.type === "JSXText" &&
          cssLeavesInMarkup(stringField(node, "value") ?? "", true)
        ) {
          // `<style>a { background: url(//evil.com/x) }</style>`.
          uses.push({ at: node.start, key: "network" });
        }
        if (
          node.type === "JSXIdentifier" &&
          place.parent?.type === "JSXOpeningElement" &&
          (nameOf(node).toLowerCase() === "script" ||
            stringOf(file.constant(nameOf(node)))?.toLowerCase() === "script")
        ) {
          // `<script>{code}</script>`, `<script src={u} />`: React renders it,
          // and runs it.
          uses.push({ at: node.start, entry: COMPUTED, key: "eval" });
        }
        if (node.type === "Identifier" && isReference(place)) {
          reference(node, place);
          if (handsOnLoading(node, place)) {
            uses.push({ at: node.start, key: "network" });
          }
        }
        if (
          node.type === "Identifier" &&
          isChanged(place) &&
          !isLocal(node) &&
          !file.imports.has(nameOf(node)) &&
          SHARED.has(nameOf(node))
        ) {
          // `RegExp = class {}`: a global replaced, in a sloppy file.
          uses.push({
            at: node.start,
            entry: source(place.parent ?? node),
            key: "patchesShared",
          });
        }
        if (
          (node.type === "JSXText"
            ? holdsSpelling(decodeEntities(stringField(node, "value") ?? ""))
            : spellsTrap(nameOf(node))) &&
          !isConstructorKey(place) &&
          !(isLocal(node) && readsOnly(node, place)) &&
          !(
            place.parent?.type === "MemberExpression" &&
            place.key === "property" &&
            place.parent.computed !== true
          ) &&
          !(
            place.parent?.type === "Property" &&
            place.grand?.type === "ObjectPattern" &&
            place.key === "key"
          )
        ) {
          // `enum E { constructor }`, `function caller() {}` then
          // `fn[caller.name]`, `{ constructor: 0 }` then `Object.keys`, or
          // `<constructor />`: the name, as a string, wherever it's written.
          uses.push({
            at: node.start,
            entry: source(place.parent ?? node),
            key:
              node.type === "JSXText"
                ? spellingKey(decodeEntities(stringField(node, "value") ?? ""))
                : trapKey(nameOf(node)),
          });
        }
        break;
      case "Property":
        if (
          place.parent?.type === "ObjectExpression" &&
          (keyName(node) ?? stringOf(child(node, "key"))) === "destination" &&
          stringOf(child(node, "value")) === undefined
        ) {
          anyService(node);
        }
        if (place.parent?.type === "ObjectExpression") {
          // React's props however they're passed (`{...props}`,
          // `createElement(t, props)`, `cloneElement`): HTML they set.
          const key = keyName(node) ?? stringOf(child(node, "key"));
          const value = node.kind === "init" ? child(node, "value") : undefined;
          let html: Node | null | undefined;
          if (key === "dangerouslySetInnerHTML") {
            html = htmlProperty(value);
          } else if (key === "__html" || key?.toLowerCase() === "srcdoc") {
            html = value ?? null;
          }
          if (html !== undefined && (html === null || runsCode("html", html))) {
            uses.push({ at: node.start, entry: source(node), key: "eval" });
          }
        }
        if (
          place.parent?.type === "ObjectExpression" &&
          (keyName(node) ?? stringOf(child(node, "key"))) === "setup"
        ) {
          setup(node, child(node, "value"));
        }
        if (
          place.parent?.type === "ObjectPattern" &&
          START_REQUESTS.has(keyName(node) ?? "")
        ) {
          // `const { Exec } = KeyAction`.
          uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
        }
        if (
          place.parent?.type === "ObjectPattern" &&
          destructuresWindow(node, place.grand)
        ) {
          // `const { defaultView } = document`: a window, as `g = window`,
          // also by a computed key that spells one or that the reader can't
          // pin.
          uses.push(
            { at: node.start, entry: source(node), key: "globals" },
            { at: node.start, entry: source(node), key: "exposesHost" },
          );
        }
        if (
          place.parent?.type === "ObjectPattern" &&
          ((node.computed === true &&
            stringOf(child(node, "key")) === undefined &&
            domPrototype(
              place.grand?.type === "VariableDeclarator"
                ? child(place.grand, "init")
                : child(place.grand, "right"),
            )) ||
            LOADS_CODE.has(keyName(node) ?? "") ||
            handsOnCode(
              keyName(node),
              place.grand?.type === "VariableDeclarator"
                ? child(place.grand, "init")
                : child(place.grand, "right"),
            ) ||
            (keyName(node) === "register" &&
              pathOf(
                place.grand?.type === "VariableDeclarator"
                  ? child(place.grand, "init")
                  : child(place.grand, "right"),
              )?.at(-1) === "serviceWorker"))
        ) {
          // `const { register } = navigator.serviceWorker`: as handed on.
          uses.push({ at: node.start, entry: source(node), key: "eval" });
        }
        // `const { processes } = …`: the power to start programs, handed on.
        if (
          place.parent?.type === "ObjectPattern" &&
          keyName(node) === "processes"
        ) {
          uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
        } else if (
          place.parent?.type === "ObjectPattern" &&
          keyName(node) === "browser"
        ) {
          // `({ browser: b }) => b.open(u)`: the SDK's browser, by any name,
          // from a desktop that can have any name.
          uses.push({ at: node.start, key: "network" });
        } else if (
          place.parent?.type === "ObjectPattern" &&
          destructuresLoading(
            (node.computed === true
              ? stringOf(child(node, "key"))
              : keyName(node)) ?? "",
            place.grand,
          )
        ) {
          // `const { location } = window`: what loads addresses, handed on.
          uses.push({ at: node.start, key: "network" });
        } else if (
          place.parent?.type === "ObjectPattern" &&
          node.computed === true &&
          stringOf(child(node, "key")) === undefined &&
          !unread(child(node, "value")) &&
          mayName(
            child(
              place.grand,
              place.grand?.type === "AssignmentExpression" ? "right" : "init",
            ),
            child(node, "key"),
            [...loadMethods, "browser", "location", "navigation"],
          )
        ) {
          // `const { location } = window`: what loads addresses, handed on.
          uses.push({ at: node.start, key: "network" });
        } else if (
          place.parent?.type === "ObjectPattern" &&
          isPluginHook(keyName(node))
        ) {
          // `const { onLoad } = build`: a hook taken off its object, so no
          // call of it is read.
          uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
        } else if (
          place.parent?.type === "ObjectPattern" &&
          (spellsTrap(keyName(node) ?? "") ||
            (node.computed === true &&
              spellsTrap(stringOf(child(node, "key")) ?? "")))
        ) {
          // `const { constructor: F } = fn`: `Function`, which runs a string.
          // `const { prototype: p } = Object` likewise hands on a prototype.
          uses.push({
            at: node.start,
            entry: source(node),
            key: destructuredKey(
              keyName(node) ?? stringOf(child(node, "key")) ?? "",
            ),
          });
        }
        break;
      default:
        break;
    }
    walkChildren(node, place, visit);
  };

  collectExports(program, { key: "", parent: undefined });
  while (bindAll(program, { key: "", parent: undefined })) {
    // Until no new name is bound to a prototype.
  }
  visit(program, { key: "", parent: undefined });
  for (const { hearing, node } of listenerEvents().patterns) {
    eventBound(node, hearing);
  }
  for (const listener of listenerEvents().unresolved) {
    // A listener the reader can't follow, handed the event and its windows.
    uses.push(
      { at: listener.start, entry: source(listener), key: "globals" },
      { at: listener.start, entry: source(listener), key: "exposesHost" },
    );
  }
  // A hand-on two rules read (`node:module`'s default import, a built-in
  // module and a loader) is one use of host power.
  const exposed = new Set<string>();
  for (let index = uses.length - 1; index >= 0; index -= 1) {
    const use = uses[index];
    if (use?.key === "exposesHost") {
      const at = `${use.at}\0${use.entry}`;
      if (exposed.has(at)) {
        uses.splice(index, 1);
      }
      exposed.add(at);
    }
  }
  // TypeScript that is JavaScript too is read as both: a page may load it as
  // written, where it means what JavaScript says. `Object<import(u)>(0)` is
  // a type argument to TypeScript, and an import of `u` to a browser.
  const asScript = path.replace(/\.[cm]?ts(x?)$/u, ".js$1");
  if (asScript !== path && parseSync(asScript, text).errors.length === 0) {
    const read = new Set(uses.map((use) => JSON.stringify(use)));
    uses.push(
      ...scriptUses(asScript, text, { ...reading, file: own }).filter(
        (use) => !read.has(JSON.stringify(use)),
      ),
    );
  }
  return uses;
};

/** The identifier a dotted path starts at: `a` in `a.b.c`. */
const rootOf = (node: Node | undefined): Node | undefined => {
  const bare = unwrap(node);
  return bare?.type === "MemberExpression"
    ? rootOf(child(bare, "object"))
    : bare;
};

/** The text a string literal, or a template with nothing in it, holds. */
const plainText = (node: Node): string | undefined => {
  if (node.type === "Literal") {
    return stringField(node, "value");
  }
  return children(node, "expressions").length === 0
    ? cooked(children(node, "quasis")[0])
    : undefined;
};

/**
 * Whether `text` spells `Function`'s way in: a function's `constructor`, or
 * its `caller` (CommonJS's wrapper, with its `require`). Compared, so the
 * reader's own source holds no such name as data.
 */
const spellsFunction = (text: string): boolean =>
  text === "caller" || text === "constructor";

/**
 * Whether `text` names a way to a prototype, or to V8's call sites: what
 * `prototypeValue` and `member` read as a member, as a name anywhere else.
 * Compared, like `spellsFunction`.
 */
const spellsPrototype = (text: string): boolean =>
  text === "__defineGetter__" ||
  text === "__defineSetter__" ||
  text === "__lookupGetter__" ||
  text === "__lookupSetter__" ||
  text === "__proto__" ||
  text === "getFunction" ||
  text === "getPrototypeOf" ||
  text === "getThis" ||
  text === "prepareStackTrace" ||
  text === "prototype" ||
  text === "setPrototypeOf";

/** Whether a module is built into Node or Bun: `node:fs`, `fs`, `bun`. */
const isBuiltinModule = (source: string): boolean =>
  source.startsWith("node:") ||
  source === "bun" ||
  (!source.includes(":") && isBuiltin(source));

/** The calls that write members onto their first argument. */
const WRITERS = new Set([
  "Object.assign",
  "Object.defineProperties",
  "Object.defineProperty",
  "Reflect.defineProperty",
  "Reflect.set",
]);

/**
 * A built-in module's members that are objects of the module's own, whose
 * members other files call: `fs.promises`, `path.posix`, `module.default`.
 */
/**
 * Shared globals handed to a call only to convert or test values
 * (`.map(String)`, `.filter(Boolean)`): nothing reads their own members.
 */
/**
 * Shared globals that are plain functions nothing reads a member of, so one
 * handed on can't be changed for another file (`.map(encodeURIComponent)`).
 */
const PLAIN_FUNCTIONS = new Set([
  "atob",
  "btoa",
  "decodeURIComponent",
  "encodeURIComponent",
  "escape",
  "fetch",
  "isFinite",
  "isNaN",
  "parseFloat",
  "parseInt",
  "queueMicrotask",
  "structuredClone",
  "unescape",
]);
/**
 * Whether the global `name`, taken off the global object, hands on no host
 * power: not `process`, `Bun`, a loader, the global object or a window again,
 * nor a shared global another file calls (but a plain function).
 */
const isPlainGlobal = (name: string): boolean =>
  PLAIN_FUNCTIONS.has(name) ||
  !(
    ALIASED.has(name) ||
    EVALUATORS.has(name) ||
    GLOBAL_OBJECTS.has(name) ||
    WINDOW_NAMES.has(name) ||
    SHARED.has(name) ||
    name === "valueOf"
  );
/**
 * `node:module`'s exports that load nothing and change no loading: names and
 * tests of built-in modules, source maps, the compile cache, `package.json`
 * lookup and type stripping. Handed on, they are no loader.
 */
const MODULE_DATA = new Set([
  "builtinModules",
  "enableCompileCache",
  "findPackageJSON",
  "findSourceMap",
  "flushCompileCache",
  "getCompileCacheDir",
  "isBuiltin",
  "SourceMap",
  "stripTypeScriptTypes",
]);
/** `node:module`, by both its names. */
const NODE_MODULE = new Set(["module", "node:module"]);
/** The global object's members that are a window: itself or another. */
const WINDOW_NAMES = new Set([
  "content",
  "documentPictureInPicture",
  "frames",
  "opener",
  "parent",
  "top",
]);
/** Functions that list an object's own keys, none of its values. */
const NAME_LISTERS = new Set([
  "Object.getOwnPropertyNames",
  "Object.getOwnPropertySymbols",
  "Object.keys",
  "Reflect.ownKeys",
]);
/** Shared globals whose members are shared objects of their own. */
const NAMESPACES = new Set(["Intl", "WebAssembly"]);
/**
 * `process`'s `EventEmitter` methods, which return `process` itself, so a
 * name for their result is a name for `process`.
 */
const RETURNS_EMITTER = new Set(PROCESS_EMITTER_METHODS);
const PROCESS_MEMBERS = new Set(HARMLESS_PROCESS_MEMBERS);
/** Well-known symbols that hand back the object they are read off. */
const SELF_SYMBOLS = new Set(["species"]);
const CONVERTERS = new Set(["Boolean", "Number", "String"]);
/**
 * A built-in module's members that are objects rather than functions, every
 * file sharing them as it shares the module (`fs.promises`, `fs.constants`,
 * `util.types`), and `default`, the module itself. A test checks this names
 * every one Bun's built-in modules have.
 */
export const MODULE_OBJECTS = new Set([
  "METHODS",
  "STATUS_CODES",
  "asyncWrapProviders",
  "builtinModules",
  "caches",
  "codes",
  "console",
  "constants",
  "default",
  "errors",
  "extension",
  "globalAgent",
  "globalPaths",
  "interceptors",
  "performance",
  "posix",
  "promiseHooks",
  "promises",
  "resourceLimits",
  "rootCertificates",
  "scheduler",
  "settings",
  "startupSnapshot",
  "subprotocol",
  "subtle",
  "types",
  "ucs2",
  "util",
  "webcrypto",
  "win32",
  "workers",
  "wrapper",
]);
/** What a re-export hands on of a built-in module: itself, or one of its objects. */
const MODULE_HANDLES = new Set([...MODULE_OBJECTS, "*"]);

/**
 * Whether a destructuring takes only plain members off a module, none of
 * them one of its own objects (`const { Readable } = await import(…)`), so
 * no name it binds is the module, or an object in it.
 */
/**
 * Whether destructuring a shared global takes an object off it rather than
 * a function: `species` off `Symbol` (which hands back the object it is read
 * off), or any member of `Intl` or `WebAssembly`.
 */
const takesObjects = (name: string, pattern: Node | undefined): boolean =>
  NAMESPACES.has(name) ||
  (name === "Symbol" &&
    children(pattern, "properties").some(
      (property) =>
        property?.type !== "Property" ||
        property.computed === true ||
        SELF_SYMBOLS.has(keyName(property) ?? ""),
    ));

const readsOnlyFunctions = (pattern: Node | undefined): boolean =>
  pattern?.type === "ObjectPattern" &&
  children(pattern, "properties").every(
    (property) =>
      property?.type === "Property" &&
      property.computed !== true &&
      !MODULE_OBJECTS.has(keyName(property) ?? "default"),
  );

/**
 * The names a declaration binds: a variable's pattern, a function's or a
 * class's name, a catch clause's parameter, an import's local names, and a
 * function's parameters.
 */
const bindingsOf = (node: Node): string[] => {
  switch (node.type) {
    case "VariableDeclarator":
      return patternNames(child(node, "id"));
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
    case "ClassDeclaration":
    case "ClassExpression": {
      const id = child(node, "id");
      return [
        ...(id?.type === "Identifier" ? [nameOf(id)] : []),
        ...children(node, "params").flatMap(patternNames),
      ];
    }
    case "CatchClause":
      return patternNames(child(node, "param"));
    case "ImportDeclaration":
      return children(node, "specifiers").flatMap((specifier) =>
        patternNames(child(specifier, "local")),
      );
    default:
      return [];
  }
};

/** An object literal with no spread, no built key and no accessor. */
const isPlainObject = (node: Node | undefined): boolean => {
  const bare = unwrap(node);
  return (
    bare?.type === "ObjectExpression" &&
    children(bare, "properties").every(
      (property) =>
        property?.type === "Property" &&
        property.computed !== true &&
        property.kind === "init",
    )
  );
};

/** A Bun plugin written out: an object literal whose `setup` is a function. */
const isWrittenPlugin = (node: Node | undefined): boolean => {
  if (!isPlainObject(node)) {
    return false;
  }
  const setups = children(unwrap(node), "properties").filter(
    (property) => keyName(property) === "setup",
  );
  const value = unwrap(child(setups[0], "value"));
  return (
    setups.length === 1 &&
    (value?.type === "ArrowFunctionExpression" ||
      value?.type === "FunctionExpression")
  );
};

/** Whether a method is a bundler plugin's hook, whose answer is loaded. */
const isPluginHook = (name: string | undefined): boolean =>
  name === "onLoad" || name === "onResolve" || name === "onBeforeParse";

/**
 * Whether an `.open(…)` call may be `document.open(url, name, features)`,
 * which opens a window: three arguments or more, or any spread.
 */
const opensWindow = (node: Node): boolean => {
  const args = children(node, "arguments");
  return args.length >= 3 || args.some((arg) => arg?.type === "SpreadElement");
};

/** Whether `text` names a process's memory file: `/proc/self/mem`, `/proc/<pid>/mem`. */
const namesMemory = (text: string): boolean =>
  /(?:^|\/)proc\/(?:[^/]*\/)*mem(?!\w)/u.test(text);

/** Whether `text` spells either. */
const spellsTrap = (text: string): boolean =>
  spellsFunction(text) || spellsPrototype(text);

/** Whether any word of `text` spells either. */
const holdsSpelling = (text: string): boolean =>
  text.split(/\b/u).some(spellsTrap);

/**
 * JSX text or an attribute's string as Bun reads it: its character references
 * decoded. A named one never stands for a letter, so it reads as a space.
 */
const decodeEntities = (text: string): string =>
  text
    .replace(/&#(\d+);?/gu, (_, code: string) => codePoint(Number(code)))
    .replace(/&#x([\da-f]+);?/giu, (_, code: string) =>
      codePoint(Number.parseInt(code, 16)),
    )
    .replace(/&\w+;/gu, " ");

/** The character at `code`, or a space where there is none. */
const codePoint = (code: number): string =>
  code <= 0x10_ff_ff ? String.fromCodePoint(code) : " ";

/**
 * Whether what is written at `place` can't be a function with its own
 * `this`: a literal, an arrow function or a class.
 */
const inert = ({ key, parent }: Place): boolean =>
  parent?.type === "AssignmentExpression" &&
  key === "left" &&
  INERT.has(unwrap(child(parent, "right"))?.type ?? "");
/** Values that can't be called with a `this` of the caller's choosing. */
const INERT = new Set([
  "ArrowFunctionExpression",
  "ClassExpression",
  "Literal",
  "TemplateLiteral",
]);

/**
 * Whether a node at `place` is changed, not read: an assignment's target, an
 * update, a `delete`, or a target in a destructuring or a `for` head.
 */
const isChanged = ({ grand, key, parent }: Place): boolean => {
  switch (parent?.type) {
    case "AssignmentExpression":
    case "AssignmentPattern":
    case "ForInStatement":
    case "ForOfStatement":
      return key === "left";
    case "UpdateExpression":
    case "ArrayPattern":
    case "RestElement":
      return true;
    case "UnaryExpression":
      return parent.operator === "delete";
    case "Property":
      return grand?.type === "ObjectPattern" && key === "value";
    default:
      return false;
  }
};

/**
 * Whether the name at `place` only reads a value: `p === null`, `m.get(p)`.
 * For one of the file's own bindings, the name counts where it is bound; a
 * read never makes it a string (`fn.name`, a key, an export's name). Only the
 * places listed in `READS` are reads: anything else (a shorthand property, an
 * export, a TS parameter property, enum or namespace) counts. A global's
 * name counts wherever it is read (`constructor` is the global object's).
 */
const readsOnly = (node: Node, place: Place): boolean =>
  node.type === "Identifier" &&
  place.parent !== undefined &&
  READS.get(place.parent.type)?.has(place.key) === true &&
  !(place.parent.type === "Property" && place.parent.shorthand === true) &&
  !isChanged(place);

/** Where a name, by its parent's type and its key there, only reads a value. */
const READS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries({
    ArrayExpression: ["elements"],
    AssignmentExpression: ["right"],
    AwaitExpression: ["argument"],
    BinaryExpression: ["left", "right"],
    CallExpression: ["arguments", "callee"],
    ConditionalExpression: ["alternate", "consequent", "test"],
    ExpressionStatement: ["expression"],
    IfStatement: ["test"],
    LogicalExpression: ["left", "right"],
    MemberExpression: ["object"],
    NewExpression: ["arguments", "callee"],
    ParenthesizedExpression: ["expression"],
    Property: ["value"],
    ReturnStatement: ["argument"],
    TSAsExpression: ["expression"],
    TSNonNullExpression: ["expression"],
    TSSatisfiesExpression: ["expression"],
    UnaryExpression: ["argument"],
    VariableDeclarator: ["init"],
    WhileStatement: ["test"],
  }).map(([type, keys]) => [type, new Set(keys)]),
);

/**
 * Whether a name or literal at `place` is a class's own constructor's key,
 * `constructor() {}` or `"constructor"() {}`, which names no value.
 */
const isConstructorKey = ({ key, parent }: Place): boolean =>
  key === "key" &&
  parent?.type === "MethodDefinition" &&
  stringField(parent, "kind") === "constructor";

/** Whether an identifier at `place` is read as a value, not a name or type. */
const isReference = ({ grand, key, parent }: Place): boolean => {
  if (parent === undefined) {
    return false;
  }
  switch (parent.type) {
    case "MemberExpression":
      return key === "object" || parent.computed === true;
    case "Property":
      return grand?.type === "ObjectPattern"
        ? key === "key" && parent.computed === true
        : key === "value" || (key === "key" && parent.computed === true);
    case "MethodDefinition":
    case "PropertyDefinition":
    case "AccessorProperty":
      return key === "value" || (key === "key" && parent.computed === true);
    case "VariableDeclarator":
      return key === "init";
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
    case "ClassDeclaration":
    case "ClassExpression":
      return key === "body" || key === "superClass";
    case "ExportSpecifier":
      // `export { cp }` hands a binding on; `export { x } from "m"` names one.
      return key === "local" && child(grand, "source") === undefined;
    case "ImportSpecifier":
    case "ImportDefaultSpecifier":
    case "ImportNamespaceSpecifier":
    case "LabeledStatement":
    case "BreakStatement":
    case "ContinueStatement":
    case "CatchClause":
    case "RestElement":
    case "AssignmentPattern":
    case "ArrayPattern":
    case "ObjectPattern":
    case "MetaProperty":
    case "JSXAttribute":
    case "JSXClosingElement":
    case "JSXMemberExpression":
    case "JSXNamespacedName":
      return parent.type === "AssignmentPattern" ? key === "right" : false;
    default:
      return true;
  }
};

/** What the walk needs of the whole file, read before it. */
type FileFacts = {
  /** Names bound at the file's top level. */
  readonly topLevel: ReadonlySet<string>;
  /** Each imported name: its module, and what it is there (`*`, `default`). */
  readonly imports: ReadonlyMap<string, { source: string; name: string }>;
  /** What the `const` bound once in the file under `name` holds. */
  readonly constant: (name: string) => Node | undefined;
  /**
   * Each value the file binds or assigns to `name`, in any scope: a
   * destructuring's whole source for each name it binds, since each is one
   * of that value's members.
   */
  readonly sourcesOf: (name: string) => readonly Node[];
  /**
   * The key a local was destructured by (`createRequire` in `const {
   * createRequire: c } = M`), if it was.
   */
  readonly takenAs: (name: string) => string | undefined;
  /** Whether the file binds `name` exactly once, in any scope. */
  readonly boundOnce: (name: string) => boolean;
  /** Names the file exports, which other files read. */
  readonly exported: ReadonlySet<string>;
  /** Names a function declaration of the file binds. */
  readonly functions: ReadonlySet<string>;
  /**
   * Names written after they're bound: by an assignment, a pattern, a
   * `for…in`/`for…of` or `++`.
   */
  readonly reassigned: ReadonlySet<string>;
  /** Names a destructuring declaration binds (`const { x = s } = f`). */
  readonly destructured: ReadonlySet<string>;
  /**
   * Whether `name` is never exported, shared or written a member of, and
   * only ever called or has `bind`, `call` or `apply` called on it.
   */
  readonly onlyCalled: (name: string) => boolean;
  /**
   * Each `this` in a method of a class that extends nothing: its own plain
   * instance, never an element.
   */
  readonly instanceThis: ReadonlySet<Node>;
  /** Whether every use of the array `const` `name` only reads it. */
  readonly readOnly: (name: string) => boolean;
  /**
   * Whether every use of the array `const` `name` only reads its text: a
   * spread, or a member that changes nothing (`a.join("")`, `a[0]`).
   */
  readonly textOnly: (name: string) => boolean;
  /** Names a class declaration of the file binds, once. */
  readonly classes: ReadonlySet<string>;
  /** Of those, the ones whose `new` is always their own plain instance. */
  readonly plainClasses: ReadonlySet<string>;
  /**
   * Whether `name` is never exported and every reference to it is a
   * member's object (`x.go`): it is never passed, returned or stored.
   */
  readonly onlyMembers: (name: string) => boolean;
  /** Nodes already counted, which the walk passes over. */
  readonly counted: Set<Node | undefined>;
  /** `processes` nodes a start was called on: counted there. */
  readonly started: Set<Node | undefined>;
  /** Identifiers in code that name a binding of the file, in any scope. */
  readonly locals: ReadonlySet<Node>;
  /** Identifiers in code that name a parameter of a function they're in. */
  readonly parameters: ReadonlySet<Node>;
  /** Each `this` that is the global object: in a sloppy script's plain function. */
  readonly globalThis: ReadonlySet<Node>;
  /** Each `arguments` outside any plain function: a CommonJS wrapper's. */
  readonly wrapperArguments: ReadonlySet<Node>;
};

/** The facts about `program` the walk reads. */
const readFile = (program: Node, path: string): FileFacts => {
  const topLevel = new Set<string>();
  const imports = new Map<string, { source: string; name: string }>();
  const bindings = new Map<string, number>();
  const constants = new Map<string, Node | undefined>();
  const sources = new Map<string, Node[]>();
  const taken = new Map<string, string>();
  const assigns = (pattern: Node | undefined, value: Node | undefined) => {
    if (value !== undefined) {
      for (const name of patternNames(unwrap(pattern))) {
        sources.set(name, [...(sources.get(name) ?? []), value]);
      }
      const bare = unwrap(pattern);
      if (bare?.type === "ObjectPattern") {
        for (const property of children(bare, "properties")) {
          let local = unwrap(child(property, "value"));
          if (local?.type === "AssignmentPattern") {
            local = unwrap(child(local, "left"));
          }
          const key =
            property?.type === "Property" && property.computed !== true
              ? keyName(property)
              : undefined;
          if (local?.type === "Identifier" && key !== undefined) {
            taken.set(nameOf(local), key);
          }
        }
      }
    }
  };
  const references = new Map<string, Reference[]>();
  const exported = new Set<string>();
  const functions = new Set<string>();
  const classNames = new Set<string>();
  const reassigned = new Set<string>();
  const destructured = new Set<string>();
  const called = new Map<string, boolean>();
  const membersWritten = new Set<string>();
  // Each name whose member a write target (`f.bind = …`, `[f.x] = …`,
  // `delete f.x`) reaches.
  const writesMembers = (target: Node | undefined): void => {
    const bare = unwrap(target);
    if (bare?.type === "MemberExpression") {
      const root = rootOf(bare);
      if (root?.type === "Identifier") {
        membersWritten.add(nameOf(root));
      }
    } else if (bare?.type === "ArrayPattern") {
      for (const element of children(bare, "elements")) {
        writesMembers(element);
      }
    } else if (bare?.type === "ObjectPattern") {
      for (const property of children(bare, "properties")) {
        writesMembers(
          property?.type === "RestElement"
            ? property
            : child(property, "value"),
        );
      }
    } else if (bare?.type === "AssignmentPattern") {
      writesMembers(child(bare, "left"));
    } else if (bare?.type === "RestElement") {
      writesMembers(child(bare, "argument"));
    }
  };

  const bind = (name: string) => {
    bindings.set(name, (bindings.get(name) ?? 0) + 1);
  };

  for (const statement of children(program, "body")) {
    const declaration =
      statement?.type === "ExportNamedDeclaration" ||
      statement?.type === "ExportDefaultDeclaration"
        ? child(statement, "declaration")
        : statement;
    if (declaration?.type === "ImportDeclaration") {
      const module = stringField(child(declaration, "source"), "value") ?? "";
      for (const specifier of children(declaration, "specifiers")) {
        const local = stringField(child(specifier, "local"), "name");
        if (
          local !== undefined &&
          declaration.importKind !== "type" &&
          specifier?.importKind !== "type"
        ) {
          topLevel.add(local);
          {
            imports.set(local, {
              name: importedName(specifier),
              source: module,
            });
          }
        }
      }
    } else if (
      declaration?.type === "TSImportEqualsDeclaration" &&
      declaration.importKind !== "type" &&
      child(declaration, "moduleReference")?.type ===
        "TSExternalModuleReference"
    ) {
      // `import fs = require("node:fs")`: the module's default, as
      // `import fs from` binds it.
      const local = nameOf(child(declaration, "id"));
      topLevel.add(local);
      imports.set(local, {
        name: "default",
        source:
          stringField(
            child(child(declaration, "moduleReference"), "expression"),
            "value",
          ) ?? "",
      });
    } else if (statement !== undefined && emitsNothing(statement)) {
      // `declare const process`: the global still, at run time.
    } else if (declaration?.type === "VariableDeclaration") {
      for (const declarator of children(declaration, "declarations")) {
        for (const name of patternNames(child(declarator, "id"))) {
          topLevel.add(name);
        }
      }
    } else if (
      declaration?.type === "FunctionDeclaration" ||
      declaration?.type === "ClassDeclaration" ||
      declaration?.type === "TSEnumDeclaration" ||
      declaration?.type === "TSModuleDeclaration"
    ) {
      const name = stringField(child(declaration, "id"), "name");
      if (name !== undefined) {
        topLevel.add(name);
      }
    }
  }

  const collect = (node: Node, place: Place): void => {
    if (node.type === "TSModuleBlock") {
      // A namespace's exported variable is `N.f` once compiled, which any
      // code can write.
      for (const statement of children(node, "body")) {
        const declaration = child(statement, "declaration");
        if (
          statement?.type === "ExportNamedDeclaration" &&
          declaration?.type === "VariableDeclaration"
        ) {
          for (const declarator of children(declaration, "declarations")) {
            for (const name of patternNames(child(declarator, "id"))) {
              reassigned.add(name);
            }
          }
        }
      }
    }
    if (node.type === "AssignmentExpression") {
      writesMembers(child(node, "left"));
    } else if (
      node.type === "ForInStatement" ||
      node.type === "ForOfStatement"
    ) {
      writesMembers(child(node, "left"));
    } else if (node.type === "UpdateExpression") {
      writesMembers(child(node, "argument"));
    } else if (
      node.type === "UnaryExpression" &&
      stringField(node, "operator") === "delete"
    ) {
      writesMembers(child(node, "argument"));
    }
    if (node.type === "AssignmentExpression") {
      for (const name of patternNames(unwrap(child(node, "left")))) {
        reassigned.add(name);
      }
      assigns(child(node, "left"), child(node, "right"));
    } else if (
      (node.type === "ForInStatement" || node.type === "ForOfStatement") &&
      child(node, "left")?.type !== "VariableDeclaration"
    ) {
      for (const name of patternNames(unwrap(child(node, "left")))) {
        reassigned.add(name);
      }
    } else if (node.type === "UpdateExpression") {
      for (const name of patternNames(unwrap(child(node, "argument")))) {
        reassigned.add(name);
      }
    }
    if (node.type === "VariableDeclarator") {
      const id = child(node, "id");
      const kind = stringField(place.parent, "kind");
      for (const name of patternNames(id)) {
        bind(name);
        if (unwrap(id)?.type !== "Identifier") {
          destructured.add(name);
        }
      }
      assigns(id, child(node, "init"));
      if (id?.type === "Identifier" && kind === "const") {
        constants.set(nameOf(id), child(node, "init"));
      }
    } else if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression"
    ) {
      const name = stringField(child(node, "id"), "name");
      if (name !== undefined) {
        bind(name);
        if (node.type === "FunctionDeclaration") {
          functions.add(name);
        }
      }
      for (const parameter of children(node, "params")) {
        for (const name of patternNames(parameter)) {
          bind(name);
        }
      }
    } else if (
      node.type === "ClassDeclaration" ||
      node.type === "ClassExpression"
    ) {
      const name = stringField(child(node, "id"), "name");
      if (name !== undefined) {
        bind(name);
        if (node.type === "ClassDeclaration") {
          classNames.add(name);
        }
      }
    } else if (node.type === "CatchClause") {
      for (const name of patternNames(child(node, "param"))) {
        bind(name);
      }
    } else if (
      node.type === "TSEnumDeclaration" ||
      node.type === "TSModuleDeclaration" ||
      node.type === "TSImportEqualsDeclaration"
    ) {
      // An object of its own, by the name (`enum f {}` shadows `f`).
      const name = stringField(child(node, "id"), "name");
      if (name !== undefined) {
        bind(name);
      }
    }
    if (node.type === "TSImportEqualsDeclaration") {
      // `import G = F` is `var G = F` once compiled: another name for F,
      // which the walk never reads as a reference.
      const root = rootOf(child(node, "moduleReference"));
      if (root?.type === "Identifier") {
        membersWritten.add(nameOf(root));
      }
    }
    if (node.type === "TSEnumMember") {
      // A member is a name in its enum's body (`enum E { f = "code", h =
      // setTimeout(f) }`).
      const id = child(node, "id");
      bind(stringField(id, "name") ?? stringField(id, "value") ?? "");
    } else if (
      node.type === "ImportSpecifier" ||
      node.type === "ImportDefaultSpecifier" ||
      node.type === "ImportNamespaceSpecifier"
    ) {
      bind(nameOf(child(node, "local")));
    } else if (node.type === "Identifier" && isReference(place)) {
      const name = nameOf(node);
      references.set(name, [...(references.get(name) ?? []), { node, place }]);
    }
    if (node.type === "ExportSpecifier") {
      exported.add(stringField(child(node, "local"), "name") ?? "");
    } else if (node.type === "ExportDefaultDeclaration") {
      const declaration = unwrap(child(node, "declaration"));
      exported.add(
        stringField(declaration, "name") ??
          // `export default function f() {}`: `f` is the export.
          stringField(child(declaration, "id"), "name") ??
          "",
      );
    } else if (
      node.type === "ExportNamedDeclaration" &&
      child(node, "declaration") !== undefined &&
      child(node, "declaration")?.type !== "VariableDeclaration"
    ) {
      // `export function f() {}`, `export class C {}`, `export enum E {}`.
      exported.add(
        stringField(child(child(node, "declaration"), "id"), "name") ?? "",
      );
    } else if (
      node.type === "ExportNamedDeclaration" &&
      child(node, "declaration")?.type === "VariableDeclaration"
    ) {
      for (const declarator of children(
        child(node, "declaration"),
        "declarations",
      )) {
        for (const name of patternNames(child(declarator, "id"))) {
          exported.add(name);
        }
      }
    }
    walkChildren(node, place, collect);
  };
  collect(program, { key: "", parent: undefined });
  // A file with no module syntax left once its types are dropped can be a
  // page's classic `<script>`, whatever its extension: only an `export` it
  // keeps proves it a module, being a syntax error in a classic script.
  const classic = !children(program, "body").some(keepsModuleSyntax);

  return {
    boundOnce: (name) => bindings.get(name) === 1,
    constant: (name) =>
      bindings.get(name) === 1 ? constants.get(name) : undefined,
    counted: new Set(),
    exported,
    functions,
    globalThis: globalThisReferences(program, path),
    imports,
    instanceThis: instanceThis(program, imports, bindings, reassigned),
    plainClasses: plainClasses(program, imports, bindings, reassigned),
    sourcesOf: (name) => sources.get(name) ?? [],
    takenAs: (name) => taken.get(name),
    ...localReferences(program, path),
    classes: new Set(
      [...classNames].filter((name) => bindings.get(name) === 1),
    ),
    destructured,
    onlyCalled: (name) => {
      const known = called.get(name);
      if (known !== undefined) {
        return known;
      }
      const only =
        // `arguments.callee` is a sloppy function itself, whose members it
        // can write.
        !references.has("arguments") &&
        !exported.has(name) &&
        !(classic && topLevel.has(name)) &&
        !membersWritten.has(name) &&
        (references.get(name) ?? []).every(
          ({ place: { key, parent } }) =>
            (parent?.type === "CallExpression" && key === "callee") ||
            (parent?.type === "MemberExpression" &&
              key === "object" &&
              parent.computed !== true &&
              ["apply", "bind", "call"].includes(
                stringField(child(parent, "property"), "name") ?? "",
              )),
        );
      called.set(name, only);
      return only;
    },
    onlyMembers: (name) =>
      !exported.has(name) &&
      (references.get(name) ?? []).every(
        ({ place: { key, parent } }) =>
          parent?.type === "MemberExpression" && key === "object",
      ),
    readOnly: (name) => {
      // Copied by spreads alone, each when its start runs. Handed whole to
      // anything, even a call shaped like a start (`Bun.spawn`, where a
      // page's `Bun` can be another script's), the array can be rewritten
      // before a start runs it. A classic script's top-level names are
      // every other classic script's on the page, like exported ones.
      const uses = references.get(name) ?? [];
      return (
        !exported.has(name) &&
        !(classic && topLevel.has(name)) &&
        uses.every(
          ({ place: { key, parent } }) =>
            parent?.type === "SpreadElement" && key === "argument",
        )
      );
    },
    reassigned,
    started: new Set(),
    textOnly: (name) =>
      !exported.has(name) &&
      !(classic && topLevel.has(name)) &&
      (references.get(name) ?? []).every(
        ({ place: { key, parent, grand } }) =>
          (parent?.type === "SpreadElement" && key === "argument") ||
          (parent?.type === "MemberExpression" &&
            key === "object" &&
            !(
              grand?.type === "AssignmentExpression" ||
              grand?.type === "UpdateExpression" ||
              (grand?.type === "UnaryExpression" && grand.operator === "delete")
            ) &&
            (parent.computed === true
              ? unwrap(child(parent, "property"))?.type === "Literal" &&
                typeof unwrap(child(parent, "property"))?.value === "number"
              : ["join", "length", "at", "indexOf", "includes"].includes(
                  stringField(child(parent, "property"), "name") ?? "",
                ))),
      ),
    topLevel,
    wrapperArguments: wrapperArguments(program),
  };
};

/** Nodes that start a scope of their own for `let`, `const` and `class`. */
const BLOCKS = new Set([
  "BlockStatement",
  "StaticBlock",
  "SwitchStatement",
  "TSModuleBlock",
]);
/** Nodes that start a function's scope, which `var` is bound in. */
const FUNCTIONS = new Set([
  "ArrowFunctionExpression",
  "FunctionDeclaration",
  "FunctionExpression",
]);
/** Loops whose head can bind a name for the loop. */
const LOOPS = new Set(["ForInStatement", "ForOfStatement", "ForStatement"]);

/**
 * The identifiers in code that name one of the file's own bindings in a scope
 * around them, rather than a global: `process` inside a function that takes a
 * `process` parameter is that parameter, while `process` beside it is the
 * global.
 */
const localReferences = (
  program: Node,
  path: string,
): { locals: Set<Node>; parameters: Set<Node> } => {
  const locals = new Set<Node>();
  const parameters = new Set<Node>();
  // In a classic script a top-level declaration is no local: see
  // `classicScript`.
  const classic = classicScript(program, path);
  // Each scope's names, and which of them are its function's parameters.
  const params = new WeakMap<Set<string>, Set<string>>();
  // Children that run outside the scope their node opens: a parameter's
  // default runs before the body's names exist, a `switch`'s discriminant
  // before its cases', a class expression's decorators before its name.
  const outside = (node: Node, key: string): boolean =>
    (key === "discriminant" && node.type === "SwitchStatement") ||
    (key === "decorators" && node.type === "ClassExpression");
  const walk = (node: Node, place: Place, scopes: readonly Set<string>[]) => {
    let inner = scopes;
    let head: readonly Set<string>[] | undefined;
    if (node.type === "Program" || FUNCTIONS.has(node.type)) {
      const body = node.type === "Program" ? node : child(node, "body");
      const own = new Set<string>(
        children(node, "params").flatMap(patternNames),
      );
      const names = new Set<string>([
        ...own,
        ...(node.type === "Program" && classic
          ? []
          : [...hoisted(body), ...lexical(children(body, "body"))]),
      ]);
      // The parameters, and the function expression's own name, without the
      // body's declarations.
      head = [...scopes, own];
      if (node.type === "Program") {
        for (const statement of children(node, "body")) {
          for (const specifier of children(statement, "specifiers")) {
            const local = stringField(child(specifier, "local"), "name");
            if (
              local !== undefined &&
              statement?.type === "ImportDeclaration" &&
              statement.importKind !== "type" &&
              specifier?.importKind !== "type"
            ) {
              names.add(local);
            }
          }
          if (
            statement?.type === "TSImportEqualsDeclaration" &&
            statement.importKind !== "type"
          ) {
            names.add(nameOf(child(statement, "id")));
          }
        }
      }
      if (node.type === "FunctionExpression") {
        const name = stringField(child(node, "id"), "name");
        if (name !== undefined) {
          names.add(name);
          own.add(name);
        }
      }
      params.set(
        names,
        new Set(children(node, "params").flatMap(patternNames)),
      );
      params.set(own, new Set(children(node, "params").flatMap(patternNames)));
      inner = [...scopes, names];
    } else if (node.type === "TSModuleBlock") {
      // A namespace's body: its declarations are its own.
      inner = [
        ...scopes,
        new Set([...hoisted(node), ...lexical(children(node, "body"))]),
      ];
    } else if (BLOCKS.has(node.type)) {
      const statements =
        node.type === "SwitchStatement"
          ? children(node, "cases").flatMap((entry) =>
              children(entry, "consequent"),
            )
          : children(node, "body");
      inner = [...scopes, new Set(lexical(statements))];
    } else if (LOOPS.has(node.type)) {
      const head = child(node, node.type === "ForStatement" ? "init" : "left");
      inner = [...scopes, new Set(lexical([head]))];
    } else if (node.type === "CatchClause") {
      inner = [...scopes, new Set(patternNames(child(node, "param")))];
    } else if (node.type === "ClassExpression") {
      const own = stringField(child(node, "id"), "name");
      inner = [...scopes, new Set(own === undefined ? [] : [own])];
    } else if (
      node.type === "Identifier" &&
      // A pattern's target too: `const { process } = o` binds a local.
      (isReference(place) || isChanged(place)) &&
      scopes.some((scope) => scope.has(nameOf(node)))
    ) {
      locals.add(node);
      const scope = scopes.findLast((names) => names.has(nameOf(node)));
      if (scope !== undefined && params.get(scope)?.has(nameOf(node))) {
        parameters.add(node);
      }
    }
    const scopeOf = (key: string): readonly Set<string>[] => {
      if (head !== undefined && key === "params") {
        return head;
      }
      return outside(node, key) ? scopes : inner;
    };
    walkChildren(node, place, (next, nextPlace) =>
      walk(next, nextPlace, scopeOf(nextPlace.key)),
    );
  };
  walk(program, { key: "", parent: undefined }, []);
  return { locals, parameters };
};

/** Module syntax, which makes a `.js` file strict. */
const MODULE_SYNTAX = new Set([
  "ExportAllDeclaration",
  "ExportDefaultDeclaration",
  "ExportNamedDeclaration",
  "ImportDeclaration",
]);

/**
 * Whether `statement` makes Bun run its file as a module: an export, or an
 * import for its side effects alone. An import that binds names doesn't:
 * Bun drops it when its names are unused or only types, and runs the rest
 * as CommonJS, so the reader assumes it does.
 */
const isModuleSyntax = (statement: Node | undefined): boolean =>
  MODULE_SYNTAX.has(statement?.type ?? "") &&
  !(
    statement?.type === "ImportDeclaration" &&
    (statement.importKind === "type" ||
      children(statement, "specifiers").length > 0)
  );

/**
 * Whether `statement` is module syntax the transpiler surely keeps once
 * types are dropped. Only forms known to stay count, so one it may drop
 * (`export type X`, an overload `export function f(): void;`, `export
 * default T` of a type) fails closed: `export {}`, `export { a }` (kept as
 * at least `export {}`), `export * from`, a value declaration exported,
 * `export default` of a body or a value expression other than a bare name,
 * and an import for its side effects alone.
 */
const keepsModuleSyntax = (statement: Node | undefined): boolean => {
  const declaration = child(statement, "declaration");
  const specifiers = children(statement, "specifiers");
  switch (statement?.type) {
    case "ImportDeclaration":
      return isModuleSyntax(statement);
    case "ExportAllDeclaration":
      return statement.exportKind !== "type";
    case "ExportNamedDeclaration":
      return (
        statement.exportKind !== "type" &&
        (declaration === undefined
          ? specifiers.length === 0 ||
            specifiers.some((specifier) => specifier?.exportKind !== "type")
          : declaration.declare !== true &&
            (declaration.type === "VariableDeclaration" ||
              declaration.type === "ClassDeclaration" ||
              declaration.type === "TSEnumDeclaration" ||
              (declaration.type === "FunctionDeclaration" &&
                child(declaration, "body") !== undefined)))
      );
    case "ExportDefaultDeclaration":
      return (
        declaration !== undefined &&
        // `export default (T as any)` of a type is dropped as `T` is.
        unwrap(declaration)?.type !== "Identifier" &&
        !TYPE_ONLY.has(declaration.type) &&
        declaration.type !== "TSDeclareFunction" &&
        !(
          (declaration.type === "FunctionDeclaration" ||
            declaration.type === "FunctionExpression") &&
          child(declaration, "body") === undefined
        )
      );
    default:
      return false;
  }
};

/**
 * Whether the file at `path` may be a browser's classic script: a `.js` file
 * with no module syntax. There every top-level declaration is shared with
 * the page's other scripts, strict or not: a `var` or function is the global
 * itself (`var location = u` navigates, `function fetch` replaces it), and a
 * `let`, `const` or class shadows the global for every other script.
 */
const classicScript = (program: Node, path: string): boolean =>
  /\.[cm]?jsx?$/u.test(path) &&
  !children(program, "body").some((statement) =>
    MODULE_SYNTAX.has(statement?.type ?? ""),
  );

/**
 * Each declaration of a classic script that writes its globals: a `let`,
 * `const` or class at the top; a `var` anywhere outside a function, in a
 * block or a loop's head too; and a function outside a function, since a
 * sloppy block's function is also the global's (Annex B).
 */
const classicDeclarations = (program: Node, path: string): Node[] => {
  const found: Node[] = [];
  if (!classicScript(program, path)) {
    return found;
  }
  const walk = (node: Node, place: Place) => {
    const top = place.parent?.type === "Program";
    if (
      (node.type === "VariableDeclaration" &&
        (top || stringField(node, "kind") === "var")) ||
      node.type === "FunctionDeclaration" ||
      (node.type === "ClassDeclaration" && top)
    ) {
      found.push(node);
    }
    // A function's or a class's body, and a static block, has its own scope.
    if (
      !FUNCTIONS.has(node.type) &&
      node.type !== "ClassBody" &&
      node.type !== "StaticBlock"
    ) {
      walkChildren(node, place, walk);
    }
  };
  walk(program, { key: "", parent: undefined });
  return found;
};

/** Whether `body`'s directives include `"use strict"`. */
const strictBody = (body: Node | undefined): boolean =>
  children(body, "body").some(
    (statement) => stringField(statement, "directive") === "use strict",
  );

/**
 * Each `this` that is the global object: in a sloppy script (`.cjs`, or a
 * `.js` file with no module syntax and no `"use strict"`), inside a plain
 * function that isn't a method or in a class, or at the top of a `.js` one.
 */
const globalThisReferences = (program: Node, path: string): Set<Node> => {
  const found = new Set<Node>();
  const statements = children(program, "body");
  // Bun runs any file without module syntax as CommonJS, but `.mjs` and `.mts`.
  const script = !/\.m[jt]s$/u.test(path) && !statements.some(isModuleSyntax);
  const sloppy = script && !strictBody(program);
  // `global`: whether `this` here is the global object; `strict`: whether
  // the code here is strict, as in a class or under `"use strict"`.
  const walk = (node: Node, place: Place, global: boolean, strict: boolean) => {
    let [innerGlobal, innerStrict] = [global, strict];
    if (node.type === "ClassDeclaration" || node.type === "ClassExpression") {
      [innerGlobal, innerStrict] = [false, true];
    } else if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression"
    ) {
      // An object literal's method or accessor is sloppy too: detached
      // (`const g = o.m; g()`), its `this` is the global object. Strict, a
      // plain function's `this` is still the window when it is handed to
      // `setTimeout` or a window's `addEventListener`.
      innerStrict = strict || strictBody(child(node, "body"));
      innerGlobal =
        place.parent?.type !== "MethodDefinition" &&
        (!innerStrict ||
          !(
            place.parent?.type === "Property" &&
            (place.parent.method === true ||
              stringField(place.parent, "kind") !== "init")
          ));
    } else if (node.type === "ThisExpression" && global) {
      found.add(node);
    }
    walkChildren(node, place, (next, nextPlace) =>
      walk(next, nextPlace, innerGlobal, innerStrict),
    );
  };
  // At the top, `this` is a classic script's global object, strict or not,
  // but a CommonJS module's `exports`: a `.js` or `.ts` file with no module
  // syntax may be either.
  walk(
    program,
    { key: "", parent: undefined },
    script && /\.[jt]s$/u.test(path),
    !sloppy,
  );
  return found;
};

/** Declarations TypeScript erases: they bind no name at run time. */
const TYPE_ONLY = new Set(["TSInterfaceDeclaration", "TSTypeAliasDeclaration"]);

/**
 * Whether `declaration` emits nothing at run time, so the name it gives
 * still means the global there: `declare const process`, `import type`, an
 * interface, or a namespace of only types.
 */
const emitsNothing = (declaration: Node | undefined): boolean => {
  if (declaration === undefined) {
    return true;
  }
  const inner =
    declaration.type === "ExportNamedDeclaration" ||
    declaration.type === "ExportDefaultDeclaration"
      ? child(declaration, "declaration")
      : declaration;
  if (
    declaration.exportKind === "type" ||
    declaration.importKind === "type" ||
    inner?.declare === true ||
    TYPE_ONLY.has(inner?.type ?? "")
  ) {
    return true;
  } else if (inner?.type === "TSModuleDeclaration") {
    const body = child(inner, "body");
    // `namespace A.B {}` nests its body; `import X = T.Q` in one may name
    // only a type, and is taken as emitting nothing.
    return body?.type === "TSModuleDeclaration"
      ? emitsNothing(body)
      : children(body, "body").every(
          (statement) =>
            statement?.type === "TSImportEqualsDeclaration" ||
            emitsNothing(statement),
        );
  } else if (inner?.type === "EmptyStatement") {
    return true;
  }
  return (
    declaration.type === "ExportNamedDeclaration" &&
    inner === undefined &&
    children(declaration, "specifiers").length === 0
  );
};

/**
 * Each `arguments` read outside any plain function: in CommonJS, the module
 * wrapper's `(exports, require, module, …)`, so `arguments[1]` is `require`.
 */
const wrapperArguments = (program: Node): Set<Node> => {
  const found = new Set<Node>();
  const walk = (node: Node, place: Place) => {
    if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression"
    ) {
      return;
    } else if (
      node.type === "Identifier" &&
      nameOf(node) === "arguments" &&
      isReference(place)
    ) {
      found.add(node);
    }
    walkChildren(node, place, walk);
  };
  walk(program, { key: "", parent: undefined });
  return found;
};

/** The names `let`, `const`, `class` and function declarations among `statements` bind. */
const lexical = (statements: readonly (Node | undefined)[]): string[] =>
  statements.flatMap((statement) => {
    if (statement !== undefined && emitsNothing(statement)) {
      return [];
    }
    const declaration =
      statement?.type === "ExportNamedDeclaration" ||
      statement?.type === "ExportDefaultDeclaration"
        ? child(statement, "declaration")
        : statement;
    if (
      declaration?.type === "VariableDeclaration" &&
      declaration.kind !== "var"
    ) {
      return children(declaration, "declarations").flatMap((declarator) =>
        patternNames(child(declarator, "id")),
      );
    }
    if (
      declaration?.type === "FunctionDeclaration" ||
      declaration?.type === "ClassDeclaration" ||
      declaration?.type === "TSEnumDeclaration" ||
      declaration?.type === "TSImportEqualsDeclaration" ||
      declaration?.type === "TSModuleDeclaration"
    ) {
      const name = stringField(child(declaration, "id"), "name");
      return name === undefined ? [] : [name];
    }
    return [];
  });

/** The names `var` binds anywhere in `node`, short of a nested function. */
const hoisted = (node: Node | undefined): string[] => {
  if (node === undefined) {
    return [];
  }
  const names: string[] = [];
  const walk = (inner: Node, place: Place) => {
    if (
      (FUNCTIONS.has(inner.type) ||
        inner.type === "TSModuleDeclaration" ||
        inner.type === "StaticBlock") &&
      inner !== node
    ) {
      // Scopes of their own: a `var` there binds nothing outside.
      return;
    }
    if (
      inner.type === "VariableDeclaration" &&
      inner.kind === "var" &&
      inner.declare !== true
    ) {
      for (const declarator of children(inner, "declarations")) {
        names.push(...patternNames(child(declarator, "id")));
      }
    }
    walkChildren(inner, place, walk);
  };
  walk(node, { key: "", parent: undefined });
  return names;
};

/** The names a binding pattern binds. */
const patternNames = (node: Node | undefined): string[] => {
  switch (node?.type) {
    case "Identifier":
      return [nameOf(node)];
    case "ObjectPattern":
      return children(node, "properties").flatMap((property) =>
        property?.type === "RestElement"
          ? patternNames(child(property, "argument"))
          : patternNames(child(property, "value")),
      );
    case "ArrayPattern":
      return children(node, "elements").flatMap(patternNames);
    case "RestElement":
      return patternNames(child(node, "argument"));
    case "AssignmentPattern":
      return patternNames(child(node, "left"));
    case "TSParameterProperty":
      return patternNames(child(node, "parameter"));
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
    case "TSTypeAssertion":
    case "ParenthesizedExpression":
      // `[C as any] = …`, `({ a: C! } = …)`: still a write to `C`.
      return patternNames(child(node, "expression"));
    default:
      return [];
  }
};

/**
 * Globals a class can extend and still never be an element, a document or
 * a location: what a method that loads checks its `this` is.
 */
const PLAIN_BASES = new Set(["Array", "Error", "EventTarget", "Map", "Set"]);

/**
 * The classes the file declares once, and whether a class with a given base
 * is never an element: one that extends nothing, a plain global
 * (`EventTarget`), a built-in module's class (`EventEmitter` from
 * `node:events`) or such a class of the file's own.
 */
const plainBases = (
  program: Node,
  imports: ReadonlyMap<string, { source: string; name: string }>,
  bindings: ReadonlyMap<string, number>,
  reassigned: ReadonlySet<string>,
): {
  classes: ReadonlyMap<string, Node>;
  plain: (base: Node | undefined) => boolean;
} => {
  const classes = new Map<string, Node>();
  const declared = new Map<string, number>();
  const gather = (node: Node, place: Place): void => {
    if (node.type === "ClassDeclaration") {
      const name = stringField(child(node, "id"), "name") ?? "";
      classes.set(name, node);
      // A decorator can replace the class with anything: never `once`.
      declared.set(
        name,
        (declared.get(name) ?? 0) +
          (children(node, "decorators").length > 0 ? 2 : 1),
      );
    }
    walkChildren(node, place, gather);
  };
  gather(program, { key: "", parent: undefined });
  // A class by its name only when nothing else in the file takes that name
  // (a parameter, a block's `const`) or writes it (`C = function () {…}`).
  const once = (name: string) =>
    declared.get(name) === 1 &&
    bindings.get(name) === 1 &&
    !reassigned.has(name);
  const plain = (base: Node | undefined, depth = 0): boolean => {
    const bare = unwrap(base);
    if (bare === undefined) {
      return true;
    } else if (bare.type !== "Identifier" || depth > 8) {
      return false;
    }
    const name = nameOf(bare);
    const from = imports.get(name);
    if (from !== undefined) {
      return from.source === "node:events" || from.source === "events";
    } else if (classes.has(name)) {
      return (
        once(name) && plain(child(classes.get(name), "superClass"), depth + 1)
      );
    }
    return PLAIN_BASES.has(name) && !bindings.has(name);
  };
  return {
    classes: new Map([...classes].filter(([name]) => once(name))),
    plain,
  };
};

/**
 * Each `this` in a method or field of a class whose instances are never an
 * element: see {@link plainBases}.
 */
const instanceThis = (
  program: Node,
  imports: ReadonlyMap<string, { source: string; name: string }>,
  bindings: ReadonlyMap<string, number>,
  reassigned: ReadonlySet<string>,
): ReadonlySet<Node> => {
  const found = new Set<Node>();
  const { classes, plain } = plainBases(program, imports, bindings, reassigned);
  const plainOwn = plainClasses(program, imports, bindings, reassigned);
  // `this` in a derived class is what the base's constructor returned: a
  // base of the file's own must return nothing, up the chain.
  const plainThis = (node: Node): boolean => {
    const base = unwrap(child(node, "superClass"));
    return (
      plain(base) &&
      (base?.type !== "Identifier" ||
        !classes.has(nameOf(base)) ||
        plainOwn.has(nameOf(base)))
    );
  };
  const inside = (node: Node, place: Place, own: boolean): void => {
    if (node.type === "ThisExpression" && own) {
      found.add(node);
    }
    const isClass =
      node.type === "ClassDeclaration" || node.type === "ClassExpression";
    walkChildren(node, place, (next, nextPlace) => {
      let nextOwn = own;
      if (isClass) {
        // Only the body: `extends`, a name and decorators run outside it.
        nextOwn = nextPlace.key === "body" && plainThis(node);
      } else if (nextPlace.key === "decorators") {
        // A member's or parameter's decorator runs as the class is made,
        // with the enclosing function's `this`.
        nextOwn = false;
      } else if (nextPlace.key === "key" && node.computed === true) {
        // `[this.x] = 1`, `static [this.x]`: a key runs as the class is
        // made, with the enclosing function's `this`.
        nextOwn = false;
      } else if (next.type === "MethodDefinition") {
        // A method's `this` is whatever it's called on (a listener's
        // element, `.call(img)`); only the constructor's is the new instance.
        nextOwn = own && stringField(next, "kind") === "constructor";
      } else if (
        next.type === "FunctionDeclaration" ||
        (next.type === "FunctionExpression" &&
          !(
            nextPlace.parent?.type === "MethodDefinition" &&
            nextPlace.key === "value"
          ))
      ) {
        // A plain function's `this` is whatever it's called with.
        nextOwn = false;
      }
      inside(next, nextPlace, nextOwn);
    });
  };
  inside(program, { key: "", parent: undefined }, false);
  return found;
};

/**
 * Classes the file declares once whose `new` is always their own instance,
 * never a function: a plain base (see {@link plainBases}) and a constructor
 * that returns nothing.
 */
const plainClasses = (
  program: Node,
  imports: ReadonlyMap<string, { source: string; name: string }>,
  bindings: ReadonlyMap<string, number>,
  reassigned: ReadonlySet<string>,
): ReadonlySet<string> => {
  const { classes, plain } = plainBases(program, imports, bindings, reassigned);
  const returnsValue = (node: Node): boolean => {
    let found = false;
    const look = (next: Node, place: Place) => {
      if (
        next.type === "FunctionDeclaration" ||
        next.type === "FunctionExpression" ||
        next.type === "ArrowFunctionExpression"
      ) {
        return;
      } else if (
        next.type === "ReturnStatement" &&
        child(next, "argument") !== undefined
      ) {
        found = true;
      }
      walkChildren(next, place, look);
    };
    walkChildren(node, { key: "", parent: undefined }, look);
    return found;
  };
  // `super()` is what the base's constructor returns, so every class of the
  // file's own up the chain must return nothing.
  const returnsNothing = (node: Node | undefined, depth = 0): boolean => {
    if (node === undefined || depth > 8) {
      return node === undefined;
    }
    const base = unwrap(child(node, "superClass"));
    return (
      !children(child(node, "body"), "body").some(
        (member) =>
          member?.type === "MethodDefinition" &&
          stringField(member, "kind") === "constructor" &&
          returnsValue(child(member, "value") as Node),
      ) &&
      (base?.type !== "Identifier" ||
        !classes.has(nameOf(base)) ||
        returnsNothing(classes.get(nameOf(base)), depth + 1))
    );
  };
  return new Set(
    [...classes]
      .filter(
        ([, node]) => plain(child(node, "superClass")) && returnsNothing(node),
      )
      .map(([name]) => name),
  );
};

/** Calls `visit` on each child of `node` that holds code, not only types. */
/**
 * Every name the program calls, by any binding of it: a callee (`f(…)`,
 * `new f`), a tag (``f`…` ``) or the object of `.call`, `.apply` or `.bind`.
 */
const calledNames = (program: Node): ReadonlySet<string> => {
  const names = new Set<string>();
  const add = (node: Node | undefined) => {
    const bare = unwrap(node);
    if (bare?.type === "Identifier") {
      names.add(nameOf(bare));
    } else if (bare?.type === "MemberExpression") {
      // `img.go(…)`, `img["go"](…)`, `this.#go(…)`: a member called as a
      // method, as `.go` or `.#go`.
      const property = child(bare, "property");
      const pinned =
        property?.type === "Literal"
          ? stringField(property, "value")
          : undefined;
      const name =
        bare.computed === true ? pinned : stringField(property, "name");
      if (name !== undefined) {
        names.add(
          `.${property?.type === "PrivateIdentifier" ? "#" : ""}${name}`,
        );
      }
    }
  };
  const visit = (node: Node, place: Place) => {
    if (node.type === "CallExpression" || node.type === "NewExpression") {
      add(child(node, "callee"));
    } else if (node.type === "TaggedTemplateExpression") {
      add(child(node, "tag"));
    } else if (
      node.type === "MemberExpression" &&
      ["apply", "bind", "call"].includes(
        stringField(child(node, "property"), "name") ?? "",
      )
    ) {
      add(child(node, "object"));
    }
    walkChildren(node, place, visit);
  };
  visit(program, { key: "", parent: undefined });
  return names;
};

/**
 * Whether the literal text of a string built from `parts`, at least four
 * letters of it, all comes from one member that reaches a window.
 */
const spellsWindowName = (parts: readonly string[]): boolean => {
  const text = parts.filter((part) => part !== "");
  return (
    text.join("").length >= 4 &&
    WINDOW_MEMBERS.some((name) => text.every((part) => name.includes(part)))
  );
};

/** A listener's event: the name its function binds it to, and where. */
type Heard = {
  readonly name: string;
  readonly start: number;
  readonly end: number;
};

/** Whether a listener's event's `currentTarget`, and its `target`, are the window. */
type Hearing = { readonly current: boolean; readonly target: boolean };

/** The listeners in a file, and their events. */
type Listeners = {
  /**
   * Each event bound to a name: `current` holds those whose `currentTarget`
   * is the window, `target` those whose `target` is.
   */
  readonly any: Heard[];
  readonly current: Heard[];
  readonly target: Heard[];
  /** Each event bound to a pattern (`({ source }) => …`), or gathered by a rest parameter. */
  readonly patterns: { readonly node: Node; readonly hearing: Hearing }[];
  /** Each function that hears an event, whose `arguments` holds it. */
  readonly functions: Node[];
  /** The functions registered as listeners, not reached through a call. */
  readonly registered: Set<Node>;
  /** Each listener the reader can't resolve to a function: the window, handed to code it can't follow. */
  readonly unresolved: Node[];
  /** Each event passed to a function of the file, or bound to a name there, read as that name. */
  readonly followed: Set<Node>;
};

/** No listeners: what a file holds while its listeners are read. */
const NO_LISTENERS: Listeners = {
  any: [],
  current: [],
  followed: new Set(),
  functions: [],
  patterns: [],
  registered: new Set(),
  target: [],
  unresolved: [],
};

/** Whether an event's member by `name`, `undefined` for one the reader can't pin, may be a window. */
const eventKeyWindow = (name: string | undefined, hearing: Hearing) =>
  name === undefined || isEventWindowKey(name, hearing);

/**
 * Whether the function `node` reads its own `this`: anywhere in it but a
 * function within that has its own. An arrow has none.
 */
const readsThis = (node: Node): boolean => {
  if (node.type === "ArrowFunctionExpression") {
    return false;
  }
  let reads = false;
  const visit = (each: Node, place: Place) => {
    if (each.type === "ThisExpression") {
      reads = true;
    } else if (
      each.type !== "FunctionExpression" &&
      each.type !== "FunctionDeclaration" &&
      each.type !== "ClassDeclaration" &&
      each.type !== "ClassExpression"
    ) {
      walkChildren(each, place, visit);
    }
  };
  walkChildren(node, { key: "", parent: undefined }, visit);
  return reads;
};

/** Whether `node` is a function written out. */
const isFunction = (node: Node | undefined): boolean =>
  node?.type === "FunctionDeclaration" ||
  node?.type === "ArrowFunctionExpression" ||
  node?.type === "FunctionExpression";

/** Whether `node` could be a listener: anything but a literal or `undefined`. */
const mayListen = (node: Node | undefined): boolean => {
  const bare = unwrap(node);
  return (
    bare !== undefined &&
    bare.type !== "Literal" &&
    bare.type !== "TemplateLiteral" &&
    !(bare.type === "Identifier" && nameOf(bare) === "undefined")
  );
};

/** The window's own adders of listeners, which run on it when called with no `this`. */
const ADDERS = new Set(["addEventListener", "removeEventListener"]);

/** The timers, which call their callback with the window as `this`. */
const TIMERS = new Set(["setInterval", "setTimeout"]);

/**
 * Array methods that call their callback with each element and keep none
 * of them in what they return.
 */
const ELEMENT_READERS = new Set([
  "every",
  "findIndex",
  "findLastIndex",
  "flatMap",
  "forEach",
  "map",
  "some",
]);

/** Whether the member `name` of an event heard as `hearing` is a window, or the function that lists one. */
const isEventWindowKey = (name: string, hearing: Hearing): boolean => {
  switch (name) {
    case "composedPath":
    case "source":
    case "view":
      return true;
    case "currentTarget":
      return hearing.current;
    case "srcElement":
    case "target":
      return hearing.target;
    default:
      return false;
  }
};

/**
 * The window's handlers a page's `<body>` and `<frameset>` forward to it, so
 * `document.body.onresize = f` is the window's `onresize`.
 */
const WINDOW_HANDLERS = new Set([
  "onafterprint",
  "onbeforeprint",
  "onbeforeunload",
  "onblur",
  "onerror",
  "onfocus",
  "onhashchange",
  "onlanguagechange",
  "onload",
  "onmessage",
  "onmessageerror",
  "onoffline",
  "ononline",
  "onpagehide",
  "onpagereveal",
  "onpageshow",
  "onpageswap",
  "onpopstate",
  "onrejectionhandled",
  "onresize",
  "onscroll",
  "onstorage",
  "onunhandledrejection",
  "onunload",
]);

/**
 * What a listener on the window or not hears: on the window, its event's
 * `currentTarget` is the window, and so may its `target` be, since any event
 * can be dispatched at it.
 */
const hearingOf = (onWindow: boolean): Hearing => ({
  current: onWindow,
  target: onWindow,
});

/** What a file tells the listener reader. */
type ListenerReading = {
  /** Whether a name is one of the file's own bindings. */
  readonly isLocal: (name: Node) => boolean;
  /** Whether a listener's target is a window: `undefined` for none written. */
  readonly isWindow: (target: Node | undefined) => boolean;
  /** Whether a target is surely no `<body>` or `<frameset>`: `new Worker(u)`, `createElement("img")`. */
  readonly isNoBody: (target: Node | undefined) => boolean;
  readonly memberName: (member: Node) => string | undefined;
};

/**
 * The listeners in `program`, however they are added: `addEventListener`
 * (aliased, bound, destructured, or called with `call`, `apply` or
 * `Reflect.apply`), an `on…` member (assigned, destructured onto,
 * `Object.assign`ed or `Reflect.set`), a JSX element's `on…` prop, or a key
 * the reader can't pin. Each listener the reader can resolve to a function
 * of the file has its first parameter as its event, and each function of the
 * file the event is passed to, or name it is bound to, hears it too. One the
 * reader can't resolve is counted: on a window always, on an element when it
 * comes from the file itself rather than from another file. A listener on a
 * window has the window as its event's `currentTarget` and maybe `target`.
 */
const listenerEventNames = (
  program: Node,
  { isLocal, isNoBody, isWindow, memberName }: ListenerReading,
): Listeners => {
  const found: Listeners = {
    any: [],
    current: [],
    followed: new Set(),
    functions: [],
    patterns: [],
    registered: new Set(),
    target: [],
    unresolved: [],
  };
  // Each binding of a name in the file, in the scope it holds in, with what
  // it is bound to (declared, assigned or a class), so a listener passed by
  // its name is read too. A parameter, a pattern's name, a catch's or an
  // import is bound to nothing the reader knows (`values` undefined).
  type Binding = {
    readonly name: string;
    readonly scope: Node;
    readonly values: Node[] | undefined;
  };
  const bindings: Binding[] = [];
  /** The binding a reference to `name` at `at` reaches: the innermost holding there. */
  const bindingAt = (name: string, at: number): Binding | undefined => {
    let best: Binding | undefined;
    for (const binding of bindings) {
      if (
        binding.name === name &&
        binding.scope.start <= at &&
        at < binding.scope.end &&
        (best === undefined ||
          binding.scope.end - binding.scope.start <
            best.scope.end - best.scope.start)
      ) {
        best = binding;
      }
    }
    return best;
  };
  const SCOPES = new Set([
    "ArrowFunctionExpression",
    "BlockStatement",
    "CatchClause",
    "ForInStatement",
    "ForOfStatement",
    "ForStatement",
    "FunctionDeclaration",
    "FunctionExpression",
    "Program",
    "StaticBlock",
  ]);
  const FUNCTIONS = new Set([
    "ArrowFunctionExpression",
    "FunctionDeclaration",
    "FunctionExpression",
    "Program",
  ]);
  const scopes: Node[] = [];
  /** The scope a declaration at the top of `scopes` binds in: a `var`'s function's. */
  const scopeFor = (functionWide: boolean): Node =>
    (functionWide
      ? scopes.findLast((scope) => FUNCTIONS.has(scope.type))
      : scopes.at(-1)) ?? program;
  const declare = (
    name: string,
    scope: Node,
    value: Node | undefined,
    known: boolean,
  ) => {
    bindings.push({
      name,
      scope,
      values: known ? [value].filter((each) => each !== undefined) : undefined,
    });
  };
  const collect = (node: Node, place: Place) => {
    const id = unwrap(child(node, "id"));
    if (
      (node.type === "FunctionDeclaration" ||
        node.type === "ClassDeclaration") &&
      id !== undefined
    ) {
      declare(nameOf(id), scopeFor(false), node, true);
    } else if (node.type === "VariableDeclarator") {
      const functionWide = stringField(place.parent, "kind") === "var";
      if (id?.type === "Identifier") {
        declare(nameOf(id), scopeFor(functionWide), child(node, "init"), true);
      } else {
        for (const name of patternNames(id)) {
          declare(name, scopeFor(functionWide), undefined, false);
        }
      }
    } else if (node.type === "ImportDeclaration") {
      for (const specifier of children(node, "specifiers")) {
        declare(nameOf(child(specifier, "local")), program, undefined, false);
      }
    }
    const scoped = SCOPES.has(node.type);
    if (scoped) {
      scopes.push(node);
      const params =
        node.type === "CatchClause"
          ? [child(node, "param")]
          : children(node, "params");
      for (const parameter of params) {
        for (const name of patternNames(parameter)) {
          declare(name, node, undefined, false);
        }
      }
      // A function expression's own name, inside it.
      if (node.type === "FunctionExpression" && id !== undefined) {
        declare(nameOf(id), node, node, true);
      }
    }
    walkChildren(node, place, collect);
    if (scoped) {
      scopes.pop();
    }
  };
  collect(program, { key: "", parent: undefined });
  // Then what each binding is assigned (`h = f`), once every binding is
  // known; one the file never declares is the global object's, read as a
  // binding of the whole file.
  const assign = (node: Node, place: Place) => {
    const left = unwrap(child(node, "left"));
    if (node.type === "AssignmentExpression" && left?.type === "Identifier") {
      const right = child(node, "right");
      const binding = bindingAt(nameOf(left), left.start);
      if (binding === undefined) {
        declare(nameOf(left), program, right, true);
      } else if (right !== undefined) {
        binding.values?.push(right);
      }
    }
    walkChildren(node, place, assign);
  };
  assign(program, { key: "", parent: undefined });
  /**
   * The members of an object or class `node` holds by `name`: a getter or a
   * setter as itself, which no reading resolves to a function.
   */
  const membersOf = (node: Node | undefined, name: string): Node[] => {
    const bare = unwrap(node);
    const body =
      bare?.type === "ClassDeclaration" || bare?.type === "ClassExpression"
        ? children(child(bare, "body"), "body")
        : children(bare, "properties");
    return body
      .filter(
        (member) =>
          member !== undefined &&
          member.computed !== true &&
          (stringField(child(member, "key"), "name") ??
            stringField(child(member, "key"), "value")) === name,
      )
      .map((member) =>
        member?.kind === "get" || member?.kind === "set"
          ? member
          : child(member, "value"),
      )
      .filter((value): value is Node => value !== undefined);
  };
  /** The values a name or a member of a name is bound to in the file. */
  const valuesOf = (node: Node | undefined): Node[] => {
    const bare = unwrap(node);
    if (bare?.type === "Identifier") {
      return bindingAt(nameOf(bare), bare.start)?.values ?? [];
    } else if (bare?.type === "MemberExpression") {
      const name = memberName(bare);
      return name === undefined
        ? []
        : valuesOf(child(bare, "object")).flatMap((value) =>
            membersOf(value, name),
          );
    }
    return [];
  };
  /** Each of `nodes` as functions, or undefined if any may be anything else. */
  const allFunctions = (
    nodes: (Node | undefined)[],
    depth: number,
    bound: boolean,
  ): Node[] | undefined => {
    const each = nodes
      .filter(mayListen)
      .map((one) => functionsOf(one, depth, bound));
    return each.length > 0 && each.every((named) => named !== undefined)
      ? each.flat()
      : undefined;
  };
  /**
   * The functions the last `functionsOf` reached other than through a
   * `bind` or as a `handleEvent`: those whose `this` may be the listener's
   * target. One reached only those ways is given its `this`.
   */
  const thisOpen = new Set<Node>();
  /**
   * The functions `node` is: written out, named, a member of an object or
   * class of the file (`o.h`, `{ handleEvent }`), bound (`h.bind(x)`), kept
   * by `useCallback` or `useMemo`, or either side of a conditional or a
   * logical expression; undefined when it may be anything else.
   */
  const functionsOf = (
    node: Node | undefined,
    depth = 0,
    bound = false,
  ): Node[] | undefined => {
    const bare = depth > 8 ? undefined : unwrap(node);
    const callee = unwrap(child(bare, "callee"));
    const called =
      callee?.type === "MemberExpression"
        ? memberName(callee)
        : pathOfName(callee);
    if (bare !== undefined && isFunction(bare)) {
      if (!bound) {
        thisOpen.add(bare);
      }
      return [bare];
    }
    switch (bare?.type) {
      case "ConditionalExpression":
        return allFunctions(
          [child(bare, "consequent"), child(bare, "alternate")],
          depth + 1,
          bound,
        );
      case "LogicalExpression":
        return allFunctions(
          [child(bare, "left"), child(bare, "right")],
          depth + 1,
          bound,
        );
      case "SequenceExpression":
        return functionsOf(
          children(bare, "expressions").at(-1),
          depth + 1,
          bound,
        );
      case "ObjectExpression":
        // Called as the object's method: its `this` is the object.
        return allFunctions(membersOf(bare, "handleEvent"), depth + 1, true);
      case "CallExpression": {
        const [first] = children(bare, "arguments");
        const kept = unwrap(first);
        if (called === "bind" && callee?.type === "MemberExpression") {
          // Bound: its `this` is what `bind` was given.
          return functionsOf(child(callee, "object"), depth + 1, true);
        } else if (called === "useCallback") {
          return functionsOf(first, depth + 1, bound);
        } else if (
          called === "useMemo" &&
          kept?.type === "ArrowFunctionExpression" &&
          unwrap(child(kept, "body"))?.type !== "BlockStatement"
        ) {
          return functionsOf(child(kept, "body"), depth + 1, bound);
        }
        return undefined;
      }
      case "Identifier":
      case "MemberExpression":
        return allFunctions(valuesOf(bare), depth + 1, bound);
      default:
        return undefined;
    }
  };
  /**
   * Whether a listener comes from the file itself, rather than from a
   * parameter or an import, another file's.
   */
  const ownListener = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    switch (bare?.type) {
      case "Identifier":
        return bindingAt(nameOf(bare), bare.start)?.values !== undefined;
      case "MemberExpression":
        return ownListener(child(bare, "object"));
      case "CallExpression":
        return ownListener(child(bare, "callee"));
      default:
        return true;
    }
  };
  const listening: {
    readonly heard: Heard;
    readonly hearing: Hearing;
    readonly listener: Node;
  }[] = [];
  const heardAt = new Set<string>();
  /** Binds an event to `event`, a parameter or a name of `listener`'s. */
  const bindEvent = (
    event: Node | undefined,
    listener: Node,
    hearing: Hearing,
  ) => {
    const bare =
      unwrap(event)?.type === "AssignmentPattern"
        ? unwrap(child(unwrap(event), "left"))
        : unwrap(event);
    if (bare?.type === "Identifier") {
      const heard = {
        end: listener.end,
        name: nameOf(bare),
        start: listener.start,
      };
      found.any.push(heard);
      if (hearing.current) {
        found.current.push(heard);
      }
      if (hearing.target) {
        found.target.push(heard);
      }
      listening.push({ heard, hearing, listener });
    } else if (bare !== undefined) {
      found.patterns.push({ hearing, node: bare });
      // `({ nativeEvent: { view } })`: a React event's own is the same.
      for (const property of children(bare, "properties")) {
        if (keyName(property) === "nativeEvent") {
          bindEvent(child(property, "value"), listener, hearing);
        }
      }
    }
  };
  const hear = (listener: Node, hearing: Hearing, index: number) => {
    const at = `${listener.start}:${index}:${hearing.current}:${hearing.target}`;
    if (!heardAt.has(at)) {
      heardAt.add(at);
      found.functions.push(listener);
      const params = children(listener, "params");
      // A rest parameter before it gathers the event into an array.
      bindEvent(
        params
          .slice(0, index + 1)
          .find((each) => each?.type === "RestElement") ?? params[index],
        listener,
        hearing,
      );
    }
  };
  const register = (
    listener: Node | undefined,
    hearing: Hearing,
    pinned: boolean,
  ) => {
    thisOpen.clear();
    const named = functionsOf(listener);
    if (named !== undefined) {
      // Read now: hearing an event follows it through `functionsOf` again.
      const open = new Set(thisOpen);
      for (const each of named) {
        found.registered.add(each);
        hear(each, hearing, 0);
      }
      if (
        hearing.current &&
        listener !== undefined &&
        named.some((each) => open.has(each) && readsThis(each))
      ) {
        // `addEventListener("load", o.m)`: called with the window as its
        // `this`, by any path not through a `bind` or a `handleEvent`.
        found.unresolved.push(listener);
      }
    } else if (
      pinned &&
      listener !== undefined &&
      mayListen(listener) &&
      (hearing.current || ownListener(listener))
    ) {
      // `h.bind(null)` of a parameter on the window, `makeHandler()` on an
      // element: code the reader can't follow, handed the event.
      found.unresolved.push(listener);
    }
  };
  /** The name `node` reaches a target by, and whether the reader can pin it. */
  const targetOf = (
    node: Node | undefined,
  ): { readonly name: string | undefined; readonly pinned: boolean } => {
    if (node?.type === "Identifier") {
      return { name: nameOf(node), pinned: true };
    } else if (node?.type === "MemberExpression") {
      const name = memberName(node);
      return { name, pinned: name !== undefined };
    }
    return { name: undefined, pinned: true };
  };
  /**
   * Whether an event handler named `name`, on a window or not, hears an
   * event: its name is lowercase (`onclick`, not `onChange`), and the
   * window's `onerror` is called with a message.
   */
  const handles = (name: string | undefined, onWindow: boolean) =>
    /^on[a-z]+$/u.test(name ?? "") && !(name === "onerror" && onWindow);
  /**
   * Whether a handler named `name` set on `target` is a window's: on a
   * window, or one a `<body>` forwards to it on anything that may be one.
   */
  const windowHandler = (target: Node | undefined, name: string | undefined) =>
    isWindow(target) || (WINDOW_HANDLERS.has(name ?? "") && !isNoBody(target));
  /** Registers `listener` as `target`'s handler `name`, unless it is no handler. */
  const handler = (
    target: Node | undefined,
    {
      name,
      pinned,
    }: { readonly name: string | undefined; readonly pinned: boolean },
    listener: Node | undefined,
  ) => {
    const onWindow = windowHandler(target, name);
    if (handles(name, onWindow) || !pinned) {
      register(listener, hearingOf(onWindow), pinned);
    }
  };
  /** The target a handler written at `left` is set on, and its name. */
  const handlerOf = (left: Node | undefined) => {
    const bare = unwrap(left);
    const target =
      bare?.type === "MemberExpression" ? unwrap(child(bare, "object")) : bare;
    return {
      target:
        bare?.type === "Identifier" && !isLocal(bare) ? undefined : target,
      written: targetOf(bare),
    };
  };
  /**
   * `node` as `addEventListener`, with the target it adds to (`undefined`
   * for the global object's own): itself, a member of that name, a name
   * bound to one, or one bound to a target (`el.addEventListener.bind(el)`).
   */
  const adderOf = (
    node: Node | undefined,
  ): { readonly target: Node | undefined } | undefined => {
    const bare = unwrap(node);
    if (bare?.type === "Identifier") {
      return nameOf(bare) === "addEventListener" && !isLocal(bare)
        ? { target: undefined }
        : adders.get(nameOf(bare));
    } else if (bare?.type === "MemberExpression") {
      return memberName(bare) === "addEventListener"
        ? { target: unwrap(child(bare, "object")) }
        : undefined;
    } else if (bare?.type === "SequenceExpression") {
      // `(0, addEventListener)`: called with no `this`, the window's.
      return adderOf(children(bare, "expressions").at(-1)) === undefined
        ? undefined
        : { target: undefined };
    } else if (bare?.type === "CallExpression") {
      const callee = unwrap(child(bare, "callee"));
      return callee?.type === "MemberExpression" &&
        memberName(callee) === "bind" &&
        adderOf(child(callee, "object")) !== undefined
        ? { target: unwrap(children(bare, "arguments")[0]) }
        : undefined;
    }
    return undefined;
  };
  // Names bound to `addEventListener`: `const add = addEventListener`, and
  // `const { addEventListener } = x`, called with no `this`, the window's.
  const adders = new Map<string, { readonly target: Node | undefined }>();
  const alias = (node: Node, place: Place) => {
    const id = unwrap(child(node, "id"));
    const adder =
      node.type === "VariableDeclarator"
        ? adderOf(child(node, "init"))
        : undefined;
    if (id?.type === "Identifier" && adder !== undefined) {
      adders.set(nameOf(id), adder);
    }
    for (const property of children(id, "properties")) {
      const value = unwrap(child(property, "value"));
      if (
        keyName(property) === "addEventListener" &&
        value?.type === "Identifier"
      ) {
        adders.set(nameOf(value), { target: undefined });
      }
    }
    walkChildren(node, place, alias);
  };
  alias(program, { key: "", parent: undefined });
  /**
   * A listener the reader can't pick out of a spread (`f(...a)`), on a window
   * or one the reader can't tell, or one of the file's own on an element.
   */
  const spread = (node: Node, onWindow: boolean) => {
    const argument = child(node, "argument") ?? node;
    if (onWindow || ownListener(argument)) {
      found.unresolved.push(node);
    }
  };
  /**
   * `list` with each array written out that is spread into it in its place
   * (`...["load", f]`); another spread is left as it is.
   */
  const spreadOut = (list: (Node | undefined)[]): (Node | undefined)[] =>
    list.flatMap((each) =>
      each?.type === "SpreadElement" &&
      listed(child(each, "argument")) !== undefined
        ? spreadOut(listed(child(each, "argument")) ?? [])
        : [each],
    );
  /** The first spread among the first `count` of `list`. */
  const spreadIn = (list: (Node | undefined)[], count: number) =>
    list.slice(0, count).find((each) => each?.type === "SpreadElement");
  /** Registers each listener a call to `addEventListener` adds to `target`. */
  const added = (target: Node | undefined, list: (Node | undefined)[]) => {
    const each = spreadOut(list);
    const hidden = spreadIn(each, 2);
    if (hidden === undefined) {
      register(each[1], hearingOf(isWindow(target)), true);
    } else {
      spread(hidden, isWindow(target));
    }
  };
  /** The elements of an array written out at `node`, if it is one. */
  const listed = (node: Node | undefined): (Node | undefined)[] | undefined => {
    const bare = unwrap(node);
    return bare?.type === "ArrayExpression"
      ? children(bare, "elements")
      : undefined;
  };
  /** Registers each `on…` prop of an element's props, written at `props`. */
  const props = (node: Node | undefined) => {
    for (const property of children(unwrap(node), "properties")) {
      if (/^on[A-Z]/u.test(keyName(property) ?? "")) {
        register(child(property, "value"), hearingOf(false), true);
      }
    }
  };
  const walk = (node: Node, place: Place) => {
    if (node.type === "CallExpression") {
      const callee = unwrap(child(node, "callee"));
      const args = spreadOut(children(node, "arguments"));
      const adder = adderOf(callee);
      const method =
        callee?.type === "MemberExpression" ? memberName(callee) : undefined;
      const owner = pathOfName(child(callee, "object"));
      const invoked =
        callee?.type === "MemberExpression"
          ? adderOf(child(callee, "object"))
          : undefined;
      const { pinned } = targetOf(callee);
      if (adder !== undefined) {
        added(adder.target, args);
      } else if (
        invoked !== undefined &&
        (method === "call" || method === "apply") &&
        spreadIn(args, method === "call" ? 3 : 2) !== undefined
      ) {
        // `addEventListener.call(...a)`: on a target the reader can't tell.
        spread(spreadIn(args, 3) ?? node, true);
      } else if (invoked !== undefined && method === "call") {
        // `addEventListener.call(el, type, f)`: `el` is its target.
        added(unwrap(args[0]), args.slice(1));
      } else if (invoked !== undefined && method === "apply") {
        added(unwrap(args[0]), listed(args[1]) ?? [undefined, args[1]]);
      } else if (
        owner === "Reflect" &&
        method === "apply" &&
        adderOf(args[0]) !== undefined
      ) {
        added(
          spreadIn(args, 2) === undefined ? unwrap(args[1]) : undefined,
          listed(args[2]) ?? [undefined, args[2]],
        );
      } else if (owner === "Reflect" && method === "set") {
        // `Reflect.set(el, "onclick", f)`.
        const name = stringField(unwrap(args[1]), "value");
        handler(unwrap(args[0]), { name, pinned: name !== undefined }, args[2]);
      } else if (!pinned && spreadIn(args, 2) !== undefined) {
        // `x[k](...a)` may be `addEventListener` too.
        spread(
          spreadIn(args, 2) ?? node,
          isWindow(unwrap(child(callee, "object"))),
        );
      } else if (!pinned) {
        // `x[k](type, f)` may be `addEventListener`.
        register(
          args[1],
          hearingOf(isWindow(unwrap(child(callee, "object")))),
          false,
        );
      } else if (method === "assign" && owner === "Object") {
        // `Object.assign(el, { onclick: f })`.
        for (const source of args.slice(1)) {
          for (const property of children(unwrap(source), "properties")) {
            handler(
              unwrap(args[0]),
              { name: keyName(property), pinned: true },
              child(property, "value"),
            );
          }
        }
      } else if (
        ["createElement", "jsx", "jsxDEV", "jsxs"].includes(
          method ?? pathOfName(callee) ?? "",
        ) &&
        /^[a-z]/u.test(stringField(unwrap(args[0]), "value") ?? "")
      ) {
        // `createElement("div", { onClick: f })`.
        props(args[1]);
      }
    } else if (node.type === "AssignmentExpression") {
      const left = unwrap(child(node, "left"));
      if (left?.type === "ArrayPattern") {
        // `[el.onclick] = [f]`.
        const right = listed(child(node, "right"));
        for (const [at, element] of children(left, "elements").entries()) {
          const { target, written } = handlerOf(element);
          handler(target, written, right?.[at] ?? element);
        }
      } else {
        const { target, written } = handlerOf(left);
        handler(target, written, child(node, "right"));
      }
    } else if (
      node.type === "ForOfStatement" ||
      node.type === "ForInStatement"
    ) {
      // `for (onmessage of [f]);`: a handler set to what the reader can't
      // follow.
      const { target, written } = handlerOf(child(node, "left"));
      handler(target, written, child(node, "left"));
    } else if (
      node.type === "JSXOpeningElement" &&
      /^[a-z]/u.test(stringField(child(node, "name"), "name") ?? "")
    ) {
      // `<div onClick={(e) => …} />`, `<div {...{ onClick: f }} />`: a page
      // element's listener.
      for (const attribute of children(node, "attributes")) {
        const value = unwrap(child(attribute, "value"));
        if (attribute?.type === "JSXSpreadAttribute") {
          props(child(attribute, "argument"));
        } else if (
          /^on[A-Z]/u.test(
            stringField(child(attribute, "name"), "name") ?? "",
          ) &&
          value?.type === "JSXExpressionContainer"
        ) {
          register(child(value, "expression"), hearingOf(false), true);
        }
      }
    }
    walkChildren(node, place, walk);
  };
  walk(program, { key: "", parent: undefined });
  // An event passed to a function of the file, or bound to a name in its
  // listener (`const n = e.nativeEvent`), is heard there too. `hear` and
  // `bindEvent` add to `listening` as this runs, and the loop reaches each.
  for (const each of listening) {
    const isThis = (node: Node | undefined): boolean => {
      const bare = unwrap(node);
      return bare?.type === "MemberExpression" &&
        memberName(bare) === "nativeEvent"
        ? isThis(child(bare, "object"))
        : bare?.type === "Identifier" && nameOf(bare) === each.heard.name;
    };
    const follow = (node: Node, place: Place) => {
      const called =
        node.type === "CallExpression"
          ? functionsOf(child(node, "callee"))
          : undefined;
      for (const [at, argument] of children(node, "arguments").entries()) {
        const bare = unwrap(argument);
        if (called !== undefined && bare !== undefined && isThis(bare)) {
          found.followed.add(bare);
          for (const target of called) {
            hear(target, each.hearing, at);
          }
        } else if (
          bare !== undefined &&
          isThis(bare) &&
          !each.hearing.current &&
          valuesOf(child(node, "callee")).length > 0
        ) {
          // `o.g(e)` where `o.g` is a getter of the file: code the reader
          // can't follow, handed the event. (A window's is read where it is
          // handed on.)
          found.unresolved.push(bare);
        }
      }
      const init = unwrap(child(node, "init"));
      if (
        node.type === "VariableDeclarator" &&
        unwrap(child(node, "id"))?.type === "Identifier" &&
        init !== undefined &&
        isThis(init)
      ) {
        found.followed.add(init);
        bindEvent(child(node, "id"), each.listener, each.hearing);
      }
      walkChildren(node, place, follow);
    };
    follow(each.listener, { key: "", parent: undefined });
  }
  return found;
};

/** The name `node` is, when it is a plain name. */
const pathOfName = (node: Node | undefined): string | undefined => {
  const bare = unwrap(node);
  return bare?.type === "Identifier" ? nameOf(bare) : undefined;
};

/** Whether `node` names a listener's event among `heard`, inside its function. */
const isHeard = (heard: readonly Heard[], node: Node | undefined): boolean =>
  node?.type === "Identifier" &&
  heard.some(
    ({ end, name, start }) =>
      name === nameOf(node) && start <= node.start && node.end <= end,
  );

const walkChildren = (
  node: Node,
  place: Place,
  visit: (node: Node, place: Place) => void,
): void => {
  if (
    node.type.startsWith("TS") &&
    !WRAPPERS.has(node.type) &&
    !TS_CODE.has(node.type)
  ) {
    return;
  }
  if (node.type === "ImportDeclaration" && node.importKind === "type") {
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    if (TYPE_KEYS.has(key)) {
      continue;
    }
    if (WRAPPERS.has(node.type) && key !== "expression") {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isNode(item)) {
          visit(item, { grand: place.parent, key, parent: node });
        }
      }
    } else if (isNode(value)) {
      visit(value, { grand: place.parent, key, parent: node });
    }
  }
};

/** What an import specifier imports: `*`, `default`, or the export's name. */
const importedName = (specifier: Node | undefined): string => {
  if (specifier?.type === "ImportNamespaceSpecifier") {
    return "*";
  } else if (specifier?.type === "ImportDefaultSpecifier") {
    return "default";
  } else {
    return (
      stringField(child(specifier, "imported"), "name") ??
      stringField(child(specifier, "imported"), "value") ??
      ""
    );
  }
};
