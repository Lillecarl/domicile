// Compiles one module of a Bun process for a compartment: TypeScript to
// JavaScript, then to the record SES runs (a precompiled ES module record, or
// a CommonJS module's wrapper function). Runs at build time, so Babel and the
// TypeScript compiler stay off the process's startup.

import { basename, dirname } from "node:path";

import { parse } from "@babel/parser";
import { CjsModuleSource, ModuleSource } from "@endo/module-source";

import { DATA_EXTENSIONS, parseData } from "./data.ts";
import { defuse, refusedBySes } from "./defuse.ts";
import type { CompiledModule } from "./graph.ts";
import { esmRecord } from "./graph-schema.ts";
import type { SyntaxNode } from "./syntax.ts";
import { nodesUnder, positionOf } from "./syntax.ts";

/** A `package.json`'s `type`: how its `.js` files load. */
export type PackageType = "commonjs" | "module";

/**
 * Compiles the module at `path` with text `text`, in a package of type
 * `packageType`. Throws for a module a compartment can't run: one with
 * top-level await or a direct `eval`.
 */
export const compileModule = (
  path: string,
  text: string,
  packageType: PackageType,
): CompiledModule => {
  const extension = path.slice(path.lastIndexOf("."));
  if (extension === ".node") {
    return { kind: "addon" };
  } else if (DATA_EXTENSIONS.has(extension)) {
    return { kind: "json", value: parseData(extension, text) };
  } else if (SCRIPTS.has(extension)) {
    refuseImportAttributes(path, extension, text);
    return compileScript(
      path,
      withoutPrologue(path, text, toJavaScript(extension, text)),
      extension,
      packageType,
    );
  } else {
    throw new Error(
      `${path}: a ${extension} file is neither code the sandbox runs (no JSX yet) nor data it knows`,
    );
  }
};

/** The extensions Bun runs as code. */
const SCRIPTS = new Set([".cjs", ".cts", ".js", ".mjs", ".mts", ".ts"]);

/** Leaves `process.env.NODE_ENV` for run time, where Bun reads it, rather than Bun's transpiler fixing it. */
const DEFINE = { "process.env.NODE_ENV": "process.env.NODE_ENV" };

/** Bun's transpiler for each script extension, as Bun runs it at load. */
const TRANSPILERS = Object.fromEntries(
  (["js", "ts"] as const).map((loader) => [
    loader,
    new Bun.Transpiler({
      define: DEFINE,
      loader,
      target: "bun",
      trimUnusedImports: false,
    }),
  ]),
);

/** The loader Bun runs each script extension with. */
const LOADERS: Record<string, string> = {
  ".cjs": "js",
  ".cts": "ts",
  ".js": "js",
  ".mjs": "js",
  ".mts": "ts",
  ".ts": "ts",
};

/** `text` as JavaScript, as Bun's transpiler makes it. */
const toJavaScript = (extension: string, text: string): string => {
  const transpiler = TRANSPILERS[LOADERS[extension] ?? ""];
  if (transpiler === undefined) {
    throw new Error(`sandbox: no transpiler for ${extension}`);
  } else {
    return transpiler.transformSync(text);
  }
};

/**
 * The lines Bun's transpiler starts a module with when it uses `require`,
 * `__dirname` or `__filename`: `require` from `import.meta`, and, since it
 * doesn't know the file, an empty `__dirname` and a stand-in `__filename`.
 */
const PROLOGUE =
  /^(?:var \{require\}=import\.meta;)?(?:var (?:__dirname = ""(?:, )?)?(?:__filename = "input\.[jt]s")?;\n)?/;

