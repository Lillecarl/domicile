---
"@domicile-desktop/sandbox": patch
"domicile": patch
---

Sandboxed package code can't read or write the process's own files under `/proc` through `fs` (its variables, its memory) without a `native` grant.
