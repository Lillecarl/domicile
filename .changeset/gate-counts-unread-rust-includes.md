---
"@domicile-desktop/test-security": patch
---

The security gate counts Rust compiled from a file it does not read as Rust (`include!("x.png")`, `#[path = "x.txt"]`, or an attribute a macro builds) as code a policy must list.
