---
"@domicile-desktop/engine": patch
"domicile": patch
---

A VA-API encoder takes shared-memory frames where the GPU cannot allocate the mappable NV12 frames the encoder asks for, as on Haswell with stock Mesa crocus, and uploads NV12 from shared memory. A Cast to a TV from such a machine sends video.
