#!/usr/bin/env bun
// `compile.ts <root> <entry>…`: compiles the graph of the Bun processes that
// start at each entry, a path under <root>, into <root>/sandbox-graph.json.
// `distro/stage.sh` runs it on the workspace it ships.

import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { compileGraph } from "./compile-graph";
import { GRAPH_FILE } from "./graph";

const [root, ...entries] = process.argv.slice(2);
if (root === undefined || entries.length === 0) {
  // biome-ignore lint/suspicious/noConsole: the command's own usage message
  console.error("usage: compile.ts <root> <entry>…");
  process.exit(2);
} else {
  writeFileSync(
    join(root, GRAPH_FILE),
    JSON.stringify(compileGraph(root, entries)),
  );
}
