---
"@domicile-desktop/engine": patch
"domicile": patch
---

A USB camera's MJPEG decodes in the GPU process with VA-API on desktop Linux, through ChromeOS's MjpegDecodeAccelerator path, instead of with libyuv in the video capture service. `--disable-features=AcceleratedMjpegDecodeLinux` turns it off.
