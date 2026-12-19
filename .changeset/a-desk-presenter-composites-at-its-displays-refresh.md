---
"@domicile-desktop/engine": patch
"domicile": patch
---

A desk presenter's compositor takes its display's refresh as its vsync interval. A display without presentation feedback, such as a cast's virtual monitor, draws at its own refresh instead of viz's 60 Hz default.
