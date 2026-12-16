---
"@domicile-desktop/launch": patch
"domicile": patch
---

`domicile` writes each relayed line, newline included, in one write, so a compositor line no longer lands inside an engine line on a shared terminal or log.
