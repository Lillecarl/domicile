---
"@domicile-desktop/compositor": patch
---

On a desktop that composites on the CPU, an XRGB8888 window goes to the engine as opaque ARGB8888, so Qt apps and llvmpipe GL clients no longer show red and blue swapped.
