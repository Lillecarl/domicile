---
"@domicile-desktop/sdk": patch
"@domicile-desktop/engine": patch
"domicile": patch
---

`pressesAccelerator` and `acceleratedBy` match a letter, digit or punctuation
key by what the keyboard layout types, as Chromium does, so Dvorak's Ctrl+F is
the key marked F. A non-Latin layout's key still matches by its place on a US
keyboard.
