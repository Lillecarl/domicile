---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

The runtime sandbox removes a `process` listener another package added, as plain Bun does, and `process.listeners()` lists listeners as they were added.
