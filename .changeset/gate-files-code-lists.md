---
"@domicile-desktop/test-security": patch
---

The security gate files each code use under its own policy list: code loaded from a place it can't follow under `loadsCode`, host power handed on under `exposesHost`, native code and the raw process under `native`, writes to what every file shares under `patchesShared`, and prototype, constructor and stack-frame reads under `reflection`. Only code run from a string stays under `eval`.
