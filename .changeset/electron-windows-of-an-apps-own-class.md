---
"@domicile-desktop/sandbox": patch
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

An Electron app may build its windows as a class of its own on `BrowserWindow`, as Aonsoku does: the runtime sandbox refused the host's own setup of them.
