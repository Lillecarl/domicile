---
"@domicile-desktop/sandbox": patch
"domicile": patch
---

The sandbox lets go of the graph's copy of each module's program once the module is made: about 3 MiB less memory in an Electron app's main process.
