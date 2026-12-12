---
"@domicile-desktop/test-security": patch
---

The security gate no longer holds `exports`, `main` or `module` entries that only point at plain files of the package's own, none named as a host hand-off.
