---
"@domicile-desktop/sandbox": patch
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

Sandboxed package code needs a `native` grant for `Bun.file` and `Bun.write` of a local file by name, which could reach the process's own files under `/proc`; `fs` checks those instead. The Electron host serves and logs files through `fs`.
