---
"@domicile-desktop/manganese-launcher": patch
---

The launcher takes an optional `settle`, which waits for the highlight to rest
before the preview loads, so its tests end the wait instead of racing a timer.
