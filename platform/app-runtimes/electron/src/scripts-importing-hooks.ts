// Finds the app's scripts that `module-hooks.ts` loads itself: those that
// import `registerHooks` from `node:module`, and ES modules that import a
// package Bun can't find.

import {
  access,
  readdir,
  readFile,
  realpath,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { z } from "zod";

import { IMPORT_FROM, isBare, staticImports } from "./module-hooks";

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

/** Every script in the directories `mirror` holds or links to that imports the hooks. */
const scan = async (mirror: string) => {
  const roots = await Promise.all(
    (await readdir(mirror)).map((name) => realpath(join(mirror, name))),
  );
  const scripts = new Set((await Promise.all(roots.map(scriptsUnder))).flat());
  const modules = new Map<string, Promise<boolean>>();
  const listed = await Promise.all(
    Array.from(scripts, async (path) =>
      (await isListed(path, modules)) ? [path] : [],
    ),
  );
  return listed.flat();
};

/**
 * The real paths of the scripts under `root`, each once: an install can link
 * a folder in twice more (VSCodium's `node_modules.asar` and
 * `node_modules.asar.unpacked` link to `node_modules`), and Bun loads a script
 * by its real path.
 */
const scriptsUnder = async (root: string): Promise<string[]> => {
  if ((await stat(root)).isDirectory()) {
    // Listed by name: under the sandbox every `Dirent` method call crosses
    // its membrane, 0.2 s over VS Code's 6,000 scripts.
    const names = (await readdir(root, { recursive: true })).filter((name) =>
      /\.m?js$/.test(name),
    );
    // A folder's real path once for all its scripts: VS Code's 6,000 are in
    // 1,600 folders.
    const folders = new Map<string, Promise<string>>();
    const realFolder = (folder: string) => {
      const known = folders.get(folder);
      if (known !== undefined) {
        return known;
      }
      const answer = realpath(join(root, folder));
      folders.set(folder, answer);
      return answer;
    };
    return await Promise.all(
      names.map(async (name) =>
        join(await realFolder(dirname(name)), basename(name)),
      ),
    );
  } else {
    return [];
  }
};

/**
 * Whether the script at `path` imports the hooks, or is an ES module that
 * imports a package Bun can't find. A directory or a dangling link named like
 * a script (`highlight.js`) is neither. The cheap tests go first: its bytes
 * are searched for `registerHooks` before any is decoded, and only an ES
 * module's imports are parsed.
 */
const isListed = async (
  path: string,
  modules: Map<string, Promise<boolean>>,
): Promise<boolean> => {
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (error) {
    if (hasCode(error, "EISDIR") || hasCode(error, "ENOENT")) {
      return false;
    } else {
      throw error;
    }
  }
  return (
    (bytes.includes("registerHooks") &&
      importsHooks(bytes.toString("latin1"))) ||
    ((await isModule(path, modules)) &&
      importsMissing(bytes.toString("utf8"), path))
  );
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

/**
 * Whether the ES module `text` at `path` imports a package Bun can't find
 * from there. Only a module naming such a package in text that looks like an
 * import is parsed: parsing all of VS Code's takes 1.9 s.
 */
const importsMissing = (text: string, path: string) => {
  const missing = new Set<string>();
  // Each match resumes one past its start, so text before a real import on
  // its line (`x("from",1);import…`) can't swallow the import's opening quote.
  const pattern = new RegExp(IMPORT_FROM.source, "g");
  for (
    let match = pattern.exec(text);
    match !== null;
    match = pattern.exec(text)
  ) {
    const specifier = match[3] ?? "";
    if (
      PACKAGE_LIKE.test(specifier) &&
      isBare(specifier) &&
      !bunFinds(specifier, dirname(path))
    ) {
      missing.add(specifier);
    }
    pattern.lastIndex = match.index + 1;
  }
  return (
    missing.size > 0 &&
    Array.from(staticImports(text)).some((specifier) => missing.has(specifier))
  );
};

/**
 * What a package specifier looks like (`vscode`, `@scope/name/sub`, `#internal`):
 * text quoted after a `from` in a string or comment mostly doesn't.
 */
const PACKAGE_LIKE = /^[#@\w][\w@./-]*$/;

/** Whether Bun finds the package `specifier` from `folder`. */
const bunFinds = (specifier: string, folder: string) => {
  try {
    Bun.resolveSync(specifier, folder);
    return true;
  } catch {
    return false;
  }
};

const exists = async (path: string) => {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (hasCode(error, "ENOENT")) {
      return false;
    } else {
      throw error;
    }
  }
};

/** Whether `error` is a system error with `code`. */
const hasCode = (error: unknown, code: string) =>
  error instanceof Error && "code" in error && error.code === code;
