---
"@domicile-desktop/test-security": patch
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/sdk": patch
"@domicile-desktop/builder": patch
---

A program started without an environment of its own counts as reading every variable (`env` `{}`), as the runtime sandbox will count it. The Electron runtime starts its desktop programs from one file, and the policies list each start that inherits the environment.
