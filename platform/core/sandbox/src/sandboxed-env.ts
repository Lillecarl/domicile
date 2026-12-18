// Runs Bun processes sandboxed outside a Domicile install, as its wrappers
// run them inside one: for the tests of the packages whose processes it
// ships.

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writeGraphs } from "./compile-graph.ts";

const RUN_GRAPH = join(import.meta.dir, "run-graph.ts");

/** The runtime a process runs on: Bun, or Node (the Electron host's). */
export type Runtime = "bun" | "node";

/** Compiles the graphs of `entries`, under `root`, and writes a preload that runs them sandboxed. */
const writePreload = async (root: string, entries: readonly string[]) => {
  const directory = await mkdtemp(join(tmpdir(), "sandbox-"));
  const graphs = join(directory, "graphs");
  writeGraphs(root, entries, graphs);
  const preload = join(directory, "preload.mjs");
  await writeFile(
    preload,
    `import { runSandboxed } from ${JSON.stringify(RUN_GRAPH)};\nrunSandboxed(${JSON.stringify(graphs)}, ${JSON.stringify(root)}, process.argv[1]);\n`,
  );
  return preload;
};

/**
 * The environment that runs each of `entries`, paths under `root`, in the
 * sandbox on Bun, as a Domicile install's wrappers do: Bun preloads the
 * loader, and the processes it starts inherit that, tail calls that keep
 * their callers' frames among it (`keepsCallers`).
 */
export const sandboxedEnv = async (
  root: string,
  entries: readonly string[],
): Promise<{
  readonly BUN_JSC_useTailCalls: string;
  readonly BUN_OPTIONS: string;
}> => ({
  BUN_JSC_useTailCalls: "0",
  BUN_OPTIONS: `--preload=${await writePreload(root, entries)}`,
});

/**
 * Node's arguments, before the entry's, that run each of `entries`, paths
 * under `root`, in the sandbox: Node imports the loader first. They're in
 * `process.execArgv`, which the processes Node starts as itself take on.
 */
export const sandboxedNodeArgs = async (
  root: string,
  entries: readonly string[],
): Promise<readonly string[]> => [
  `--import=${await writePreload(root, entries)}`,
];
