---
"domicile": patch
---

A `zwlr_screencopy_frame_v1` offers its first shm format and, from version 3, its first dmabuf format, each once, as the protocol says. `wf-recorder` 0.6 copies on every `buffer` event, so a second one made its second copy a protocol error and it recorded nothing.
