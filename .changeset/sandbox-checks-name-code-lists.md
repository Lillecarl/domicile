---
"domicile": patch
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/sandbox": patch
---

The runtime sandbox reports each use of code under the policy list the security gate files it under (`eval`, `loadsCode`, `native`, `exposesHost`, `patchesShared`), and a file's entry in one list grants only that list's uses. A `Worker` that runs code rather than a file counts as `eval`. Electron's swap of Node's `_resolveFilename` for an app's `module.registerHooks` now happens in its hand-off file, under `patchesShared`.
