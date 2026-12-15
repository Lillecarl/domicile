import { describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { Resolver } from "./module-hooks";
import {
  createImportResolver,
  createRegisterHooks,
  filesImportingHooks,
  rewrittenImports,
} from "./module-hooks";

/** A `require` resolver that answers every package from /pkgs. */
const fakeResolver = (): Resolver => ({
  _resolveFilename: (request) =>
    request.startsWith("node:") ? request : `/pkgs/${request}.js`,
});

describe("module.registerHooks", () => {
  it("runs a resolve hook for require, ahead of the resolver it had", () => {
    const resolver = fakeResolver();
    const seen: unknown[] = [];
    createRegisterHooks(
      resolver,
      () => undefined,
    )({
      resolve: (specifier, context, next) => {
        seen.push({ context, specifier });
        return specifier === "fs"
          ? { shortCircuit: true, url: "node:original-fs" }
          : next(specifier);
      },
    });

    const parent = { filename: "/app/main.js" };
    expect(resolver._resolveFilename("left-pad", parent, false)).toBe(
      "/pkgs/left-pad.js",
    );
    expect(resolver._resolveFilename("node:fs", parent, false)).toBe("node:fs");
    // Bun knows Electron's fs without asar only by its bare name.
    expect(resolver._resolveFilename("fs", parent, false)).toBe("original-fs");
    expect(seen[0]).toEqual({
      context: {
        conditions: ["require", "node", "module-sync", "node-addons"],
        importAttributes: {},
        parentURL: pathToFileURL("/app/main.js").href,
      },
      specifier: "left-pad",
    });
  });

  it("puts the resolver back on deregister", () => {
    const resolver = fakeResolver();
    const registered = createRegisterHooks(
      resolver,
      () => undefined,
    )({
      resolve: () => ({ url: "file:///elsewhere.js" }),
    });

    registered.deregister();

    expect(resolver._resolveFilename("a", undefined, false)).toBe("/pkgs/a.js");
  });

  it("answers an ES module's imports Bun can't find, as VS Code's extension host has them", async () => {
    const root = await mkdtemp(join(tmpdir(), "module-hooks-"));
    const extension = join(root, "extension.js");
    await mkdir(join(root, "node_modules/found"), { recursive: true });
    await writeFile(join(root, "node_modules/found/index.js"), "export {};");
    const imports = createImportResolver();
    const seen: unknown[] = [];
    const registered = createRegisterHooks(
      fakeResolver(),
      () => undefined,
      imports,
    )({
      // As VS Code's: `vscode`, from a module, is a module made for it.
      resolve: (specifier, context, next) => {
        seen.push(context);
        if (specifier === "web-only") {
          return { url: "https://example.com/web-only.js" };
        }
        return !["vscode", "found"].includes(specifier) ||
          context.parentURL === undefined
          ? next(specifier, context)
          : {
              shortCircuit: true,
              url: "data:text/javascript,export const window = 1;",
            };
      },
    });
    const text = [
      `import{window as w}from"vscode";`,
      `import * as v from 'vscode';`,
      `export { commands } from "vscode";`,
      `import path from "node:path";`,
      `import "./local.js";`,
      // Bun finds it: left to Bun, whatever a hook answers.
      `import found from "found";`,
      // Only data:, file: and node: URLs.
      `import web from "web-only";`,
      // A string before it on the line doesn't hide it.
      `x("from", 1);import{window as y}from"vscode";`,
      // Strings and comments: not imports, but holding the same text.
      `const said = 'import w from "vscode"';`,
      `/* from "vscode" */ const t = \`from 'vscode' \${said}\`;`,
      `const other = ["from", "not-imported", "x"].join("from" + "y");`,
    ].join("\n");
    const url = String.raw`"data:text\u002fjavascript,export const window = 1;"`;

    const rewritten = rewrittenImports(text, extension, imports);

    expect(rewritten).toBe(
      [
        `import{window as w}from${url};`,
        `import * as v from '${url.slice(1, -1)}';`,
        `export { commands } from ${url};`,
        `import path from "node:path";`,
        `import "./local.js";`,
        `import found from "found";`,
        `import web from "web-only";`,
        `x("from", 1);import{window as y}from${url};`,
        `const said = 'import w from ${url}';`,
        `/* from ${url} */ const t = \`from '${url.slice(1, -1)}' \${said}\`;`,
        `const other = ["from", "not-imported", "x"].join("from" + "y");`,
      ].join("\n"),
    );
    // Still a module, its strings reading the URL.
    expect(new Bun.Transpiler({ loader: "js" }).scanImports(rewritten)).toEqual(
      new Bun.Transpiler({ loader: "js" }).scanImports(text).map((entry) =>
        entry.path === "vscode"
          ? {
              ...entry,
              path: "data:text/javascript,export const window = 1;",
            }
          : entry,
      ),
    );
    expect(seen[0]).toEqual({
      conditions: ["node", "import", "module-sync", "node-addons"],
      importAttributes: {},
      parentURL: pathToFileURL(extension).href,
    });

    // Not the hook's to answer: Bun says it can't find it, as Node would.
    expect(() =>
      rewrittenImports(
        `import missing from "not-installed";`,
        extension,
        imports,
      ),
    ).toThrow("Cannot find package 'not-installed'");

    registered.deregister();
    expect(rewrittenImports(text, extension, imports)).toBe(text);
  });

  it("fails an import with the error its hook throws, as Node does", () => {
    const imports = createImportResolver();
    createRegisterHooks(
      fakeResolver(),
      () => undefined,
      imports,
    )({
      resolve: () => {
        throw new Error("vscode API not ready");
      },
    });

    expect(() =>
      rewrittenImports(
        `import{window}from"vscode";`,
        join(tmpdir(), "extension.js"),
        imports,
      ),
    ).toThrow("vscode API not ready");
  });

  it("resolves an import's next hook from the parent it's given", () => {
    const imports = createImportResolver();
    const resolver = fakeResolver();
    createRegisterHooks(
      resolver,
      () => undefined,
      imports,
    )({
      resolve: (specifier, context, next) =>
        specifier === "vscode" && context.parentURL?.endsWith("/real.js")
          ? { url: "data:text/javascript,export default 1;" }
          : next(specifier, context),
    });
    createRegisterHooks(
      resolver,
      () => undefined,
      imports,
    )({
      resolve: (specifier, _context, next) =>
        next(specifier, { parentURL: "file:///elsewhere/real.js" }),
    });

    expect(imports.resolve("vscode", "file:///app/extension.js")).toBe(
      "data:text/javascript,export default 1;",
    );
  });

  it("says the app's imports don't pass through its resolve hook", () => {
    const said: string[] = [];
    createRegisterHooks(fakeResolver(), (why) => said.push(why))({
      resolve: (specifier, _context, next) => next(specifier),
    });

    expect(said).toEqual([
      "module.registerHooks resolve hooks run for require, and for imports of packages Bun can't find: the app's other imports resolve as Bun resolves them",
    ]);
  });

  it("refuses a load hook", () => {
    expect(() =>
      createRegisterHooks(
        fakeResolver(),
        () => undefined,
      )({
        load: () => undefined,
      }),
    ).toThrow("module.registerHooks load hooks don't run");
  });
});

describe("filesImportingHooks", () => {
  it("finds the scripts that import registerHooks, through the mirror's links, and keeps the list", async () => {
    const root = await mkdtemp(join(tmpdir(), "module-hooks-"));
    const install = join(root, "install/app");
    await mkdir(join(install, "out"), { recursive: true });
    await writeFile(
      join(install, "out/main.js"),
      `import{createRequire as a,registerHooks as b}from"node:module";b({});`,
    );
    // As VS Code's extension host imports it.
    await writeFile(
      join(install, "out/host.js"),
      `import m from"node:module";m.registerHooks({});`,
    );
    await writeFile(
      join(install, "out/other.js"),
      `// mentions registerHooks only\nmodule.exports = require("node:module");`,
    );
    const mirror = join(root, "mirror/resources");
    await mkdir(join(mirror, "app.asar"), { recursive: true });
    await writeFile(
      join(mirror, "app.asar/index.mjs"),
      `import { registerHooks } from 'module';`,
    );
    await symlink(install, join(mirror, "app"));
    await writeFile(join(mirror, "icon.png"), "png");
    // An ES module extension importing `vscode`, which only a hook answers.
    const extension = join(install, "extensions/github");
    await mkdir(join(extension, "dist"), { recursive: true });
    await writeFile(
      join(extension, "package.json"),
      JSON.stringify({ type: "module" }),
    );
    await writeFile(
      join(extension, "dist/extension.js"),
      `import{window}from"vscode";import path from"node:path";`,
    );
    await writeFile(
      join(extension, "dist/found.js"),
      `import path from"node:path";import"./extension.js";`,
    );
    // A CommonJS one stays out: loaded as an ES module, it'd lose its exports.
    const common = join(install, "extensions/common");
    await mkdir(common, { recursive: true });
    await writeFile(join(common, "package.json"), JSON.stringify({}));
    await writeFile(
      join(common, "extension.js"),
      `// from "vscode"\nmodule.exports = require("vscode");`,
    );

    // Only mentioning one, in a string: not imported.
    await writeFile(
      join(extension, "dist/mentions.js"),
      `const f = (a) => a, R = f, e = 0;\nexport default [f("from"),R(e,"x")];`,
    );
    // A folder whose package.json doesn't parse doesn't stop the scan.
    const broken = join(install, "extensions/broken");
    await mkdir(broken, { recursive: true });
    await writeFile(join(broken, "package.json"), "{ not json");
    await writeFile(join(broken, "extension.js"), `import "vscode";`);

    const found = await filesImportingHooks(mirror);

    expect(found.toSorted()).toEqual([
      join(extension, "dist/extension.js"),
      join(install, "out/host.js"),
      join(install, "out/main.js"),
      join(mirror, "app.asar/index.mjs"),
    ]);
    expect(
      JSON.parse(
        await readFile(
          join(root, "mirror/module-hooks-and-missing-imports.json"),
          "utf8",
        ),
      ),
    ).toEqual(found);
  });
});
