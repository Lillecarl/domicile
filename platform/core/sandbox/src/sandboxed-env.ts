// Runs Bun processes sandboxed outside a Domicile install, as its wrappers
// run them inside one: for the tests of the packages whose processes it
// ships.

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { compileGraph } from "./compile-graph";

const RUN_GRAPH = join(import.meta.dir, "run-graph.ts");

/**
 * The environment that runs each of `entries`, paths under `root`, in the
 * sandbox, as a Domicile install's wrappers do: Bun preloads the loader, and
 * the processes it starts inherit that.
 */
export const sandboxedEnv = async (
  root: string,
  entries: readonly string[],
): Promise<{ readonly BUN_OPTIONS: string }> => {
  const directory = await mkdtemp(join(tmpdir(), "sandbox-"));
  const graph = join(directory, "graph.json");
  await writeFile(graph, JSON.stringify(compileGraph(root, entries)));
  const preload = join(directory, "preload.ts");
  await writeFile(
    preload,
    `import { runSandboxed } from ${JSON.stringify(RUN_GRAPH)};\nrunSandboxed(${JSON.stringify(graph)}, ${JSON.stringify(root)}, process.argv[1]);\n`,
  );
  return { BUN_OPTIONS: `--preload=${preload}` };
};
