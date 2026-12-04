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
import { parseSync } from "oxc-parser";

import type { Use } from "./use";
import { COMPUTED, collapsed } from "./use";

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
/**
 * The import attribute `type`s that load a file as data. Any other, such as
 * `ts` or `js`, runs the file as code whatever its name.
 */
const DATA_TYPES = new Set([
  "css",
  "file",
  "json",
  "jsonc",
  "json5",
  "text",
  "toml",
  "yaml",
]);

/** The key an import attribute or object property names, when written out. */
const keyName = (node: Node | undefined): string | undefined => {
  const key = child(node, "key");
  return node?.computed === true
    ? undefined
    : (stringField(key, "name") ?? stringField(key, "value"));
};

/**
 * Whether `attributes` (an import's `with { … }`) could load its file as
 * code: a `type` that isn't data, or one the reader can't pin.
 */
const attributesRunCode = (attributes: readonly (Node | undefined)[]) =>
  attributes.some((attribute) => {
    const name = keyName(attribute);
    const type = child(attribute, "value");
    return (
      name === undefined ||
      (name === "type" &&
        !(type?.type === "Literal" && DATA_TYPES.has(String(type.value))))
    );
  });

/**
 * Whether a dynamic import's `options` could load its file as code: anything
 * but `{ with: { type: "<data>" } }` written out.
 */
const optionsRunCode = (options: Node | undefined): boolean => {
  if (options === undefined) {
    return false;
  }
  if (options.type !== "ObjectExpression") {
    return true;
  }
  return children(options, "properties").some((property) => {
    const value = child(property, "value");
    return (
      property?.type !== "Property" ||
      keyName(property) !== "with" ||
      value?.type !== "ObjectExpression" ||
      attributesRunCode(children(value, "properties"))
    );
  });
};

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

