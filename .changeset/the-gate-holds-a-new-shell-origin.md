---
"@domicile-desktop/test-security": patch
---

The gate holds a new origin in a `package.json`'s `domicile.origins`, which a shell's page may load from, and reads a file renamed to `package.json` as a new one.
