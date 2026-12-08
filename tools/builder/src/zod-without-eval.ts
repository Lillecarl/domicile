// Zod compiles its object parsers from strings unless told not to, and
// probes for that with `new Function` as the first schema is made, which the
// runtime sandbox refuses: no review reads the code a dependency runs from a
// string (docs/architecture/RUNTIME-SANDBOX.md). Each entry imports this
// first, before anything that makes a schema.

import { config } from "zod";

config({ jitless: true });
