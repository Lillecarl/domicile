---
"@domicile-desktop/engine": patch
"@domicile-desktop/compositor": patch
---

A window whose client declares it opaque (`wl_surface.set_opaque_region`), as
terminals do, is drawn opaque though its buffer has alpha, so the page under it
is not drawn again each time it changes.