/** Text the transpiler's prologue holds, which a module may not write itself, so the prologue is always the transpiler's. */
const LIKE_PROLOGUE =
  /__dirname\s*=\s*["'`]["'`]|__filename\s*=\s*["'`]input\./;

/**
 * `javaScript` with the name the transpiler gives an anonymous default export,
 * `input_default` since it doesn't know the file, as Bun names it: after the
 * file (`d3.mjs`, `d3_default`).
 */
const withDefaultName = (path: string, text: string, javaScript: string) => {
  if (!javaScript.includes(STAND_IN_DEFAULT)) {
    return javaScript;
  } else if (text.includes(STAND_IN_DEFAULT)) {
    throw new Error(
      `${path}: names ${STAND_IN_DEFAULT}, as Bun's transpiler names a default export it doesn't know the file of: use another name`,
    );
  } else {
    // Bun names an index file's after its directory.
    const stem = basename(path).replace(/\.[^.]*$/, "");
    const file = stem === "index" ? basename(dirname(path)) : stem;
    const name = `${/^[0-9]/.test(file) ? "_" : ""}${file.replace(/[^\w$]/g, "_")}_default`;
    return javaScript.replaceAll(STAND_IN_DEFAULT, name);
  }
};

const STAND_IN_DEFAULT = "input_default";

/** Bun's transpiled `javaScript` without the prologue its transpiler wrote. */
const withoutPrologue = (path: string, text: string, javaScript: string) => {
  if (LIKE_PROLOGUE.test(text)) {
    throw new Error(
      `${path}: sets __dirname to "" or __filename to "input.…", as Bun's transpiler does in its stand-in: set them some other way`,
    );
  } else {
    const rest = withDefaultName(path, text, javaScript.replace(PROLOGUE, ""));
    if (LIKE_PROLOGUE.test(rest)) {
      throw new Error(
        `${path}: Bun's transpiler wrote a stand-in __dirname or __filename the sandbox didn't replace`,
      );
    } else {
      return rest;
    }
  }
};

/**
 * `program`'s ES module code `javaScript` with what Bun gives each ES module:
 * `require`, `__dirname` and `__filename`, each it uses.
 */
const withBunModuleScope = (
  javaScript: string,
  program: SyntaxNode,
): string => {
  const declared = topLevelBindings(program);
  const used = new Set(
    [...freeNames(program, BUN_MODULE_SCOPE)].filter(
      (name) => !declared.has(name),
    ),
  );
  return used.size === 0
    ? javaScript
    : `var ${[...used].map((name) => `${name} = import.meta.${BUN_MODULE_SCOPE[name]}`).join(", ")};${javaScript}`;
};

/** The names `program` binds at its top level, which Bun leaves as they are. */
const topLevelBindings = (program: SyntaxNode): Set<string> => {
  const statements: readonly SyntaxNode[] = Array.isArray(program.body)
    ? program.body
    : [];
  const declared = (node: SyntaxNode | null | undefined): SyntaxNode[] => {
    switch (node?.type) {
      case "VariableDeclaration":
        return (node.declarations ?? []).flatMap((declarator) =>
          declarator.id ? nodesUnder(declarator.id) : [],
        );
      case "FunctionDeclaration":
      case "ClassDeclaration":
        return node.id ? [node.id] : [];
      case "ImportDeclaration":
        return (node.specifiers ?? []).flatMap((specifier) =>
          specifier.local ? [specifier.local] : [],
        );
      case "ExportNamedDeclaration":
      case "ExportDefaultDeclaration":
        return declared(node.declaration);
      default:
        return [];
    }
  };
  return new Set(
    statements
      .flatMap(declared)
      .flatMap((node) =>
        node.type === "Identifier" && typeof node.name === "string"
          ? [node.name]
          : [],
      ),
  );
};

/** `javaScript` and its program, parsed as an ES module. */
const parsedModule = (javaScript: string): [string, SyntaxNode] => [
  javaScript,
  parse(javaScript, { sourceType: "module" }).program,
];

/**
 * `javaScript` with each anonymous class or function a top-level variable is
 * set to given that variable's name for good, as `{ X: class {} }.X`: SES
 * renames a module's exported variables, so the name the language would infer
 * from the variable's would be SES's.
 */
