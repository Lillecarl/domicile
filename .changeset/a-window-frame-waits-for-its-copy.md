---
"@domicile-desktop/engine": patch
"domicile": patch
---

A window drawn in shared memory reaches the screen only once the compositor's
copy of it is done, and its buffer goes back for the next copy only once the
screen was drawn from it, so it never shows parts of two frames at once.
