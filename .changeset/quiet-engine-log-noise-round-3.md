---
"@domicile-desktop/engine": patch
"domicile": patch
---

The engine no longer logs errors for an rtkit request on a thread that already ended, or a page's WebRTC TCP socket dropped by the network after a resume, and logs hiding the pointer once per change.
