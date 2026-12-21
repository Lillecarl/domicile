---
"@domicile-desktop/engine": patch
"domicile": patch
---

With `--video-capture-use-gpu-memory-buffer`, a camera's MJPEG decodes on the GPU straight into the frame's NV12 GPU buffer, instead of with libyuv into its mapping.
