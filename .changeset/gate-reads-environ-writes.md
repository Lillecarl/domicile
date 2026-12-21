---
"@domicile-desktop/test-security": patch
---

The gate counts any use of libc's `environ` from Rust as a write to the environment too.
