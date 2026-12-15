---
"domicile": patch
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/sandbox": patch
---

Lockdown keeps `RegExp.escape`, so Claude Desktop 19's main process starts under the sandbox.
