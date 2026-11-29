---
"@domicile-desktop/sdk": patch
"domicile": patch
---

Settings and History talk to `domicile-app-host` through types and parsers generated from its schema, which domicile-launch derives from its own types, rather than each app's own copy of what the host answers.
