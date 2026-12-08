// The preload every Bun process of a Domicile install starts with: runs the
// process's entry sandboxed when the install's graph holds it. The distro's
// wrappers set it in `BUN_OPTIONS`, so the processes they start inherit it.

import { join } from "node:path";

import { GRAPH_FILE } from "./graph";
import { runSandboxed } from "./run-graph";

/** The workspace this package ships in, the graph's root. */
const ROOT = join(import.meta.dir, "../../../..");

runSandboxed(join(ROOT, GRAPH_FILE), ROOT, process.argv[1]);
