---
"@domicile-desktop/test-security": patch
---

The security gate counts a Rust module or `include!` that builds a test, example or fixture file (whose uses it does not count) into shipped code, such as `mod tests;` without `#[cfg(test)]`.
