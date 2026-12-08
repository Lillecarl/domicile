---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

A sandboxed package can send a child process, a worker or a port its own objects and what it received, and `structuredClone` them, again: they reached the clone as wrappers, which it refused (VSCodium's main failed to start).
