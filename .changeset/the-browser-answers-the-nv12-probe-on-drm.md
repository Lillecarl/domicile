---
"@domicile-desktop/engine": patch
"domicile": patch
---

On Ozone-DRM the browser answers whether a CPU-mappable NV12 buffer can be allocated, from GBM on the card's render node, and the GPU process skips its own probe. `--enable-native-gpu-memory-buffers` no longer hangs the GPU process at start-up.
