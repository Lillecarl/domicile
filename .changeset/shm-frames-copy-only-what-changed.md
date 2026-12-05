---
"@domicile-desktop/compositor": patch
---

A window drawn in shared memory, such as foot, is copied to the GPU only where
it changed, instead of whole on every frame.
