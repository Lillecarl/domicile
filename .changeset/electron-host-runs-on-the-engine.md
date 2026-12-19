---
"domicile": minor
"@domicile-desktop/app-host-electron": minor
"@domicile-desktop/test-security": patch
---

Electron apps' main processes run on the engine's Node (`chrome` with `ELECTRON_RUN_AS_NODE=1`), as on Electron: Domicile no longer ships a Node of its own.
