---
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

An Electron app's first start reads each of its scripts once, while the host connects to the engine and the desktop: VSCodium links its `node_modules` in three times, which was read three times before its window opened.
