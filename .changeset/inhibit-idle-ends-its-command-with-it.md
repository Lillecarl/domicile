---
"@domicile-desktop/launch": patch
"domicile": patch
---

`domicile inhibit-idle` ends its command with SIGTERM when it's killed, instead of leaving the command running.
