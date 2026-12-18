#!/usr/bin/env bun
// `compile.ts <root> <entry>…`: compiles the graph of the Bun processes that
// start at each entry, a path under <root>, into
// <root>/sandbox-graphs/<entry>.json. `distro/stage.sh` runs it on the
// workspace it ships.

import { join } from "node:path";

import { writeGraphs } from "./compile-graph.ts";
import { GRAPHS_DIRECTORY } from "./graph.ts";

const [root, ...entries] = process.argv.slice(2);
if (root === undefined || entries.length === 0) {
  // biome-ignore lint/suspicious/noConsole: the command's own usage message
  console.error("usage: compile.ts <root> <entry>…");
  process.exit(2);
} else {
  writeGraphs(root, entries, join(root, GRAPHS_DIRECTORY));
}
