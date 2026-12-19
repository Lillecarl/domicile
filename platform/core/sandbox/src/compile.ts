#!/usr/bin/env bun
// `compile.ts <root> <entry>…`: compiles the graph of the processes that
// start at each entry, a path under <root>, into
// <root>/sandbox-graphs/<entry>.json, and writes the sandbox's runtime, as
// <root> holds it, as JavaScript for Node (compile-runtime.ts).
// `distro/stage.sh` runs it on the workspace it ships.

import { join } from "node:path";

import { writeGraphs } from "./compile-graph.ts";
import {
  RUNTIME_DIRECTORY,
  RUNTIME_SOURCES,
  writeRuntime,
} from "./compile-runtime.ts";
import { GRAPHS_DIRECTORY } from "./graph.ts";

const [root, ...entries] = process.argv.slice(2);
if (root === undefined || entries.length === 0) {
  // biome-ignore lint/suspicious/noConsole: the command's own usage message
  console.error("usage: compile.ts <root> <entry>…");
  process.exit(2);
} else {
  writeGraphs(root, entries, join(root, GRAPHS_DIRECTORY));
  writeRuntime(join(root, RUNTIME_SOURCES), join(root, RUNTIME_DIRECTORY));
}
