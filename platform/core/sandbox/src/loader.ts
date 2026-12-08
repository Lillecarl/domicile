// The preload every Bun process of a Domicile install starts with: runs the
// process's entry sandboxed when the install has its graph. The distro's
// wrappers set it in `BUN_OPTIONS`, so the processes they start inherit it.

import { join } from "node:path";

import { GRAPHS_DIRECTORY } from "./graph";
import { runSandboxed } from "./run-graph";

/** The workspace this package ships in, the graphs' root. */
const ROOT = join(import.meta.dir, "../../../..");

runSandboxed(join(ROOT, GRAPHS_DIRECTORY), ROOT, process.argv[1]);
