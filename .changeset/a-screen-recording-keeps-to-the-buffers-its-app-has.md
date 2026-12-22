---
"@domicile-desktop/compositor": patch
"domicile": patch
---

A screen recorder that makes a new buffer for each frame no longer grows the compositor's memory, or is sent a frame in a buffer it destroyed. One that asks for frames and never copies them no longer keeps its recording open.
