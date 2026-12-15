// Node's `module.registerHooks` for the app's main, which Bun lacks. VS Code
// imports it at start and registers resolve hooks with it: its extension
// host answers an ES module extension's `import … from "vscode"` that way.

import { readFile } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** What `require` resolves under, as Node gives a resolve hook. */
const REQUIRE_CONDITIONS = ["require", "node", "module-sync", "node-addons"];

/** What `import` resolves under, as Node gives a resolve hook. */
const IMPORT_CONDITIONS = ["node", "import", "module-sync", "node-addons"];

/**
 * Where an ES module's static `import`/`export … from` of a specifier may be,
 * by its text. Strings and comments match too: only specifiers that
 * `staticImports` finds count.
 */
export const IMPORT_FROM = /(\b(?:from|import)\s*)(["'])([^"'\n]+)\2/g;

/** The specifiers the ES module `text` imports statically; none if it doesn't parse. */
export const staticImports = (text: string): Set<string> => {
  try {
    return new Set(
      new Bun.Transpiler({ loader: "js" })
        .scanImports(text)
        .filter((entry) => entry.kind === "import-statement")
        .map((entry) => entry.path),
    );
  } catch {
    return new Set();
  }
};

/**
 * `url` as a string literal between `quote`s: every character but a few
 * plain ones as a `\u` escape, so the literal reads the same in a string, a
 * template or a comment the match was really in, and ends none of them.
 */
const literal = (url: string, quote: string) =>
  `${quote}${url.replace(
    /[^\w ,.:;=+%-]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  )}${quote}`;

/** A specifier naming a package (`vscode`), not a path or a URL. */
export const isBare = (specifier: string) =>
  !/^(?:\.{0,2}\/|[a-z][\w+.-]*:)/iu.test(specifier) && !isBuiltin(specifier);

/**
 * The modules the runtime answers itself, with `Bun.plugin` virtual modules
 * (run-app.ts, host-hand-offs.ts), as Electron has them built in. Bun's
 * resolver doesn't see those, so they're never a hook's to answer.
 */
const RUNTIME_MODULES = new Set([
  "@vscode/native-watchdog",
  "electron",
  "electron/main",
  "electron/utility",
  "original-fs",
]);

/**
 * Where an ES module's `import` of `specifier` from `parentURL` goes once
 * the registered resolve hooks have run: the URL they answer, when they
 * answer one other than Bun's own; else `undefined`.
 */
export type ImportResolver = {
  resolve: (specifier: string, parentURL: string) => string | undefined;
};

/** An import resolver that leaves every import to Bun, until hooks are registered. */
export const createImportResolver = (): ImportResolver => ({
  resolve: () => undefined,
});

/** Where the scripts that import `registerHooks` import `node:module` from instead. */
const WITH_HOOKS = "domicile:node-module";

/** The part of `node:module` that `require` resolves through. */
export type Resolver = {
  _resolveFilename: (
    request: string,
    parent: { readonly filename?: string | null } | undefined,
    isMain: boolean,
    options?: unknown,
  ) => string;
};

type ResolveContext = {
  readonly conditions: readonly string[];
  readonly importAttributes: Readonly<Record<string, string>>;
  readonly parentURL: string | undefined;
};

type Resolved = {
  readonly format?: string | undefined;
  readonly shortCircuit?: boolean | undefined;
  readonly url: string;
};

type NextResolve = (
  specifier: string,
  context?: Partial<ResolveContext>,
) => Resolved;

type Hooks = {
  readonly load?: unknown;
  readonly resolve?: (
    specifier: string,
    context: ResolveContext,
    nextResolve: NextResolve,
  ) => Resolved;
};

/**
 * `module.registerHooks` over `resolver`: a resolve hook runs for `require`,
 * `require.resolve` and `createRequire`, before the hooks registered earlier,
 * and through `imports` for an ES module's imports of a package Bun can't
 * find (see `registerModuleHooks`). The app's other imports don't pass
 * through it, which `warn` says. A load hook throws.
 */
export const createRegisterHooks =
  (
    resolver: Resolver,
    warn: (why: string) => void,
    imports: ImportResolver = createImportResolver(),
  ) =>
  (hooks: Hooks) => {
    if (hooks.load !== undefined) {
      throw new Error(
        "module.registerHooks load hooks don't run on Domicile's Electron",
      );
    }
    const resolve = hooks.resolve;
    if (resolve === undefined) {
      return { deregister: () => undefined };
    } else {
      warn(
        "module.registerHooks resolve hooks run for require, and for imports of packages Bun can't find: the app's other imports resolve as Bun resolves them",
      );
      const previousImport = imports.resolve;
      imports.resolve = (specifier, parent) => {
        const next: NextResolve = (nextSpecifier, context) => {
          const from = context?.parentURL ?? parent;
          const redirected = previousImport(nextSpecifier, from);
          return redirected === undefined
            ? bunResolved(nextSpecifier, from)
            : { url: redirected };
        };
        const { url } = resolve(
          specifier,
          {
            conditions: IMPORT_CONDITIONS,
            importAttributes: {},
            parentURL: parent,
          },
          next,
        );
        return url === bunResolvedUrl(specifier, parent) ? undefined : url;
      };
      const previous = resolver._resolveFilename;
      resolver._resolveFilename = (request, parent, isMain, options) => {
        const next: NextResolve = (specifier) =>
          toResolved(
            previous.call(resolver, specifier, parent, isMain, options),
          );
        return fromResolved(
          resolve(
            request,
            {
              conditions: REQUIRE_CONDITIONS,
              importAttributes: {},
              parentURL: parentURL(parent),
            },
            next,
          ),
        );
      };
      return {
        deregister: () => {
          resolver._resolveFilename = previous;
          imports.resolve = previousImport;
        },
      };
    }
  };

/**
 * Gives `files` `withHooks`, a copy of `node:module` with `registerHooks`,
 * which the caller (main.ts, utility-process-child.ts) makes: the host's
 * loader is handed on only there. Their imports of packages Bun can't find
 * go where `imports`, the hooks' answers, says. Bun won't let a plugin
 * replace a builtin,
 * so they import the copy instead. Only these
 * files are loaded through the plugin: Bun takes a script a plugin loads as
 * an ES module, which would empty a CommonJS one's exports. The plugin is
 * written out in the `Bun.plugin` call, so the gate's entry for it pins
 * what it loads.
 */
export const registerModuleHooks = (
  files: readonly string[],
  withHooks: {
    readonly registerHooks: ReturnType<typeof createRegisterHooks>;
  },
  imports: ImportResolver,
): void => {
  Bun.plugin({
    name: "node-module-hooks",
    setup: (build) => {
      build.module(WITH_HOOKS, () => ({
        exports: { ...withHooks, default: withHooks },
        loader: "object",
      }));
      // Only scripts, whatever the caller lists: a file loaded here runs as
      // JavaScript, so a `.txt` would run although nothing reads it as code.
      // Copied as plain strings first, so no object of the caller's answers
      // the check one way and the filter another.
      const scripts = Array.from(files, String).filter((file) =>
        /\.m?js$/.test(file),
      );
      if (scripts.length > 0) {
        build.onLoad(
          {
            filter: new RegExp(`^(?:${scripts.map(escapeRegExp).join("|")})$`),
          },
          async ({ path }) => ({
            contents: rewrittenImports(
              (await readFile(path, "utf8")).replace(
                /(from\s*)(["'])(?:node:)?module\2/g,
                `$1$2${WITH_HOOKS}$2`,
              ),
              path,
              imports,
            ),
            loader: "js",
          }),
        );
      }
    },
  });
};

/** Where Bun's own `import` of `specifier` from `parentURL` goes, as a hook sees it. */
const bunResolved = (specifier: string, parentURL: string): Resolved => {
  const path = Bun.resolveSync(specifier, dirname(fileURLToPath(parentURL)));
  return isBuiltin(path)
    ? {
        format: "builtin",
        url: path.startsWith("node:") ? path : `node:${path}`,
      }
    : { url: pathToFileURL(path).href };
};

/** Bun's own URL for that import, or `undefined` for one it can't find. */
const bunResolvedUrl = (specifier: string, parentURL: string) => {
  try {
    return bunResolved(specifier, parentURL).url;
  } catch {
    return undefined;
  }
};

/**
 * The ES module at `path`, its `text` with each import of a package that
 * `imports` sends elsewhere (a `data:` module VS Code makes for `vscode`)
 * naming that URL instead. Only `data:`, `file:` and `node:` URLs, which Bun
 * imports as written. A string or comment holding the same text as a real
 * import (`from "vscode"`) changes too, but stays valid. Packages Bun finds
 * are left to Bun.
 */
export const rewrittenImports = (
  text: string,
  path: string,
  imports: ImportResolver,
): string => {
  const parent = pathToFileURL(path).href;
  const answered = new Map<string, string | undefined>();
  const real =
    text.search(IMPORT_FROM) === -1 ? new Set() : staticImports(text);
  /** The URL to import `specifier` from instead, if any. */
  const answer = (specifier: string) => {
    if (
      !isBare(specifier) ||
      !real.has(specifier) ||
      RUNTIME_MODULES.has(specifier) ||
      bunResolvedUrl(specifier, parent) !== undefined
    ) {
      return undefined;
    }
    if (!answered.has(specifier)) {
      // A hook that throws fails the import with its error, as under Node.
      const url = imports.resolve(specifier, parent);
      answered.set(
        specifier,
        url !== undefined && /^(?:data|file|node):/u.test(url)
          ? url
          : undefined,
      );
    }
    return answered.get(specifier);
  };
  // By hand, not `replace`: a match left alone resumes one past its start,
  // so text before a real import on its line (`x("from",1);import…`) can't
  // swallow the import's opening quote.
  const pattern = new RegExp(IMPORT_FROM.source, "g");
  let rewritten = "";
  let copied = 0;
  for (
    let match = pattern.exec(text);
    match !== null;
    match = pattern.exec(text)
  ) {
    const [whole, lead = "", quote = "", specifier = ""] = match;
    const url = answer(specifier);
    if (url === undefined) {
      pattern.lastIndex = match.index + 1;
    } else {
      rewritten += `${text.slice(copied, match.index)}${lead}${literal(url, quote)}`;
      copied = match.index + whole.length;
    }
  }
  return rewritten + text.slice(copied);
};

/** A filename `require` resolved, as a hook sees it. */
const toResolved = (filename: string): Resolved =>
  isBuiltin(filename)
    ? {
        format: "builtin",
        url: filename.startsWith("node:") ? filename : `node:${filename}`,
      }
    : { format: "commonjs", url: pathToFileURL(filename).href };

/** What `require` loads for a hook's answer. */
const fromResolved = ({ url }: Resolved) => {
  if (url.startsWith("file:")) {
    return fileURLToPath(url);
  } else if (url.startsWith("node:") && !isBuiltin(url)) {
    // `node:original-fs`, which Bun knows only by its bare name.
    return url.slice("node:".length);
  } else {
    return url;
  }
};

/** The requiring module's URL, as a resolve hook's `parentURL`. */
const parentURL = (parent: Parameters<Resolver["_resolveFilename"]>[1]) =>
  parent?.filename === undefined || parent.filename === null
    ? undefined
    : pathToFileURL(parent.filename).href;

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
