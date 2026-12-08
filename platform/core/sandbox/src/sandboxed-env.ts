// Runs Bun processes sandboxed outside a Domicile install, as its wrappers
// run them inside one: for the tests of the packages whose processes it
// ships.

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writeGraphs } from "./compile-graph";

const RUN_GRAPH = join(import.meta.dir, "run-graph.ts");

/**
 * The environment that runs each of `entries`, paths under `root`, in the
 * sandbox, as a Domicile install's wrappers do: Bun preloads the loader, and
 * the processes it starts inherit that, tail calls that keep their callers' frames among it.
 */
export const sandboxedEnv = async (
  root: string,
  entries: readonly string[],
): Promise<{
  readonly BUN_JSC_useTailCalls: string;
  readonly BUN_OPTIONS: string;
}> => {
  const directory = await mkdtemp(join(tmpdir(), "sandbox-"));
  const graphs = join(directory, "graphs");
  writeGraphs(root, entries, graphs);
  const preload = join(directory, "preload.ts");
  await writeFile(
    preload,
    `import { runSandboxed } from ${JSON.stringify(RUN_GRAPH)};\nrunSandboxed(${JSON.stringify(graphs)}, ${JSON.stringify(root)}, process.argv[1]);\n`,
  );
  // Each frame kept, so the sandbox sees who makes a use (`keepsCallers`).
  return { BUN_JSC_useTailCalls: "0", BUN_OPTIONS: `--preload=${preload}` };
};
