---
"@domicile-desktop/engine": patch
"domicile": patch
---

A monitor unplugged on a tty leaves the display list before new or changed monitors are added, so the compositor never advertises an output with no name.
