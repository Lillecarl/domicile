// Writes the sandbox's own runtime, the loader and every file it imports, as
// JavaScript, for Node: Node strips a `.ts` file's types with a WebAssembly
// compiler it loads on first use, about 11 MiB more in every process the
// Electron host starts. Runs at build time, with the transpiler the graphs'
// modules are compiled with.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { parse } from "@babel/parser";

import { toJavaScript } from "./compile-module.ts";
import type { SyntaxNode } from "./syntax.ts";
import { nodesUnder, positionOf } from "./syntax.ts";

/** The runtime's first file, the one the wrappers import. */
export const RUNTIME_ENTRY = "loader.ts";

/** The sandbox's sources, `src`, relative to the workspace root. */
export const RUNTIME_SOURCES = "platform/core/sandbox/src";

/**
 * Where the runtime is written, relative to the workspace root: as deep as
 * `src`, which the loader finds the root from.
 */
export const RUNTIME_DIRECTORY = "platform/core/sandbox/dist";

/** The declarations that load a module: `import`, and `export … from`. */
const DECLARATIONS = new Set([
  "ExportAllDeclaration",
  "ExportNamedDeclaration",
  "ImportDeclaration",
]);

/** The string a node loads a module by, if it loads one by a string: a declaration's, or `import("…")`'s. */
const loadedBy = (node: SyntaxNode): SyntaxNode[] => {
  const loaded = loadedNode(node);
  return loaded?.type === "StringLiteral" ? [loaded] : [];
};

/** The node a declaration or `import(…)` loads a module by. */
const loadedNode = (node: SyntaxNode): SyntaxNode | null | undefined => {
  if (DECLARATIONS.has(node.type)) {
    return node.source;
  } else if (node.type === "CallExpression" && node.callee?.type === "Import") {
    return node.arguments?.[0];
  } else {
    return undefined;
  }
};

/** A specifier of one of the runtime's own files: `./name.ts`. */
const OWN_FILE = /^\.\/[\w.-]+\.ts$/u;

/** The text Bun's transpiler starts a module with when it uses `require`. */
const PROLOGUE =
  /^var \{require\}=import\.meta;|^var __(?:dirname|filename) =/u;

/**
 * `javaScript` with each of its own files' specifiers (`./x.ts`) as the file
 * written (`./x.js`), and those files. Throws for a load of another relative
 * path, which the runtime wouldn't find, or of another `.ts` file, which would
 * load Node's stripper.
 */
const withOwnFilesAsJavaScript = (
  file: string,
  javaScript: string,
): { readonly files: string[]; readonly text: string } => {
  const sources = nodesUnder(
    parse(javaScript, { sourceType: "module" }).program,
  )
    .flatMap(loadedBy)
    .filter((source) => {
      const specifier = String(source.value);
      if (
        (specifier.startsWith(".") || specifier.endsWith(".ts")) &&
        !OWN_FILE.test(specifier)
      ) {
        throw new Error(
          `sandbox: ${file} loads ${specifier}, which the runtime written as JavaScript wouldn't find, or would load Node's TypeScript stripper for: import only its own files, as "./name.ts"`,
        );
      } else {
        return OWN_FILE.test(specifier);
      }
    });
  return {
    files: sources.map((source) => String(source.value).slice(2)),
    text: sources.reduceRight(
      (text, source) =>
        `${text.slice(0, positionOf(source.start))}${JSON.stringify(
          String(source.value).replace(/\.ts$/u, ".js"),
        )}${text.slice(positionOf(source.end))}`,
      javaScript,
    ),
  };
};

/** Each file the runtime is, from `entry` in `sources`, as JavaScript, by its name. */
const runtimeOf = (
  sources: string,
  pending: readonly string[],
  written: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> => {
  const [file, ...rest] = pending;
  if (file === undefined) {
    return written;
  } else if (written.has(file)) {
    return runtimeOf(sources, rest, written);
  } else {
    const javaScript = toJavaScript(
      ".ts",
      readFileSync(join(sources, file), "utf8"),
    );
    if (PROLOGUE.test(javaScript)) {
      throw new Error(
        `sandbox: ${file} uses require, __dirname or __filename, which Bun's transpiler takes from import.meta, as Node doesn't give them: use createRequire or import.meta.dirname`,
      );
    } else {
      const { files, text } = withOwnFilesAsJavaScript(file, javaScript);
      return runtimeOf(
        sources,
        [...rest, ...files],
        new Map([...written, [file, text]]),
      );
    }
  }
};

/**
 * Writes the runtime, read from `sources`, into `output`: each file as
 * `name.js`. Returns the files written.
 */
export const writeRuntime = (sources: string, output: string): string[] => {
  const runtime = runtimeOf(sources, [RUNTIME_ENTRY], new Map());
  mkdirSync(output, { recursive: true });
  return [...runtime].map(([file, text]) => {
    const name = file.replace(/\.ts$/u, ".js");
    writeFileSync(join(output, name), text);
    return name;
  });
};
