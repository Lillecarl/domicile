---
"@domicile-desktop/sdk": patch
"@domicile-desktop/engine": patch
"domicile": patch
---

The engine writes its own lines to the compositor with a writer generated from the compositor's protocol, and a check fails a line read or written by hand where the generated code has it.
