// Gives each relative import in a built package its file's full name.
//
//   tsc -p tsconfig.build.json && bun <here>/node-imports.ts dist
//
// The sources import `./app`, which bundlers and Bun resolve and tsc writes
// as it is. Node, and TypeScript under `nodenext`, need `./app.js`. Every
// package tsc builds runs this last.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * A relative specifier where tsc writes one: at the end of an `import` or
 * `export` statement, or in `import("…")`. A comment's line starts with
 * neither.
 */
const RELATIVE =
  /(^(?:import|export)\s(?:[^;"']*\sfrom\s)?\s*"|\bimport\(")(\.\.?\/[^"]*)(?=")/gm;

/** `text`, the built `file`'s, with each relative import's full name. */
export const nodeImports = (file: string, text: string): string =>
  text.replace(
    RELATIVE,
    (_match, before: string, specifier: string) =>
      `${before}${fullName(file, specifier)}`,
  );

const fullName = (file: string, specifier: string): string => {
  const extension = file.endsWith(".d.ts") ? ".d.ts" : ".js";
  const found = [specifier, `${specifier}.js`, `${specifier}/index.js`].find(
    (name) =>
      name.endsWith(".js") &&
      existsSync(
        path.join(path.dirname(file), name.replace(/\.js$/, extension)),
      ),
  );
  if (found === undefined) {
    throw new Error(
      `${file} imports ${specifier}, which the build did not write`,
    );
  } else {
    return found;
  }
};

if (import.meta.main) {
  const [dist] = process.argv.slice(2);
  if (dist === undefined) {
    throw new Error("usage: node-imports.ts <dist>");
  } else {
    for (const name of readdirSync(dist, { recursive: true })) {
      const file = path.join(dist, String(name));
      if (file.endsWith(".js") || file.endsWith(".d.ts")) {
        writeFileSync(file, nodeImports(file, readFileSync(file, "utf8")));
      }
    }
  }
}
