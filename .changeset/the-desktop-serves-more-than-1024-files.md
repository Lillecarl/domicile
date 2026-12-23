---
"@domicile-desktop/compositor": patch
"@domicile-desktop/host": patch
"domicile": patch
---

The compositor raises its limit on open files, so many windows, or one app that leaks buffers, no longer end the desktop at the next client to connect. Programs it starts keep the limit it was started with.
