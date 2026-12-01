---
"@domicile-desktop/engine": patch
---

The engine tests each modeset before committing it, which gives its scanout
buffers the display plane's preferred tiled modifier instead of linear ones:
compositing into them takes a fraction of the GPU time.
