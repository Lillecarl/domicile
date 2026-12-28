---
"@domicile-desktop/engine": patch
"domicile": patch
---

An Electron app's page can no longer stop an engine built with checks by loading from a server whose cookies, certificate names, download headers or status text aren't UTF-8. Neither can the app with a mouse wheel in `webContents.sendInputEvent`, `session.clearStorageData` for a URL without an origin, or `session.clearData` for more than ten.
