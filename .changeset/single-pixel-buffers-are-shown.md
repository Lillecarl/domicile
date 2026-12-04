---
"domicile": patch
---

A window drawn with `wp_single_pixel_buffer_v1` shows its color, stretched by
its viewport. The compositor skipped these buffers, so the window kept its
last frame, or never appeared if it mapped with one. The compositor's commit
trace names the attached buffer's kind (`attached`) apart from its size.
