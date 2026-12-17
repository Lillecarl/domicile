---
"@domicile-desktop/sdk": minor
"@domicile-desktop/engine": patch
"domicile": minor
---

A shell can draw a touchpad: `domicile.pointer.lend()` borrows the user's pointer, and the `LentPointer` it resolves with moves it, presses and releases its buttons, and scrolls, as one more pointing device. Giving it back, or the page going away, lets go of every button it held. Refused while the desktop is locked. See `docs/architecture/SCREEN-POINTER.md`.
