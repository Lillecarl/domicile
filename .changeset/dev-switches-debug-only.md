---
"@domicile-desktop/compositor": patch
---

A release build no longer reads the development switches that cast a window or monitor without the screen-sharing portal (`DOMICILE_CAST_*`) or probe what the engine draws (`DOMICILE_SPIKE_*`). They still work in a debug build.
