---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

The build writes the sandbox's runtime as JavaScript for Node, so each Electron host process skips Node's TypeScript stripper (about 11 MiB).
