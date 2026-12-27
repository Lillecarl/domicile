---
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/engine": patch
"domicile": patch
---

What an Electron app's page sends on a message port is only ever data: a page can no longer name another port in it, such as its preload's own.
