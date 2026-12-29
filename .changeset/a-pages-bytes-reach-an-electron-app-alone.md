---
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

Bytes an Electron app's page sends over IPC are alone in their ArrayBuffer, as in Electron. An app that reads or saves `bytes.buffer` gets those bytes, rather than a larger buffer with other data in it.
