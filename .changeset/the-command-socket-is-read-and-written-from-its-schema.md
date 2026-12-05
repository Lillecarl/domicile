---
"@domicile-desktop/sdk": patch
"@domicile-desktop/engine": patch
"domicile": patch
---

The engine reads `domicile`'s commands and writes its replies with code generated from the command socket's schema, which domicile-launch derives from its own types. A refusal for a malformed command names the field that is wrong.
