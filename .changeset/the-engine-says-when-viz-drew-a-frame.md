---
"@domicile-desktop/engine": patch
"domicile": patch
---

The engine's `presented_timed` callback adds when viz started the draw that showed a window's frame and when its swap ended. `guard-latency` asserts the commit-to-draw time, which leaves out the nested host's own frame.
