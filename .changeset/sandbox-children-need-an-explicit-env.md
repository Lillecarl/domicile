---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

The runtime sandbox counts a program started with no `env` of its own, and every `Bun.$` command, as reading every variable (`env {}`): pass the child an explicit `env`.
