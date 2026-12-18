---
"@domicile-desktop/engine": patch
"domicile": patch
---

An Electron app's native modules load and run on the engine's program run as Node: it exports Node's API, as Electron's does, and Node's calls into a module pass the official build's cfi-icall.
