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
  HARMLESS_BUILTINS,
  NETWORK_BUILTINS,
} from "../../../platform/core/sandbox/src/builtin-modules.ts";

import { isUncounted } from "./package-of";
import type { CodeList, Use } from "./use";
import { COMPUTED, collapsed, isCodeList, namesEnviron } from "./use";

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
 * Whether importing `module` reaches the network: a network module, a name
 * Bun aliases to one, or a path inside `ws`, `undici` or Next's compiled
 * copies of them (`ws/lib/websocket`, `next/dist/compiled/undici`).
 */
const isNetworkModule = (module: string): boolean =>
  NETWORK_MODULES.has(module) ||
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
  "RTCPeerConnection",
  "WebSocket",
  "XMLHttpRequest",
  "fetch",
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
type Loads = "address" | "html" | "part";
/** What a global object is called. */
const GLOBAL_OBJECTS = new Set(["global", "globalThis", "self", "window"]);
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
const LOADS_HTML = new Set(["innerHTML", "outerHTML", "srcdoc"]);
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
 * The code list a native module's use is filed under: what runs a string
 * (`ses`'s `Compartment`, `vm`, `repl`) is `eval`, `module`'s loaders are
 * `loadsCode`, and the rest (`bun:ffi`, sqlite, the inspector, `v8`, WASI, an
 * addon, any other `bun:` module) is `native`.
 */
const nativeKey = (module: string): CodeList => {
  const name = module.replace(/^node:/u, "");
  if (
    name === "ses" ||
    name.startsWith("ses/") ||
    name === "vm" ||
    name === "repl"
  ) {
    return "eval";
  }
  return name === "module" ? "loadsCode" : "native";
};

/**
 * The code list a member of Bun no rule reads is filed under: what bundles
 * or transpiles code is `loadsCode`; anything else (`FFI`, `WebView`,
 * `cron`) is the raw runtime, `native`.
 */
const bunMemberKey = (name: string | undefined): CodeList =>
  name === "build" || name === "plugin" || name === "Transpiler"
    ? "loadsCode"
    : "native";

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
const addressStays = (address: string): boolean =>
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
  /^(?:alt|aria-[\w-]*|class|data-[\w-]*|dir|id|lang|role|style|title|xml:\w+|xmlns(?::\w+)?)$/u;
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
 * Whether the HTML `html` loads nothing off the page once parsed: no
 * `http-equiv` (a refresh navigates), each attribute's value but those of
 * `INERT_ATTRIBUTE` an address that stays, and a `srcdoc` HTML that does the
 * same. It reads every `<` that starts a tag, even in a comment or in another
 * attribute's value, so it reads at least each tag the parser does.
 */
const htmlStays = (html: string, depth = 0): boolean => {
  if (depth > 4) {
    return false;
  }
  const space = /[\t\n\f\r ]/u;
  for (const tag of html.matchAll(/<[A-Za-z][^\t\n\f\r />]*/gu)) {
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
            return false;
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
      if (!attributeStays(name, raw, depth)) {
        return false;
      }
    }
  }
  return true;
};

