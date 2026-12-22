---
"@domicile-desktop/compositor": patch
"domicile": patch
---

A paused `domicile subscribe` no longer stops the shell hearing of windows, focus and the lock. The desktop disconnects a subscriber that stops reading.
