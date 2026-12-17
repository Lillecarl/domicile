import { describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { filesImportingHooks } from "./scripts-importing-hooks";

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
    // Quoted in a string, not imported.
    await writeFile(
      join(extension, "dist/quotes.js"),
      `export const usage = 'import { window } from "vscode"';`,
    );
    // A real import after a look-alike on its line.
    await writeFile(
      join(extension, "dist/after.js"),
      `x("from",1);import{w}from"vscode";`,
    );
    // A folder the install links in again, as VSCodium links
    // `node_modules.asar` to `node_modules`: its scripts once, by real path.
    const linked = join(install, "node_modules/wire");
    await mkdir(linked, { recursive: true });
    await writeFile(
      join(linked, "package.json"),
      JSON.stringify({ type: "module" }),
    );
    await writeFile(join(linked, "index.js"), `import{w}from"vscode";`);
    await symlink(
      join(install, "node_modules"),
      join(install, "node_modules.asar"),
    );
    // A folder whose package.json doesn't parse doesn't stop the scan.
    const broken = join(install, "extensions/broken");
    await mkdir(broken, { recursive: true });
    await writeFile(join(broken, "package.json"), "{ not json");
    await writeFile(join(broken, "extension.js"), `import "vscode";`);

    const found = await filesImportingHooks(mirror);

    expect(found.toSorted()).toEqual([
      join(extension, "dist/after.js"),
      join(extension, "dist/extension.js"),
      join(install, "node_modules/wire/index.js"),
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

  it("passes over a directory or a dangling link named like a script", async () => {
    const root = await mkdtemp(join(tmpdir(), "module-hooks-"));
    const mirror = join(root, "mirror/resources");
    await mkdir(join(mirror, "app/node_modules/highlight.js"), {
      recursive: true,
    });
    await symlink(join(root, "gone.js"), join(mirror, "app/dangling.js"));
    await writeFile(
      join(mirror, "app/main.mjs"),
      `import { registerHooks } from "node:module";`,
    );

    expect(await filesImportingHooks(mirror)).toEqual([
      join(mirror, "app/main.mjs"),
    ]);
  });
});
