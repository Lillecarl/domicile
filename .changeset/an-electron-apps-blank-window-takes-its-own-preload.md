---
"domicile": patch
"@domicile-desktop/app-host-electron": patch
---

In an Electron app, an `about:blank` window its page opens takes a preload and
Node.js only from `setWindowOpenHandler`'s options, as in Electron.