const withNamesKept = (javaScript: string): string => {
  const [, program] = parsedModule(javaScript);
  const statements: readonly SyntaxNode[] = Array.isArray(program.body)
    ? program.body
    : [];
  const edits = statements
    .map((statement) =>
      statement.type === "ExportNamedDeclaration"
        ? statement.declaration
        : statement,
    )
    .flatMap((statement) =>
      statement?.type === "VariableDeclaration"
        ? (statement.declarations ?? [])
        : [],
    )
    .flatMap((declarator) => {
      const { id, init } = declarator;
      return id?.type === "Identifier" &&
        typeof id.name === "string" &&
        id.name !== "__proto__" &&
        init !== undefined &&
        init !== null &&
        ANONYMOUS.has(init.type) &&
        (init.id === undefined || init.id === null)
        ? [
            { at: positionOf(init.end), text: ` }.${id.name}` },
            { at: positionOf(init.start), text: `{ ${id.name}: ` },
          ]
        : [];
    })
    .toSorted((a, b) => b.at - a.at);
  return edits.reduce(
    (text, edit) =>
      `${text.slice(0, edit.at)}${edit.text}${text.slice(edit.at)}`,
    javaScript,
  );
};

/** What a variable set to it would lend its name to. */
const ANONYMOUS = new Set([
  "ArrowFunctionExpression",
  "ClassExpression",
  "FunctionExpression",
]);

/** What Bun gives an ES module, by its `import.meta` member. */
const BUN_MODULE_SCOPE: Record<string, string> = {
  __dirname: "dirname",
  __filename: "filename",
  require: "require",
};

/** Each of `names`' keys `program` reads as a variable, not as a member or key. */
const freeNames = (
  program: SyntaxNode,
  names: Record<string, unknown>,
): Set<string> => {
  const nodes = nodesUnder(program);
  const named = new Set(
    nodes.flatMap((node) =>
      (node.type === "MemberExpression" ||
        node.type === "OptionalMemberExpression") &&
      node.computed !== true
        ? [node.property]
        : (node.type === "ObjectProperty" || node.type === "ObjectMethod") &&
            node.computed !== true
          ? [node.key]
          : [],
    ),
  );
  return new Set(
    nodes.flatMap((node) =>
      node.type === "Identifier" &&
      typeof node.name === "string" &&
      Object.hasOwn(names, node.name) &&
      !named.has(node)
        ? [node.name]
        : [],
    ),
  );
};

const compileScript = (
  path: string,
  transpiled: string,
  extension: string,
  packageType: PackageType,
): CompiledModule => {
  const commonJs = isCommonJs(transpiled, extension, packageType);
  const javaScript = commonJs
    ? transpiled
    : withBunModuleScope(...parsedModule(withNamesKept(transpiled)));
  const sourceType = commonJs ? "script" : "module";
  const code = defused(path, javaScript, sourceType);
  const program = parse(code, {
    allowReturnOutsideFunction: true,
    sourceType,
  }).program;
  const dynamic = dynamicImports(program);
  if (!commonJs && hasTopLevelAwait(program)) {
    throw new Error(
      `${path}: top-level await, which a compartment can't run: await in a function instead`,
    );
  } else if (commonJs) {
    const source = new CjsModuleSource(code, { sourceUrl: path });
    return checked(path, source.cjsFunctor, {
      dynamic,
      exports: source.exports,
      functor: source.cjsFunctor,
      imports: source.imports,
      kind: "cjs",
      reexports: source.reexports,
    });
  } else {
    const source = new ModuleSource(code, { sourceUrl: path });
    const record = esmRecord.parse(JSON.parse(JSON.stringify(source)));
    return checked(path, record.__syncModuleProgram__, {
      dynamic,
      kind: "esm",
      named: namedImports(program),
      record,
    });
  }
};

