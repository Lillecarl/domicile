---
"@domicile-desktop/compositor": patch
"domicile": patch
---

A screen share into shared memory no longer waits for the GPU or copies its frames on the compositor's main thread, so the desktop stays smooth while one of a large monitor runs.
