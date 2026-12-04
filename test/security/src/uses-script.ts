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

import { parseSync } from "oxc-parser";

import type { Use } from "./use";
import { COMPUTED, collapsed, namesEnviron } from "./use";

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
  ...[
    "inspector",
    "inspector/promises",
    "module",
    "repl",
    "sqlite",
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
/** Modules whose import reads the environment. */
const PROCESS = new Set(["process", "node:process"]);
/** Modules whose import reaches the network. */
const NETWORK_MODULES = new Set(
  [
    "_http_agent",
    "_http_client",
    "_http_common",
    "_http_incoming",
    "_http_outgoing",
    "_http_server",
    "_tls_common",
    "_tls_wrap",
    "dgram",
    "dns",
    "dns/promises",
    "http",
    "http2",
    "https",
    "net",
    "tls",
    "undici",
    "ws",
  ].flatMap((name) => [name, `node:${name}`]),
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
  ...[
    "_stream_duplex",
    "_stream_passthrough",
    "_stream_readable",
    "_stream_transform",
    "_stream_wrap",
    "_stream_writable",
    "assert",
    "assert/strict",
    "async_hooks",
    "buffer",
    "console",
    "constants",
    "crypto",
    "diagnostics_channel",
    "domain",
    "events",
    "fs",
    "fs/promises",
    "os",
    "path",
    "path/posix",
    "path/win32",
    "perf_hooks",
    "punycode",
    "querystring",
    "readline",
    "readline/promises",
    "stream",
    "stream/consumers",
    "stream/promises",
    "stream/web",
    "string_decoder",
    "sys",
    "timers",
    "timers/promises",
    "trace_events",
    "tty",
    "url",
    "util",
    "util/types",
    "v8",
    "zlib",
  ].flatMap((name) => [name, `node:${name}`]),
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
/** What a global object is called. */
const GLOBAL_OBJECTS = new Set(["global", "globalThis", "self", "window"]);
/**
 * Whether `module` runs code no reader sees: one of `NATIVE`, a `.node`
 * addon, or any `bun:` module but `bun:test` (`bun:jsc` hands out the global
 * object and an inspector).
 */
const isNative = (module: string): boolean =>
  NATIVE.has(module) ||
  module.endsWith(".node") ||
  (module.startsWith("bun:") && module !== "bun:test");
/** The SDK's `processes` methods that start a program. */
const STARTS = new Set(["launch", "run", "spawn"]);
/** Bun's members that reach the network. */
const BUN_NETWORK = new Set(["connect", "listen", "serve", "udpSocket"]);

/**
 * Each use in the TS or JS `text` of the file at `path`. With `partial`, the
 * tree the parser recovers from text it reports errors in is read too.
 */
export const scriptUses = (
  path: string,
  text: string,
  { partial = false }: { readonly partial?: boolean } = {},
): Use[] => {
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
        key: "eval",
      }),
    ),
  );
  const source = (node: Node) => collapsed(text.slice(node.start, node.end));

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
    (path[0] !== name || !isLocal(rootOf(node)));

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
        { at, entry, key: "eval" },
      );
    } else if (name === "process") {
      uses.push(
        { at, entry: COMPUTED, key: "env" },
        { at, entry, key: "eval" },
      );
    } else {
      uses.push({ at, entry, key: "eval" });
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

  /** The program an argv `node` starts, or `{}`. */
  const programOf = (node: Node | undefined, depth = 0): string => {
    const first = elementsOf(node)?.[0];
    if (first?.type === "SpreadElement" && depth < 8) {
      return programOf(child(first, "argument"), depth + 1);
    }
    return stringOf(first) ?? COMPUTED;
  };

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
    if (imported !== undefined && PROCESS.has(imported.source)) {
      // `import { env }`, or `import process` then `process.env`.
      return imported.name === "env"
        ? rest.length === 0
        : rest.length === 1 && rest[0] === "env";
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

  /** The program a `child_process` function call starts. */
  const childProcessProgram = (name: string, argument: Node | undefined) => {
    if (["spawn", "spawnSync", "execFile", "execFileSync"].includes(name)) {
      return stringOf(argument) ?? COMPUTED;
    } else if (["exec", "execSync"].includes(name)) {
      const command = stringOf(argument);
      return command?.trim().split(/\s+/u)[0] || COMPUTED;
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
      isBuiltIn(first) &&
      !isPrototype(first)
    ) {
      // `Object.assign(require("node:fs/promises"), { readFile })`: a
      // write to what every file shares, by another name.
      uses.push({ at: node.start, entry: source(node), key: "eval" });
    }
    if (isPluginHook(hook)) {
      // A bundler plugin's hook: what it answers is loaded as code.
      uses.push({ at: node.start, entry: source(node), key: "eval" });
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
      const command =
        options?.type === "ObjectExpression"
          ? child(
              children(options, "properties").find(
                (property) =>
                  property?.type === "Property" &&
                  stringField(child(property, "key"), "name") === "cmd",
              ),
              "value",
            )
          : first;
      uses.push({ at: node.start, entry: programOf(command), key: "programs" });
    } else if (
      callee?.type === "MemberExpression" &&
      callee.computed !== true &&
      STARTS.has(stringField(child(callee, "property"), "name") ?? "") &&
      isProcesses(child(callee, "object"))
    ) {
      file.started.add(unwrap(child(callee, "object")));
      uses.push({ at: node.start, entry: programOf(first), key: "programs" });
    } else if ((named === "eval" || named === "Function") && global(named)) {
      uses.push({ at: node.start, entry: source(node), key: "eval" });
      file.counted.add(callee);
    } else if (
      callee?.type === "MemberExpression" &&
      stringField(child(callee, "property"), "name") === "executeJavaScript"
    ) {
      uses.push({ at: node.start, entry: source(node), key: "eval" });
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
    } else if (
      LOADERS.has(named) &&
      isGlobal(callee, path, named.split(".")[0] ?? "")
    ) {
      file.counted.add(callee);
      file.counted.add(unwrap(child(callee, "object")));
      const module = stringOf(first);
      if (module === undefined) {
        uses.push({ at: node.start, entry: source(node), key: "eval" });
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
        uses.push({
          at: node.start,
          entry: childProcessProgram(name ?? "", first),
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
    if (!PLAIN_SPECIFIER.test(module)) {
      // Code from a place no reader follows: a URL, data, or a file anywhere.
      uses.push({ at: node.start, entry: source(node), key: "eval" });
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
      uses.push({ at: node.start, entry: source(node), key: "eval" });
    } else if (!bound && CHILD_PROCESS.has(module)) {
      uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
    } else if (!bound && PROCESS.has(module)) {
      handedOn("process", node, { key: "", parent: undefined });
    } else if (!bound && module === "bun") {
      handedOn("Bun", node, { key: "", parent: undefined });
    } else if (isBuiltinModule(module) && !isClassified(module)) {
      // A built-in module no one has reviewed: refused until it is listed.
      uses.push({ at: node.start, entry: source(node), key: "eval" });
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
      uses.push({
        at: node.start,
        entry: source(call && place.parent !== undefined ? place.parent : node),
        key: "eval",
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
        key: "eval",
      });
    } else if (NETWORK_GLOBALS.has(name) && global(name)) {
      uses.push({ at: node.start, key: "network" });
    } else if ((name === "eval" || name === "Function") && global(name)) {
      uses.push({
        at: node.start,
        entry: source(place.parent ?? node),
        key: "eval",
      });
    } else if (name === "processes" && !file.started.has(node)) {
      uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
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
          key: "eval",
        });
      } else if (
        from?.source === "bun" &&
        (from.name === "plugin" || from.name === "build")
      ) {
        writtenOut(from.name, node, place);
        uses.push({
          at: node.start,
          entry: listedAs(node, place),
          key: "eval",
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
          key: "eval",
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
        uses.push({ at: node.start, entry: source(node), key: "eval" });
      }
    }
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
          key: "eval",
        });
      }
    } else if (
      !PROCESS_MEMBERS.has(name) &&
      !PROCESS_NATIVE.has(name) &&
      name !== "execve"
    ) {
      uses.push({ at: node.start, entry: source(node), key: "eval" });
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
      uses.push({ at: node.start, entry: source(node), key: "eval" });
    }
    if (
      property === "valueOf" ||
      (property === "species" && named === "Symbol" && global("Symbol"))
    ) {
      // `import.meta.valueOf()`, `Array[Symbol.species]`: the object itself,
      // under a name no rule follows.
      uses.push({ at: node.start, entry: source(node), key: "eval" });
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
      uses.push({ at: node.start, entry: source(node), key: "eval" });
    }
    if (
      isWritten(place) &&
      !isPrototype(object) &&
      (isBuiltIn(object) ||
        (isGlobalObject(object) && SHARED.has(property ?? "")))
    ) {
      // `JSON.parse = f`, `require("node:fs/promises").readFile = f`: what
      // every other file calls, changed.
      uses.push({
        at: node.start,
        entry: source(place.parent ?? node),
        key: "eval",
      });
    }
    if (isPrototype(object) && isWritten(place)) {
      // `Object.prototype.zz = …`: see `prototypeValue`.
      uses.push({ at: node.start, entry: source(node), key: "eval" });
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
    } else if (isGlobalObject(object) && isWritten(place) && !inert(place)) {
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
        uses.push({ at: node.start, entry: source(node), key: "eval" });
      }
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
      uses.push({ at: node.start, entry: source(node), key: "eval" });
    } else if (
      root === "import.meta" &&
      (property === "require" || property === undefined)
    ) {
      // `import.meta.require` other than called: a loader handed on.
      uses.push({ at: node.start, entry: source(node), key: "eval" });
    } else if (property === "caller") {
      // `f.caller`: in CommonJS, the module wrapper, whose `arguments[1]` is
      // `require`.
      uses.push({ at: node.start, entry: source(node), key: "eval" });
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
      uses.push({ at: node.start, entry: source(node), key: "eval" });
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
          key: "eval",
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
          key: "eval",
        });
      }
    } else if (
      (property === "eval" || property === "Function") &&
      GLOBAL_OBJECTS.has(root) &&
      global(root) &&
      !(place.parent?.type === "CallExpression" && place.key === "callee")
    ) {
      uses.push({ at: node.start, entry: source(node), key: "eval" });
    }
  };

  /** Uses a `Bun.$` or imported `$` template makes. */
  const tagged = (node: Node) => {
    const tag = unwrap(child(node, "tag"));
    const path = pathOf(tag)?.join(".");
    const from = importOf(tag);
    if (
      (path === "Bun.$" && global("Bun")) ||
      (from !== undefined && from.source === "bun" && from.name === "$")
    ) {
      const quasi = child(node, "quasi");
      const leading = (cooked(children(quasi, "quasis")[0]) ?? "").trimStart();
      const word = leading.split(/\s/u)[0] ?? "";
      // Pinned when the first word ends before anything interpolated.
      const pinned =
        word !== "" &&
        (leading.length > word.length ||
          children(quasi, "expressions").length === 0);
      uses.push({
        at: node.start,
        entry: pinned ? word : COMPUTED,
        key: "programs",
      });
      file.counted.add(tag);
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
      uses.push({ at: node.start, entry: source(node), key: "eval" });
    }
  };

  /**
   * A bundler plugin's `setup`: what it does with `build` runs as the
   * bundle's code (`build.module`, `build.config.footer`), so the whole
   * function is the entry. `build` may only call its own methods there, each
   * with its callback written out; anything else hands it on.
   */
  const setup = (node: Node, value: Node | undefined) => {
    uses.push({ at: node.start, entry: source(node), key: "eval" });
    const fn = unwrap(value);
    if (
      fn?.type !== "ArrowFunctionExpression" &&
      fn?.type !== "FunctionExpression"
    ) {
      return;
    }
    const [param] = children(fn, "params");
    if (param !== undefined && param.type !== "Identifier") {
      uses.push({ at: param.start, entry: source(param), key: "eval" });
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
        ? !bound.has(name) && SHARED.has(name)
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
        key: "eval",
      });
    } else if (
      (shared || isModuleObject(node)) &&
      handsOn(node, place, shared)
    ) {
      uses.push({
        at: node.start,
        entry: source(place.parent ?? node),
        key: "eval",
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
      isWritten(place)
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
        key: "eval",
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
      uses.push({ at: node.start, entry: source(parent ?? node), key: "eval" });
    } else if (callback !== undefined && !written) {
      // `build.onLoad(filter, load)`: `load` is defined elsewhere.
      uses.push({ at: node.start, entry: source(callback), key: "eval" });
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
            // `bun` handed on whole is `eval` already.
            !uses.some((use) => use.at === node.start && use.key === "eval") &&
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
            uses.push({ at: node.start, entry: source(node), key: "eval" });
          }
        }
        if (!attributesReadData(children(node, "attributes"))) {
          uses.push({ at: node.start, entry: source(node), key: "eval" });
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
          uses.push({ at: node.start, entry: source(node), key: "eval" });
        } else {
          imported(node, module, false);
          if (
            place.parent?.type === "ExportNamedDeclaration" &&
            isBuiltinModule(module)
          ) {
            // `export import fsp = require("node:fs/promises")`: the module
            // handed on to whichever file imports this one.
            uses.push({ at: node.start, entry: source(node), key: "eval" });
          }
        }
        break;
      }
      case "ImportExpression": {
        const module = stringOf(child(node, "source"));
        if (module === undefined || !optionsReadData(child(node, "options"))) {
          uses.push({ at: node.start, entry: source(node), key: "eval" });
        }
        if (module !== undefined) {
          imported(node, module, false);
        }
        break;
      }
      case "CallExpression":
      case "NewExpression":
        call(node);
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
          uses.push({ at: node.start, entry: source(node), key: "eval" });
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
            key: "eval",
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
      case "TaggedTemplateExpression":
        tagged(node);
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
      case "MemberExpression":
        objects.add(unwrap(child(node, "object")));
        member(node, place);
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
            key: "eval",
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
        }
        if (
          node.type === "Identifier" &&
          isWritten(place) &&
          !bound.has(nameOf(node)) &&
          !file.imports.has(nameOf(node)) &&
          SHARED.has(nameOf(node))
        ) {
          // `RegExp = class {}`: a global replaced, in a sloppy file.
          uses.push({
            at: node.start,
            entry: source(place.parent ?? node),
            key: "eval",
          });
        }
        if (
          (node.type === "JSXText"
            ? holdsSpelling(decodeEntities(stringField(node, "value") ?? ""))
            : spellsTrap(nameOf(node))) &&
          !isConstructorKey(place) &&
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
            key: "eval",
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
          isPluginHook(keyName(node))
        ) {
          // `const { onLoad } = build`: a hook taken off its object, so no
          // call of it is read.
          uses.push({ at: node.start, entry: source(node), key: "eval" });
        } else if (
          place.parent?.type === "ObjectPattern" &&
          (spellsTrap(keyName(node) ?? "") ||
            (node.computed === true &&
              spellsTrap(stringOf(child(node, "key")) ?? "")))
        ) {
          // `const { constructor: F } = fn`: `Function`, which runs a string.
          // `const { prototype: p } = Object` likewise hands on a prototype.
          uses.push({ at: node.start, entry: source(node), key: "eval" });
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
 * Whether a node at `place` is written, not read: an assignment's target, an
 * update, a `delete`, or a target in a destructuring or a `for` head.
 */
const isWritten = ({ grand, key, parent }: Place): boolean => {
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
  /** Whether every use of the array `const` `name` only reads it. */
  readonly readOnly: (name: string) => boolean;
  /** Nodes already counted, which the walk passes over. */
  readonly counted: Set<Node | undefined>;
  /** `processes` nodes a start was called on: counted there. */
  readonly started: Set<Node | undefined>;
  /** Identifiers in code that name a binding of the file, in any scope. */
  readonly locals: ReadonlySet<Node>;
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
  const references = new Map<string, { node: Node; place: Place }[]>();
  // Argvs handed to a start, which only read their array.
  const argvs = new Set<Node | undefined>();
  const exported = new Set<string>();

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
    } else if (node.type === "CallExpression") {
      const callee = unwrap(child(node, "callee"));
      const property = stringField(child(callee, "property"), "name") ?? "";
      const object = unwrap(child(callee, "object"));
      const first = unwrap(children(node, "arguments")[0]);
      if (
        callee?.type === "MemberExpression" &&
        ((STARTS.has(property) &&
          (stringField(object, "name") === "processes" ||
            stringField(child(object, "property"), "name") === "processes")) ||
          ((property === "spawn" || property === "spawnSync") &&
            stringField(object, "name") === "Bun"))
      ) {
        argvs.add(first);
        argvs.add(
          unwrap(
            child(
              children(first, "properties").find(
                (option) => stringField(child(option, "key"), "name") === "cmd",
              ),
              "value",
            ),
          ),
        );
      }
    } else if (node.type === "ExportSpecifier") {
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

  return {
    constant: (name) =>
      bindings.get(name) === 1 ? constants.get(name) : undefined,
    counted: new Set(),
    globalThis: globalThisReferences(program, path),
    imports,
    locals: localReferences(program),
    readOnly: (name) =>
      !exported.has(name) &&
      (references.get(name) ?? []).every(
        ({ node, place: { key, parent } }) =>
          (parent?.type === "SpreadElement" && key === "argument") ||
          argvs.has(node),
      ),
    started: new Set(),
    topLevel,
    wrapperArguments: wrapperArguments(program),
  };
};

/** Nodes that start a scope of their own for `let`, `const` and `class`. */
const BLOCKS = new Set(["BlockStatement", "StaticBlock", "SwitchStatement"]);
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
const localReferences = (program: Node): Set<Node> => {
  const locals = new Set<Node>();
  const walk = (node: Node, place: Place, scopes: readonly Set<string>[]) => {
    let inner = scopes;
    if (node.type === "Program" || FUNCTIONS.has(node.type)) {
      const names = new Set<string>([
        ...children(node, "params").flatMap(patternNames),
        ...hoisted(node.type === "Program" ? node : child(node, "body")),
        ...lexical(
          children(
            node.type === "Program" ? node : child(node, "body"),
            "body",
          ),
        ),
      ]);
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
        const own = stringField(child(node, "id"), "name");
        if (own !== undefined) {
          names.add(own);
        }
      }
      inner = [...scopes, names];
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
      isReference(place) &&
      scopes.some((scope) => scope.has(nameOf(node)))
    ) {
      locals.add(node);
    }
    walkChildren(node, place, (next, nextPlace) =>
      walk(next, nextPlace, inner),
    );
  };
  walk(program, { key: "", parent: undefined }, []);
  return locals;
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
      declaration?.type === "TSEnumDeclaration"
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
    default:
      return [];
  }
};

/** Calls `visit` on each child of `node` that holds code, not only types. */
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
