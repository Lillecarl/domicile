---
"domicile": patch
"@domicile-desktop/sdk": minor
"@domicile-desktop/sandbox": patch
"@domicile-desktop/test-security": patch
---

A package policy can hold the code lists `exposesHost`, `loadsCode`, `native`, `patchesShared` and `reflection`, beside `eval`. The security gate reads them, and the runtime sandbox grants each what it grants `eval`, until a later change files uses under them.
