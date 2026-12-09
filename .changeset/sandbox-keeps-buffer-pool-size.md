---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

Electron apps that set `Buffer.poolSize`, such as VSCodium, open again under the sandbox.
