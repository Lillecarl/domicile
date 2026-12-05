---
"@domicile-desktop/engine": patch
"domicile": patch
---

A frame sink not yet under a display no longer logs a begin frame stall at startup. A starved frame sink says when it recovers, and viz says when its begin frame timer ran a second or more late.
