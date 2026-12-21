---
"@domicile-desktop/test-security": patch
---

The gate reads a Rust write to the process's environment, and a start's environment set by a name it can't pin or one that picks what the program runs.
