---
"@domicile-desktop/rust-checks": patch
"domicile": patch
---

The compositor's side of the engine's C ABI is generated from the engine's headers by bindgen instead of being written out by hand, and a check fails a change that would break the released engine's ABI.
