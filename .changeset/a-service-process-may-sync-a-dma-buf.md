---
"@domicile-desktop/engine": patch
"domicile": patch
---

The service sandbox allows `DMA_BUF_IOCTL_SYNC`, so the Cast mirroring service survives encoding from CPU-writable NV12 GPU buffers instead of being killed by seccomp on its first frame.
