---
"@domicile-desktop/engine": patch
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

Bytes an Electron app sends over IPC, or a page sends it, arrive as bytes, so VSCodium's window gets past its splash.