/** `defuse`, naming `path` in what it throws. */
const defused = (
  path: string,
  javaScript: string,
  sourceType: "module" | "script",
) => {
  try {
    return defuse(javaScript, sourceType);
  } catch (error) {
    throw new Error(
      `${path}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
};

/**
 * Whether a script is CommonJS, as Bun decides when it loads it: a `.cjs` or
 * `.cts` file, else one with no module syntax that uses `module`, `exports`
 * or a top-level `this`, or is a `.js` file in a CommonJS package.
 */
const isCommonJs = (
  javaScript: string,
  extension: string,
  packageType: PackageType,
) => {
  if (extension === ".cjs" || extension === ".cts") {
    return true;
  } else if (hasModuleSyntax(javaScript)) {
    return false;
  } else {
    const program = scriptProgram(javaScript);
    return (
      program !== undefined &&
      (freeNames(program, COMMONJS_SCOPE).size > 0 ||
        nodesUnder(program, bindsThis).some(
          (node) => node.type === "ThisExpression",
        ) ||
        (extension === ".js" && packageType === "commonjs"))
    );
  }
};

/** The names only a CommonJS module has. */
const COMMONJS_SCOPE = { exports: true, module: true };

/** `javaScript` parsed as a script, unless only a module parses it (`import.meta`). */
const scriptProgram = (javaScript: string): SyntaxNode | undefined => {
  try {
    return parse(javaScript, {
      allowReturnOutsideFunction: true,
      sourceType: "script",
    }).program;
  } catch {
    return undefined;
  }
};

/** Whether `node` gives `this` its own value: a function other than an arrow's, or a class. */
const bindsThis = (node: SyntaxNode) =>
  node.type !== "ArrowFunctionExpression" &&
  (FUNCTIONS.has(node.type) ||
    node.type === "ClassBody" ||
    node.type === "StaticBlock");

const SCANNER = new Bun.Transpiler({ loader: "js" });

/** Whether a script imports or exports as an ES module does. */
const hasModuleSyntax = (javaScript: string) => {
  const { exports, imports } = SCANNER.scan(javaScript);
  return (
    exports.length > 0 ||
    imports.some((entry) => entry.kind === "import-statement")
  );
};

/** `compiled`, unless SES would refuse its program `program`. */
const checked = (
  path: string,
  program: string,
  compiled: CompiledModule,
): CompiledModule => {
  if (refusedBySes(program)) {
    throw new Error(
      `${path}: SES refuses its code (a direct eval, or an import expression it can't read), so a compartment can't run it`,
    );
  } else {
    return compiled;
  }
};

const isFunction = (node: SyntaxNode) => FUNCTIONS.has(node.type);

const FUNCTIONS = new Set([
  "ArrowFunctionExpression",
  "ClassMethod",
  "ClassPrivateMethod",
  "FunctionDeclaration",
  "FunctionExpression",
  "ObjectMethod",
]);

const hasTopLevelAwait = (program: SyntaxNode) =>
  nodesUnder(program, isFunction).some(
    (node) =>
      node.type === "AwaitExpression" ||
      (node.type === "ForOfStatement" && node.await === true),
  );

/**
 * Throws if the module at `path` imports with attributes, read from its own
 * text, since Bun's transpiler drops some (`export * from … with`).
 */
const refuseImportAttributes = (
  path: string,
  extension: string,
  text: string,
) => {
  const typeScript = [".cts", ".mts", ".ts", ".tsx"].includes(extension);
  const program = parse(text, {
    allowReturnOutsideFunction: true,
    errorRecovery: false,
    plugins: [
      ...(typeScript ? (["typescript"] as const) : []),
      ...(extension === ".tsx" || extension === ".jsx"
        ? (["jsx"] as const)
        : []),
    ],
    sourceType: "unambiguous",
  }).program;
  if (hasImportAttributes(program)) {
    throw new Error(
      `${path}: an import with attributes, whose loader the sandbox doesn't follow: drop the attributes`,
    );
  }
};

/**
 * Whether the module imports with attributes (`with { type: "text" }`), which
 * change how Bun loads a file: a script loaded as text here would run as code.
 */
const hasImportAttributes = (program: SyntaxNode) =>
  nodesUnder(program).some(
    (node) =>
      ((node.attributes?.length ?? 0) > 0 && !importsJson(node)) ||
      (node.type === "CallExpression" &&
        node.callee?.type === "Import" &&
        (node.arguments?.length ?? 0) > 1),
  );

/**
 * Whether `node` imports a JSON file with Node's one attribute,
 * `{ type: "json" }`: data, loaded as the sandbox loads any.
 */
const importsJson = (node: SyntaxNode) => {
  const [attribute, ...rest] = node.attributes ?? [];
  const key = attribute?.key;
  const value = attribute?.value as SyntaxNode | undefined;
  return (
    rest.length === 0 &&
    typeof node.source?.value === "string" &&
    node.source.value.endsWith(".json") &&
    (key?.name ?? key?.value) === "type" &&
    value?.type === "StringLiteral" &&
    value.value === "json"
  );
};

/**
 * The specifiers each module loads when it runs, written as a string: by
 * `import("…")`, or by a `require` that `createRequire` made, as a bundle's
 * shim for one does (`const require = createRequire(import.meta.url)`), so
 * what it loads is in the graph, in its compartment.
 */
const dynamicImports = (program: SyntaxNode): string[] => {
  const nodes = nodesUnder(program);
  const isCreateRequire = (node: SyntaxNode | null | undefined) =>
    node?.type === "CallExpression" &&
    ((node.callee?.type === "Identifier" &&
      node.callee.name === "createRequire") ||
      (node.callee?.type === "MemberExpression" &&
        node.callee.computed !== true &&
        node.callee.property?.type === "Identifier" &&
        node.callee.property.name === "createRequire"));
  const requires = new Set(
    nodes.flatMap((node) => {
      if (
        node.type === "VariableDeclarator" &&
        node.id?.type === "Identifier" &&
        isCreateRequire(node.init)
      ) {
        return [node.id.name];
      } else if (
        node.type === "AssignmentExpression" &&
        node.left?.type === "Identifier" &&
        isCreateRequire(node.right)
      ) {
        return [node.left.name];
      } else {
        return [];
      }
    }),
  );
  return nodes.flatMap((node) => {
    const specifier = node.arguments?.[0];
    return node.type === "CallExpression" &&
      (node.callee?.type === "Import" ||
        (node.callee?.type === "Identifier" &&
          requires.has(node.callee.name ?? ""))) &&
      specifier?.type === "StringLiteral" &&
      typeof specifier.value === "string"
      ? [specifier.value]
      : [];
  });
};

/** The names a module imports from each specifier, by `import { … }`, `export { … } from` and a namespace's members. */
const namedImports = (program: SyntaxNode): Record<string, string[]> => {
  const nodes = nodesUnder(program);
  return Object.fromEntries(
    nodes.flatMap((node) => {
      const specifier = node.source?.value;
      return typeof specifier === "string" &&
        (node.type === "ImportDeclaration" ||
          node.type === "ExportNamedDeclaration" ||
          node.type === "ExportAllDeclaration")
        ? [[specifier, importedNames(node, nodes)]]
        : [];
    }),
  );
};

const importedNames = (
  declaration: SyntaxNode,
  nodes: readonly SyntaxNode[],
): string[] =>
  (declaration.specifiers ?? []).flatMap((specifier) => {
    switch (specifier.type) {
      case "ImportSpecifier":
        return [nameOf(specifier.imported)];
      case "ExportSpecifier":
        return [nameOf(specifier.local)];
      case "ImportNamespaceSpecifier":
        return membersOf(nameOf(specifier.local), nodes);
      default:
        return [];
    }
  });

/** Stands for a namespace used whole: handed on, spread or read by a computed key. */
export const WHOLE_NAMESPACE = "*";

/**
 * The members read by name off the namespace binding `name`, and
 * `WHOLE_NAMESPACE` if it is used any other way.
 */
const membersOf = (name: string, nodes: readonly SyntaxNode[]): string[] => {
  const members = nodes.flatMap((node) =>
    node.type === "MemberExpression" &&
    node.computed !== true &&
    node.object?.type === "Identifier" &&
    node.object.name === name
      ? [nameOf(node.property)]
      : [],
  );
  const uses = nodes.filter(
    (node) => node.type === "Identifier" && node.name === name,
  ).length;
  // One use is the import's own binding.
  return [
    ...new Set([
      ...members,
      ...(uses > members.length + 1 ? [WHOLE_NAMESPACE] : []),
    ]),
  ];
};

/** An identifier's name, or a string literal's value where a name can be one. */
const nameOf = (node: SyntaxNode | undefined): string => {
  if (node?.type === "Identifier" && node.name !== undefined) {
    return node.name;
  } else if (node?.type === "StringLiteral" && typeof node.value === "string") {
    return node.value;
  } else {
    throw new Error(`sandbox: a name that is a ${node?.type ?? "nothing"}`);
  }
};
