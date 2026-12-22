---
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

On Node, Electron apps read clipboard images over 1 MiB, their WebSockets hand over binary messages as Buffers by default, and `net.fetch` takes a `URL`.
