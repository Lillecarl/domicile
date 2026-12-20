---
"domicile": patch
---

A window screenshot takes its size from the window's size in points and the density of its densest surface shown, up to 4 pixels a point. Waydroid draws an Android window as a one-pixel buffer stretched by the viewporter, with the app in a subsurface, so a screenshot sized by that buffer is a single pixel.
