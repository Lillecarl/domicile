---
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

An Electron app's first start finds the scripts `module.registerHooks` handles faster: VSCodium's scan drops from 2.1 s to 0.35 s.
