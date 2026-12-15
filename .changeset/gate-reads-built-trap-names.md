---
"@domicile-desktop/test-security": patch
---

The gate reads a trap's name built from literal pieces (`"__pro" + "to__"`, a template, `.concat`, `.join`, `.slice` and other pure string steps) as if spelled.
