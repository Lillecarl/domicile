// Node's `module.registerHooks` for the app's main, which Bun lacks. VS Code
// imports it at start and registers resolve hooks with it: its extension
// host answers an ES module extension's `import … from "vscode"` that way.

import {
  access,
  readdir,
  readFile,
  realpath,
  stat,
  writeFile,
} from "node:fs/promises";
import { isBuiltin } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";

/** What `require` resolves under, as Node gives a resolve hook. */
const REQUIRE_CONDITIONS = ["require", "node", "module-sync", "node-addons"];

/** What `import` resolves under, as Node gives a resolve hook. */
const IMPORT_CONDITIONS = ["node", "import", "module-sync", "node-addons"];

/**
 * Where an ES module's static `import`/`export … from` of a specifier may be,
 * by its text. Strings and comments match too: only specifiers that
 * `staticImports` finds count.
 */
const IMPORT_FROM = /(\b(?:from|import)\s*)(["'])([^"'\n]+)\2/g;

/** The specifiers the ES module `text` imports statically; none if it doesn't parse. */
const staticImports = (text: string): Set<string> => {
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
const isBare = (specifier: string) =>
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

/** An ES import from `node:module`, by name, default or namespace. */
const IMPORTS_MODULE = /\bfrom\s*["'](?:node:)?module["']/;

/**
 * Whether `text` imports `node:module` and names `registerHooks`: as
 * `import { registerHooks } from "node:module"`, or as VS Code's extension
 * host does, `import m from "node:module"` then `m.registerHooks(…)`.
 */
const importsHooks = (text: string) =>
  IMPORTS_MODULE.test(text) && /\bregisterHooks\b/.test(text);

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

/** Where those scripts import `node:module` from instead. */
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
 * The real paths of the scripts under `mirror` that import `registerHooks`
 * from `node:module`, or are ES modules importing a package Bun can't find
 * (a hook's to answer), following the mirror's links into the install. Kept
 * beside the mirror, which a changed app doesn't reuse.
 */
export const filesImportingHooks = async (
  mirror: string,
): Promise<string[]> => {
  // Named anew when what's listed changes: a list kept by an older host
  // lacks the scripts it didn't look for.
  const kept = join(dirname(mirror), "module-hooks-and-missing-imports.json");
  if (await exists(kept)) {
    return z.array(z.string()).parse(JSON.parse(await readFile(kept, "utf8")));
  } else {
    const found = await scan(mirror);
    await writeFile(kept, JSON.stringify(found));
    return found;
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

/** Every script in the directories `mirror` holds or links to that imports the hooks. */
const scan = async (mirror: string) => {
  const roots = await Promise.all(
    (await readdir(mirror)).map((name) => realpath(join(mirror, name))),
  );
  const found = await Promise.all(roots.map(scanDirectory));
  return found.flat();
};

const scanDirectory = async (root: string): Promise<string[]> => {
  if ((await stat(root)).isDirectory()) {
    const scripts = (
      await readdir(root, { recursive: true, withFileTypes: true })
    )
      .filter((entry) => entry.isFile() && /\.m?js$/.test(entry.name))
      .map((entry) => join(entry.parentPath, entry.name));
    const modules = new Map<string, Promise<boolean>>();
    const importing = await Promise.all(
      scripts.map(async (path) => {
        const text = await readFile(path, "utf8");
        return importsHooks(text) ||
          (importsMissing(text, path) && (await isModule(path, modules)))
          ? [path]
          : [];
      }),
    );
    return importing.flat();
  } else {
    return [];
  }
};

/**
 * Whether the script at `path` is an ES module: `.mjs`, or `.js` under a
 * `package.json` of `"type": "module"`. `modules` keeps each folder's answer.
 */
const isModule = (
  path: string,
  modules: Map<string, Promise<boolean>>,
): Promise<boolean> =>
  path.endsWith(".mjs")
    ? Promise.resolve(true)
    : folderIsModule(dirname(path), modules);

const folderIsModule = (
  folder: string,
  modules: Map<string, Promise<boolean>>,
): Promise<boolean> => {
  const known = modules.get(folder);
  if (known !== undefined) {
    return known;
  }
  const answer = (async () => {
    const manifest = join(folder, "package.json");
    if (await exists(manifest)) {
      let json: unknown;
      try {
        json = JSON.parse(await readFile(manifest, "utf8"));
      } catch {
        // Node won't load it either way; not one to answer imports for.
        return false;
      }
      const parsed = PACKAGE_TYPE.safeParse(json);
      return parsed.success && parsed.data.type === "module";
    }
    return folder === dirname(folder)
      ? false
      : folderIsModule(dirname(folder), modules);
  })();
  modules.set(folder, answer);
  return answer;
};

/** A `package.json`'s module type. */
const PACKAGE_TYPE = z.object({ type: z.string().optional() });

/** Whether the ES module `text` at `path` imports a package Bun can't find from there. */
const importsMissing = (text: string, path: string) =>
  text.search(IMPORT_FROM) !== -1 &&
  Array.from(staticImports(text)).some((specifier) => {
    if (!isBare(specifier)) {
      return false;
    }
    try {
      Bun.resolveSync(specifier, dirname(path));
      return false;
    } catch {
      return true;
    }
  });

const exists = async (path: string) => {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return false;
    } else {
      throw error;
    }
  }
};

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
