---
"@domicile-desktop/engine": patch
"domicile": patch
---

The engine tells the compositor a buffer is free only once viz's GPU is done reading it, so a copy into it no longer tears the frame viz is drawing.