/** Whether the attribute `name`, written `raw` in HTML, loads nothing off the page. */
const attributeStays = (name: string, raw: string, depth: number): boolean => {
  if (name === "http-equiv") {
    return false;
  } else if (INERT_ATTRIBUTE.test(name)) {
    return true;
  }
  const value = attributeValue(raw);
  if (value === undefined) {
    return false;
  }
  return name === "srcdoc" ? htmlStays(value, depth + 1) : addressStays(value);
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
    throw new Error(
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
   * Uses of handing `name`, one of `ALIASED`, on whole, where a reader can't
   * follow what is done with it: all it could reach.
   */
  const handedOn = (name: string, node: Node, place: Place) => {
    const at = node.start;
    const entry = source(place.parent ?? node);
    if (name === "Bun") {
      uses.push(
        { at, entry: COMPUTED, key: "programs" },
        { at, key: "network" },
        // `FFI`, `build` and the rest no rule reads.
        { at, entry, key: "exposesHost" },
      );
    } else if (name === "process") {
      uses.push(
        { at, entry: COMPUTED, key: "env" },
        { at, entry, key: "exposesHost" },
      );
    } else {
      uses.push({
        at,
        entry,
        key:
          name === "module" || name === "require" ? "loadsCode" : "exposesHost",
      });
    }
  };

  /** Whether `node`, at `place`, is only asked its type: `typeof process`. */
  const onlyTypeOf = ({ parent }: Place): boolean =>
    parent?.type === "UnaryExpression" && parent.operator === "typeof";

  /** The string `node` is pinned to, if any. */
  const stringOf = (node: Node | undefined, depth = 0): string | undefined => {
    const bare = depth > 8 ? undefined : unwrap(node);
    switch (bare?.type) {
      case "Literal":
        return typeof bare.value === "string" ? bare.value : undefined;
      case "TemplateLiteral":
        return children(bare, "expressions").length === 0
          ? cooked(children(bare, "quasis")[0])
          : undefined;
      case "Identifier":
        return stringOf(file.constant(nameOf(bare)), depth + 1);
      default:
        return undefined;
    }
  };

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
    const first = elementsOf(node)?.[0];
    if (first?.type === "SpreadElement" && depth < 8) {
      return programOf(child(first, "argument"), depth + 1);
    }
    return stringOf(first) ?? COMPUTED;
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
    switch (bare?.type) {
      case "Identifier":
        return [nameOf(bare)];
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
    } else if (
      callee?.type === "MemberExpression" &&
      callee.computed !== true &&
      STARTS.has(stringField(child(callee, "property"), "name") ?? "") &&
      isProcesses(child(callee, "object"))
    ) {
      file.started.add(unwrap(child(callee, "object")));
      uses.push({ at: node.start, entry: programOf(first), key: "programs" });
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
      (named === "setTimeout" || named === "setInterval") &&
      global(named) &&
      (unwrap(first)?.type === "TemplateLiteral" ||
        (unwrap(first)?.type === "Literal" &&
          typeof unwrap(first)?.value === "string"))
    ) {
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
      const from = importOf(callee) ?? importOf(child(callee, "object"));
      if (from !== undefined && CHILD_PROCESS.has(from.source)) {
        const name =
          from.name === "*" || from.name === "default"
            ? memberName(callee ?? node)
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
    if (reachesUncounted(own, module, uncountedPackages)) {
      // Shipped code running a test, fixture or the website's file, whose
      // uses but eval no policy counts.
      uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
    }
    if (!PLAIN_SPECIFIER.test(module) || LEAVES.test(module)) {
      // Code from a place no reader follows: a URL, data, or a file anywhere.
      uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
    } else if (isNetworkModule(module)) {
      uses.push({ at: node.start, key: "network" });
    } else if (WORKER_THREADS.has(module)) {
      uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
    } else if (
      isNative(module) &&
      !(bound && children(node, "specifiers").length > 0)
    ) {
      // A static import that binds names is counted by each use of them, in
      // `reference`; one that binds none runs the module for what it does.
      uses.push({
        at: node.start,
        entry: source(node),
        key: nativeKey(module),
      });
    } else if (!bound && CHILD_PROCESS.has(module)) {
      uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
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
      (node.type === "ThisExpression" && file.globalThis.has(node)));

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

  /** Each member's object, through any wrapper: `globalThis` in `(globalThis as Shape).x`. */
  const objects = new Set<Node | undefined>();

  /** Uses an identifier in code (not a key, a type or a declaration) makes. */
  const reference = (node: Node, place: Place) => {
    const name = nameOf(node);
    if (file.counted.has(node)) {
      return;
    }
    if (prototypes.names.has(name)) {
      prototypeValue(node, place);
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
    }
    if (file.wrapperArguments.has(node) && !file.locals.has(node)) {
      // `arguments[1]` is CommonJS's `require`.
      uses.push({
        at: node.start,
        entry: source(place.parent ?? node),
        key: "loadsCode",
      });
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
      // The global object handed on whole: every global, by any name.
      uses.push({
        at: node.start,
        entry: source(place.parent ?? node),
        key: "globals",
      });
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
          key: nativeKey(from.source),
        });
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
      } else if (from?.source === "bun" && BUN_PROGRAMS.has(from.name)) {
        uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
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
          key: bunMemberKey(from.name),
        });
      } else if (
        from !== undefined &&
        PROCESS.has(from.source) &&
        from.name === "execve"
      ) {
        // Replaces the process with any program.
        uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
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
    if (operator !== "=" || kind === "part") {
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
  const isDocument = (node: Node | undefined): boolean =>
    DOCUMENTS.has(pathOf(node)?.at(-1) ?? "");

  /** Whether `node` is the page's navigation: `navigation`, `window.navigation`. */
  const isNavigation = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    return bare?.type === "Identifier"
      ? nameOf(bare) === "navigation" && !isLocal(bare)
      : bare?.type === "MemberExpression" && memberName(bare) === "navigation";
  };

  /** Whether `node` is the SDK's `browser`: `browser` or any object's `browser`. */
  const isBrowser = (node: Node | undefined): boolean => {
    const bare = unwrap(node);
    return bare?.type === "Identifier"
      ? nameOf(bare) === "browser"
      : bare?.type === "MemberExpression" && memberName(bare) === "browser";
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
        uses.push({ at: node.start, key: "network" });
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
          network();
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
        network();
      }
    }
  };

  /** What setting the attribute `name` loads; a name not pinned could be any. */
  const attributeLoads = (name: string | undefined): Loads | undefined => {
    if (name === undefined || ADDRESS_ATTRIBUTES.has(name)) {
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
    } else if (
      name !== undefined &&
      PARSES_HTML.has(name) &&
      !pinned("html", args[PARSES_HTML.get(name) ?? 0])
    ) {
      network();
    } else if (name === "setAttribute" || name === "setAttributeNS") {
      const attribute = stringOf(args.at(-2))
        ?.toLowerCase()
        .replace(/^xlink:/u, "");
      const value = args.at(-1);
      const kind = attributeLoads(attribute);
      if (kind !== undefined && !pinned(kind, value)) {
        network();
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
        network();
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
        network();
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
      declaration?.type === "AssignmentExpression" ? "right" : "init",
    );
    return (
      name === "browser" ||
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
      // Any object's `browser`, since the desktop can have any name, but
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
      uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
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
      // under a name the reader doesn't follow.
      uses.push({ at: node.start, entry: source(node), key: "globals" });
    } else if (isGlobalObject(object) && isChanged(place) && !inert(place)) {
      // `globalThis.zz = function () { return this; }`: a function on the
      // global object, called as its method, gets it as `this`.
      uses.push({
        at: node.start,
        entry: source(place.parent ?? node),
        key: "globals",
      });
    } else if (property === "defaultView" || property === "contentWindow") {
      // A document's or a frame's window: a global object.
      uses.push({ at: node.start, entry: source(node), key: "globals" });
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
      uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
    } else if (
      root === "import.meta" &&
      (property === "require" || property === undefined)
    ) {
      // `import.meta.require` other than called: a loader handed on.
      uses.push({ at: node.start, entry: source(node), key: "loadsCode" });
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
      node.computed === true &&
      GLOBAL_OBJECTS.has(root) &&
      global(root) &&
      property === undefined
    ) {
      uses.push({ at: node.start, entry: source(node), key: "globals" });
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
    } else if (
      named === "process" &&
      isGlobal(object, objectPath, "process") &&
      PROCESS_NATIVE.has(property ?? "")
    ) {
      uses.push({
        at: node.start,
        entry: source(node),
        key:
          property === "getBuiltinModule" || property === "mainModule"
            ? "loadsCode"
            : "native",
      });
    } else if (property === "sendBeacon") {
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
      } else if (
        property === "$" &&
        !(
          place.parent?.type === "TaggedTemplateExpression" &&
          place.key === "tag"
        )
      ) {
        uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
      } else if (
        (property === "spawn" || property === "spawnSync") &&
        !(place.parent?.type === "CallExpression" && place.key === "callee")
      ) {
        uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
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
          key: bunMemberKey(property),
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
      (RELATIVE_SCRIPT.test(address) || alsoRooted?.test(address) === true)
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
  const isBuiltIn = (node: Node | undefined): boolean => {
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
      return from === undefined
        ? !isLocal(base) && SHARED.has(name)
        : isBuiltinModule(from.source);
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
        return (
          MODULE_OBJECTS.has(memberName(bare) ?? "") &&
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
        place.grand?.type === "ObjectExpression") ||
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
            // Counted already: `bun` handed on whole, `node:vm` as `eval`.
            !uses.some((use) => use.at === node.start && isCodeList(use.key)) &&
            (node.type === "ExportAllDeclaration" ||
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
        // A JSX attribute's string is HTML: `k="&#99;onstructor"`.
        if (
          node.type === "Literal" &&
          typeof node.value === "string" &&
          namesEnviron(node.value)
        ) {
          // `readFile("/proc/self/environ")`: every variable, read as a file.
          uses.push({ at: node.start, entry: COMPUTED, key: "env" });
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
        }
        break;
      case "AssignmentExpression":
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
        // Counted already where it's called another way.
        if (!flowed.has(node) && handsOnLoading(node, place)) {
          uses.push({ at: node.start, key: "network" });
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
        }
        break;
      case "Identifier":
      case "JSXIdentifier":
      case "JSXText":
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
          (keyName(node) ?? stringOf(child(node, "key"))) === "setup"
        ) {
          setup(node, child(node, "value"));
        }
        // `const { processes } = …`: the power to start programs, handed on.
        if (
          place.parent?.type === "ObjectPattern" &&
          keyName(node) === "processes"
        ) {
          uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
        } else if (
          place.parent?.type === "ObjectPattern" &&
          node.computed !== true &&
          stringField(child(node, "key"), "name") === "browser"
        ) {
          // `({ browser: b }) => b.open(u)`: the SDK's browser, by any name,
          // from a desktop that can have any name.
          uses.push({ at: node.start, key: "network" });
        } else if (
          place.parent?.type === "ObjectPattern" &&
          destructuresLoading(
            (node.computed === true
              ? stringOf(child(node, "key"))
              : stringField(child(node, "key"), "name")) ?? "",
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
/** Shared globals whose members are shared objects of their own. */
const NAMESPACES = new Set(["Intl", "WebAssembly"]);
/**
 * `process`'s `EventEmitter` methods, which return `process` itself, so a
 * name for their result is a name for `process`.
 */
const RETURNS_EMITTER = new Set([
  "addListener",
  "off",
  "on",
  "once",
  "prependListener",
  "prependOnceListener",
  "removeAllListeners",
  "removeListener",
  "setMaxListeners",
]);
/**
 * `process` members reviewed as reaching no capability, or read by a rule
 * of their own (`env`). Any other is `eval`. Electron's own (`type`,
 * `resourcesPath`, `parentPort`) are data or its message port.
 */
const PROCESS_MEMBERS = new Set([
  "abort",
  "arch",
  "argv",
  "argv0",
  "contextIsolated",
  "cpuUsage",
  "cwd",
  "emit",
  "emitWarning",
  "env",
  "execPath",
  "exit",
  "exitCode",
  "getegid",
  "geteuid",
  "getgid",
  "getuid",
  "hrtime",
  "isMainFrame",
  "kill",
  "listenerCount",
  "memoryUsage",
  "nextTick",
  "parentPort",
  "pid",
  "platform",
  "ppid",
  "resourcesPath",
  "send",
  "stderr",
  "stdin",
  "stdout",
  "title",
  "type",
  "uptime",
  "version",
  "versions",
]);
/** Well-known symbols that hand back the object they are read off. */
const SELF_SYMBOLS = new Set(["species"]);
const CONVERTERS = new Set(["Boolean", "Number", "String"]);
const MODULE_OBJECTS = new Set(["default", "posix", "promises", "win32"]);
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
  /**
   * Each `this` in a method of a class that extends nothing: its own plain
   * instance, never an element.
   */
  readonly instanceThis: ReadonlySet<Node>;
  /** Whether every use of the array `const` `name` only reads it. */
  readonly readOnly: (name: string) => boolean;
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
  const references = new Map<string, Reference[]>();
  const exported = new Set<string>();
  const functions = new Set<string>();
  const classNames = new Set<string>();
  const reassigned = new Set<string>();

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
    if (node.type === "AssignmentExpression") {
      for (const name of patternNames(unwrap(child(node, "left")))) {
        reassigned.add(name);
      }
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
      }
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
      exported.add(
        stringField(unwrap(child(node, "declaration")), "name") ?? "",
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
    ...localReferences(program, path),
    classes: new Set(
      [...classNames].filter((name) => bindings.get(name) === 1),
    ),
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
  const sloppy =
    !/\.m[jt]s$/u.test(path) &&
    !statements.some(isModuleSyntax) &&
    !strictBody(program);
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
  // At the top, `this` is a classic script's global object, but CommonJS
  // module's `exports`.
  walk(
    program,
    { key: "", parent: undefined },
    sloppy && path.endsWith(".js"),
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
