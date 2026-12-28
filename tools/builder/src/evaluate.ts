// Evaluates a config module into the JSON the compositor reads, and a shell's
// `options` export into the `options.json` the Settings app reads.
//
// A config's `Shell` export is the desktop and its `options` export the
// shell's declared options; every other export is a config section. The
// compositor does not run JavaScript, so Bun evaluates them here. See
// `docs/WRITING-A-SHELL.md#options`.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { isOurs } from "./bundle";
import { optionsModule } from "./options-module";
import { manganeseIn } from "./project";

/** Imports resolved from Domicile's install instead of the user's project. */
const FROM_DOMICILE = /^(@domicile-desktop\/[^/]+|react|react-dom)(\/.*)?$/;

/**
 * Evaluate the config module `config` and write every export but `Shell` and
 * `options` to `out` as JSON. Returns whether it exports a `Shell`.
 */
export const evaluate = async (
  config: string,
  out: string,
  domicile: string,
): Promise<boolean> => {
  const {
    Shell,
    options: _options,
    ...sections
  } = await exportsOf(config, domicile);
  if ("shell" in sections) {
    throw new Error(
      `domicile-builder: ${config} exports \`shell\`, which only a JSON config has. Export the shell itself, as \`Shell\`.`,
    );
  }
  writeFileSync(out, `${JSON.stringify(sections)}\n`);
  return Shell !== undefined;
};

/**
 * Write the `options` export of the shell `entry`, built to `built`, to
 * `out` as JSON. A shell without one has no options, and nothing is written.
 * The shell is bundled as `built` was, with its project's vite `config` if it
 * has one.
 *
 * Only a shell whose build exports `options` is bundled and run: any other
 * may import what only its vite config resolves, or need a page at import,
 * such as a library that adds styles to `document`.
 */
export const extractOptions = async (
  entry: string,
  built: string,
  out: string,
  domicile: string,
  config?: string,
): Promise<void> => {
  const { exports } = new Bun.Transpiler({ loader: "js" }).scan(
    readFileSync(built, "utf8"),
  );
  if (exports.includes("options")) {
    await withBundler(async (_bundled, scratch) => {
      const module = await optionsModule(entry, scratch, domicile, config);
      const { options } = await import(module);
      writeFileSync(out, `${JSON.stringify(options)}\n`);
    });
  }
};

/**
 * The exports of the module `entry`. Importing it starts no desktop, because
 * nothing calls `Shell`.
 */
const exportsOf = async (
  entry: string,
  domicile: string,
): Promise<Record<string, unknown>> =>
  await withBundler(
    async (bundled) => await import(await bundled(entry, domicile)),
  );

/** Bundles a module for a Domicile install, and answers the file. */
type Bundler = (
  ...bundling: [entry: string, domicile: string]
) => Promise<string>;

/**
 * Run `use` with a bundler and the directory its files are in, which is removed
 * once it is done.
 */
const withBundler = async <T>(
  use: (bundled: Bundler, scratch: string) => Promise<T>,
): Promise<T> => {
  const scratch = mkdtempSync(path.join(tmpdir(), "domicile-config-"));
  try {
    return await use(
      (...bundling) => bundledInto(scratch, ...bundling),
      scratch,
    );
  } finally {
    rmSync(scratch, { force: true, recursive: true });
  }
};

/**
 * The module `entry`, bundled to one file in `scratch` so Domicile's packages
 * and React resolve as in a shell build and stylesheet imports are empty.
 */
const bundledInto = async (
  scratch: string,
  entry: string,
  domicile: string,
): Promise<string> => {
  const manganese = manganeseIn(domicile);
  // The plugins are written out in the call, so the gate's entry for it
  // pins what they load.
  const built = await Bun.build({
    entrypoints: [entry],
    format: "esm",
    outdir: scratch,
    plugins: [
      {
        // Domicile's packages and React from Domicile's install: the user's
        // imports from manganese, and imports inside Domicile's packages from
        // the package that makes them, which depends on them.
        name: "domicile:from-domicile",
        setup: (build) => {
          build.onResolve(
            { filter: FROM_DOMICILE },
            ({ importer, path: specifier }) => ({
              path:
                specifier === "@domicile-desktop/manganese"
                  ? path.join(manganese, "src", "index.tsx")
                  : Bun.resolveSync(
                      specifier,
                      isOurs(domicile, importer)
                        ? path.dirname(importer)
                        : manganese,
                    ),
            }),
          );
        },
      },
      {
        // Stylesheets as empty modules; only a page can use them.
        name: "domicile:no-styles",
        setup: (build) => {
          build.onLoad(
            { filter: /\.(css|less|pcss|postcss|sass|scss|sss|styl|stylus)$/ },
            () => ({
              contents: "module.exports = {}",
              loader: "js",
            }),
          );
        },
      },
    ],
    target: "bun",
  });
  const [output] = built.outputs;
  if (!built.success || output === undefined) {
    throw new Error(
      `domicile-builder: ${entry} did not build: ${built.logs.map(String).join("\n")}`,
    );
  } else {
    return output.path;
  }
};
