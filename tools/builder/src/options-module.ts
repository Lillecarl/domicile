import { existsSync } from "node:fs";
import path from "node:path";

import { shellBuild } from "@domicile-desktop/sdk-vite";
import { build } from "vite";

import { fromDomicile } from "./bundle";
import { projectOf } from "./project";
import { stylesheets } from "./stylesheets";
import { pluginsWithout, withViteConfig } from "./vite-config";

/** The bundled module's file name in its directory. */
const MODULE = "options.js";

/**
 * Bundle the shell `entry` into `out` for the builder to run, with its
 * project's vite `config`, if it has one, and return the file. Its stylesheets
 * add nothing to a page, since there is none.
 */
export const optionsModule = async (
  entry: string,
  out: string,
  domicile: string,
  config: string | undefined,
): Promise<string> => {
  const project = projectOf(entry, existsSync);
  const merged = await withViteConfig(config, "build", {
    build: {
      copyPublicDir: false,
      outDir: out,
      rollupOptions: { output: { entryFileNames: MODULE } },
      ssr: entry,
    },
    logLevel: "error",
    root: project,
    // One file runs from `out`, where no package is installed.
    ssr: { noExternal: true },
  });
  await build({
    ...merged,
    plugins: [
      // What a config that uses `shellBuild` writes beside a shell's module.
      ...(await pluginsWithout(merged.plugins, shellBuild({ entry }).plugins)),
      fromDomicile(domicile),
      stylesheets(project),
    ],
  });
  return path.join(out, MODULE);
};
