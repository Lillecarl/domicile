---
"domicile": patch
---

Screen recording takes the cast's frames as dmabufs and codes each one as it comes (`gf-group-size=1`), so a GPU records a 5K monitor at full frame rate. Before, it copied each frame into system memory and the AV1 encoder held 32 frames at a time, about 3 frames a second at 5K. A frame that still comes in system memory becomes NV12 on the CPU before the GPU uploads it.