/** Modules whose import starts programs. */
const CHILD_PROCESS = new Set(["child_process", "node:child_process"]);
/** Modules whose import runs code on another thread. */
const WORKER_THREADS = new Set(["worker_threads", "node:worker_threads"]);
/** Modules whose import reads the environment. */
const PROCESS = new Set(["process", "node:process"]);
/** Modules whose import reaches the network. */
const NETWORK_MODULES = new Set(
  ["net", "http", "https", "http2", "dgram", "tls", "undici", "ws"].flatMap(
    (name) => [name, `node:${name}`],
  ),
);
/** Globals that reach the network. */
const NETWORK_GLOBALS = new Set([
  "EventSource",
  "RTCPeerConnection",
  "WebSocket",
  "XMLHttpRequest",
  "fetch",
]);
/** What a global object is called. */
const GLOBAL_OBJECTS = new Set(["global", "globalThis", "self", "window"]);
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
  const { errors, program } = parseSync(path, text);
  const failure = errors[0];
  if ((failure !== undefined && !partial) || !isNode(program)) {
    throw new Error(
      `${path} doesn't parse, so the gate can't read what it uses: ${failure?.message ?? "no program"}`,
    );
  }
  const file = readFile(program);
  const uses: Use[] = [];
  const source = (node: Node) => collapsed(text.slice(node.start, node.end));

  /** Whether `name` is the global of that name here. */
  const global = (name: string) => !file.topLevel.has(name);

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
        return ["this"];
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
      (bare?.type === "MemberExpression" &&
        bare.computed !== true &&
        stringField(child(bare, "property"), "name") === "processes")
    );
  };

  /** The module and name an identifier was imported as, if it was. */
  const importOf = (node: Node | undefined) => {
    const bare = unwrap(node);
    const name =
      bare?.type === "Identifier" ? stringField(bare, "name") : undefined;
    return name === undefined ? undefined : file.imports.get(name);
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
    const named = (
      GLOBAL_OBJECTS.has(path[0] ?? "") && global(path[0] ?? "")
        ? path.slice(1)
        : path
    ).join(".");
    if ((named === "Bun.spawn" || named === "Bun.spawnSync") && global("Bun")) {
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
      named === "Reflect.get" &&
      global("Reflect") &&
      GLOBAL_OBJECTS.has(pathOf(first)?.join(".") ?? "")
    ) {
      uses.push({ at: node.start, entry: source(node), key: "globals" });
    } else if (named === "require" && global("require")) {
      const module = stringOf(first);
      if (module === undefined) {
        uses.push({ at: node.start, entry: source(node), key: "eval" });
      } else {
        imported(node, module);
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

  /** Uses an import of `module` at `node` makes. */
  const imported = (node: Node, module: string) => {
    if (NETWORK_MODULES.has(module)) {
      uses.push({ at: node.start, key: "network" });
    } else if (WORKER_THREADS.has(module)) {
      uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
    }
  };

  /** Uses an identifier in code (not a key, a type or a declaration) makes. */
  const reference = (node: Node, place: Place) => {
    const name = nameOf(node);
    if (file.counted.has(node)) {
      return;
    }
    if (NETWORK_GLOBALS.has(name) && global(name)) {
      uses.push({ at: node.start, key: "network" });
    } else if ((name === "eval" || name === "Function") && global(name)) {
      uses.push({
        at: node.start,
        entry: source(place.parent ?? node),
        key: "eval",
      });
    } else if (name === "processes" && !file.started.has(node)) {
      uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
    } else if (isEnvironment(node)) {
      for (const entry of variableOf(node, place)) {
        uses.push({ at: node.start, entry, key: "env" });
      }
    } else {
      const from = file.imports.get(name);
      if (
        from !== undefined &&
        CHILD_PROCESS.has(from.source) &&
        !global(name)
      ) {
        uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
      }
    }
  };

  /** Uses a member access makes. */
  const member = (node: Node, place: Place) => {
    const object = unwrap(child(node, "object"));
    const property = memberName(node);
    const root = pathOf(object)?.join(".") ?? "";
    if (isEnvironment(node)) {
      for (const entry of variableOf(node, place)) {
        uses.push({ at: node.start, entry, key: "env" });
      }
      file.counted.add(object);
    } else if (
      node.computed !== true &&
      property === "processes" &&
      !file.started.has(node)
    ) {
      uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
    } else if (
      node.computed === true &&
      GLOBAL_OBJECTS.has(root) &&
      global(root) &&
      property === undefined
    ) {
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
    } else if (property === "sendBeacon") {
      uses.push({ at: node.start, key: "network" });
    } else if (root === "Bun" && global("Bun")) {
      if (BUN_NETWORK.has(property ?? "")) {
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

  const visit = (node: Node, place: Place): void => {
    switch (node.type) {
      case "ImportDeclaration":
      case "ExportAllDeclaration":
      case "ExportNamedDeclaration": {
        const module = stringField(child(node, "source"), "value");
        if (attributesRunCode(children(node, "attributes"))) {
          // `import x from "./a.md" with { type: "ts" }`: runs any file as code.
          uses.push({ at: node.start, entry: source(node), key: "eval" });
        }
        if (
          module !== undefined &&
          node.importKind !== "type" &&
          node.exportKind !== "type"
        ) {
          imported(node, module);
        }
        break;
      }
      case "ImportExpression": {
        const module = stringOf(child(node, "source"));
        if (module === undefined || optionsRunCode(child(node, "options"))) {
          uses.push({ at: node.start, entry: source(node), key: "eval" });
        }
        if (module !== undefined) {
          imported(node, module);
        }
        break;
      }
      case "CallExpression":
      case "NewExpression":
        call(node);
        break;
      case "TaggedTemplateExpression":
        tagged(node);
        break;
      case "MemberExpression":
        member(node, place);
        break;
      case "Identifier":
        if (isReference(place)) {
          reference(node, place);
        }
        break;
      case "Property":
        // `const { processes } = …`: the power to start programs, handed on.
        if (
          place.parent?.type === "ObjectPattern" &&
          node.computed !== true &&
          stringField(child(node, "key"), "name") === "processes"
        ) {
          uses.push({ at: node.start, entry: COMPUTED, key: "programs" });
        }
        break;
      default:
        break;
    }
    walkChildren(node, place, visit);
  };

  visit(program, { key: "", parent: undefined });
  return uses;
};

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
    case "ImportSpecifier":
    case "ImportDefaultSpecifier":
    case "ImportNamespaceSpecifier":
    case "ExportSpecifier":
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
};

/** The facts about `program` the walk reads. */
const readFile = (program: Node): FileFacts => {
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
        if (local !== undefined) {
          topLevel.add(local);
          if (
            declaration.importKind !== "type" &&
            specifier?.importKind !== "type"
          ) {
            imports.set(local, {
              name: importedName(specifier),
              source: module,
            });
          }
        }
      }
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
    imports,
    readOnly: (name) =>
      !exported.has(name) &&
      (references.get(name) ?? []).every(
        ({ node, place: { key, parent } }) =>
          (parent?.type === "SpreadElement" && key === "argument") ||
          argvs.has(node),
      ),
    started: new Set(),
    topLevel,
  };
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
