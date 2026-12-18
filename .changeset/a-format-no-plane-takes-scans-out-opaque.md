---
"@domicile-desktop/engine": patch
"domicile": patch
---

The desk shows on Intel Haswell graphics, such as a Surface Pro 3, instead of a black screen. Their display planes take no tiled ARGB8888, so the engine now scans such a buffer out as XRGB8888, as it already did for 10-bit formats on Gen 9.5.
