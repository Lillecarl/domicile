---
"@domicile-desktop/test-security": patch
---

The security gate counts an import or `require` of a file named like Rust, C++ or GN as `loadsCode`: Bun runs it as a script, which the gate never read.
