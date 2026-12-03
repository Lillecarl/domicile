---
"@domicile-desktop/app-host-electron": patch
---

An Electron app's main process sees `process.versions.chrome`, the engine's full Chrome version, as Electron's does. Claude desktop 18.19841.1 reads it as it starts and crashed without it.
