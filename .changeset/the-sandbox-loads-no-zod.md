---
"@domicile-desktop/sandbox": patch
"domicile": patch
---

The sandbox's loader checks a process's graph without zod, about 4 MiB less memory in every sandboxed Bun process.
