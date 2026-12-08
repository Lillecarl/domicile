---
"domicile": patch
---

A cast's `Buffers` pod names its memory type as a flags choice, as Mutter's and xdg-desktop-portal-wlr's do, so OBS Studio, which asks for every type it reads as one plain int, gets buffers. PipeWire matched the two plain ints only when equal, and OBS failed with "error alloc buffers: Invalid argument".
