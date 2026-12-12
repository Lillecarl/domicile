// Bundles `src/desktop/layer.ts` into the engine as `domicile_layer.js`, the
// script the engine evaluates to build the `Domicile` it hands a shell's
// `Shell`, and the `AppDomicile` it hands an app's `main`.
//
//   bun run generate              # in platform/sdk/core
//   bun codegen/generate-engine-layer.ts <path>   # somewhere else
//   bun codegen/generate-engine-layer.ts --root <root> <path>
//
// `platform/core/engine/tests/test-engine-layer-is-the-sdks.sh` checks the
// file is current, and the security gate checks it in every pull request
// that changes it or its sources (`tools/security-gate/src/generated.ts`).
// The gate runs main's copy of this file with `--root`, on a root holding
// only the SDK's `src/` at the change's head and the packages it bundles at
// the versions that head's `bun.lock` names. The gate holds this file: it
// decides what the engine runs. In that mode the pull request's code is only
// read: macros, the one thing Bun's bundler runs, are off, every file read
// must be under the root, and the gate runs it with an empty environment.

import { realpathSync, writeFileSync } from "node:fs";
import path, { resolve, sep } from "node:path";

/** The entry point, under the repository's root. */
export const LAYER_ENTRY = "platform/sdk/core/src/desktop/layer.ts";

/** The file this writes, under the repository's root. */
export const LAYER_TARGET =
  "platform/core/engine/src/third_party/blink/renderer/modules/domicile/domicile_layer.js";

/** The packages the layer may bundle, which `generated.ts` lays out. */
export const BUNDLED = ["zod", "@cprussin/option-result"] as const;

const HEADER = [
  "// Copyright 2026 Connor Prussin",
  "// SPDX-License-Identifier: MIT",
  "//",
  "// Generated from `platform/sdk/core/src/desktop/layer.ts` by",
  "// `platform/sdk/core/codegen/generate-engine-layer.ts`. Do not edit: change",
  "// the SDK and run `bun run generate` in `platform/sdk/core`.",
  "//",
  "// One expression: the object `{ appDesktop, desktop }`. DomicileShell and",
  "// DomicileApp evaluate it on each page they run a module in.",
  "",
].join("\n");

/** The bundle's closing `export{a as appDesktop,b as desktop};`. */
const EXPORTS = /export\s*\{([^}]*)\};?\s*$/;

/** One binding of that clause: a local name, and the name it exports. */
const BINDING = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/;

/**
 * The clause's bindings as the members of the object the layer returns:
 * exactly `appDesktop` and `desktop`, each bound to a plain name. Anything
 * else, such as a string export name, could carry code into the object.
 */
const layerMembers = (clause: string): string => {
  const members = clause.split(",").map((binding) => {
    const match = BINDING.exec(binding.trim());
    if (match?.[1] === undefined) {
      throw new Error(
        "the layer's bundle exports something other than plain names",
      );
    }
    return { local: match[1], name: match[2] ?? match[1] };
  });
  const names = members.map(({ name }) => name).sort();
  if (names.join(",") !== "appDesktop,desktop") {
    throw new Error("the layer must export exactly appDesktop and desktop");
  }
  return members.map(({ local, name }) => `${name}:${local}`).join(",");
};

/**
 * Throws unless every file the bundle read is under `root`: in the SDK's
 * sources or one of {@link BUNDLED}. A resolver plugin could refuse such an
 * import before it is read, but any plugin changes how Bun's bundler shakes
 * the tree, and so the output; and nothing it read leaves this process but
 * whether the bundle matched, since `generated.ts` reports no bundler output.
 */
const confined = (root: string, inputs: readonly string[]): void => {
  const packages = BUNDLED.map((name) => resolve(root, "node_modules", name));
  const sources = resolve(root, "platform/sdk/core/src");
  for (const input of inputs) {
    // Bun names each input relative to this process's working directory.
    const file = resolve(process.cwd(), input);
    if (
      ![sources, ...packages].some((dir) => file.startsWith(`${dir}${sep}`))
    ) {
      throw new Error(
        "the layer reads a file outside the SDK's sources and the packages it may bundle",
      );
    }
  }
};

/**
 * `source` with each character past ASCII escaped. The engine reads the file
 * as Latin-1, and `\u` escapes mean the same in strings, regular expressions
 * and identifiers.
 */
const ascii = (source: string): string =>
  // Without the `u` flag each UTF-16 unit matches alone, so a character past
  // the BMP becomes its surrogate pair, which every context reads as one.
  source.replaceAll(
    /[^\0-\x7f]/g,
    (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/**
 * `domicile_layer.js` as the sources under `rootPath` make it. With
 * `confine`, every file the bundle reads must be under the root, in the
 * SDK's sources or one of {@link BUNDLED} at `<root>/node_modules`.
 */
export const engineLayer = async (
  rootPath: string = path.resolve(import.meta.dir, "../../../.."),
  confine = false,
): Promise<string> => {
  const root = realpathSync(rootPath);
  // `macros: false`: Bun's bundler runs a macro's code at bundle time.
  const built = await Bun.build({
    entrypoints: [resolve(root, LAYER_ENTRY)],
    format: "esm",
    macros: false,
    metafile: true,
    minify: true,
    target: "browser",
  } as Parameters<typeof Bun.build>[0]);
  const [output] = built.outputs;
  if (!built.success || output === undefined) {
    throw new AggregateError(built.logs, "the layer did not bundle");
  }
  if (confine) {
    confined(
      root,
      Object.keys(
        (
          built as unknown as {
            metafile?: { inputs?: Record<string, unknown> };
          }
        ).metafile?.inputs ?? { "": null },
      ),
    );
  }
  const bundle = await output.text();
  const exported = EXPORTS.exec(bundle);
  if (exported?.[1] === undefined) {
    throw new Error("the layer's bundle does not end in its exports");
  }
  const members = layerMembers(exported[1]);
  const body = bundle.slice(0, exported.index);
  return `${HEADER}(()=>{${ascii(body)}return{${members}};})()\n`;
};

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args[0] === "--root") {
    const [, root, out] = args;
    if (root === undefined || out === undefined) {
      process.stderr.write(
        "usage: generate-engine-layer.ts --root <root> <out>\n",
      );
      process.exit(2);
    }
    writeFileSync(out, await engineLayer(root, true));
  } else {
    const root = path.resolve(import.meta.dir, "../../../..");
    writeFileSync(
      args[0] ?? path.join(root, LAYER_TARGET),
      await engineLayer(root),
    );
  }
}
