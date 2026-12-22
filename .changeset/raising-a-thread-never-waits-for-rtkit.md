---
"@domicile-desktop/compositor": patch
"domicile": patch
---

The desktop no longer waits for rtkit when the engine restarts, so a slow one doesn't hold up input and frames.
