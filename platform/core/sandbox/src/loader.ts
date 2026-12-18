// The preload every Bun or Node process of a Domicile install starts with:
// runs the process's entry sandboxed when the install has its graph. The
// distro's wrappers set it in `BUN_OPTIONS` (Bun) or pass it as
// `--import=<this file>` (Node, whose children take on `process.execArgv`),
// so the processes they start inherit it.

import { join } from "node:path";

import { GRAPHS_DIRECTORY } from "./graph.ts";
import { runSandboxed } from "./run-graph.ts";

/** The workspace this package ships in, the graphs' root. */
const ROOT = join(import.meta.dirname, "../../../..");

runSandboxed(join(ROOT, GRAPHS_DIRECTORY), ROOT, process.argv[1]);
