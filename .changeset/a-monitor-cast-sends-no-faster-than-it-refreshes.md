---
"@domicile-desktop/compositor": patch
"domicile": patch
---

The engine captures each monitor at most at its refresh, and a monitor or region cast sends at most its monitors' fastest refresh, or the consumer's maximum when that is lower, instead of always the consumer's maximum. A refresh change restarts the capture at the new rate and re-paces the cast.
