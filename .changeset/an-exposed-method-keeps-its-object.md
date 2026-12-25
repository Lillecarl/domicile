---
"domicile": patch
---

A method an Electron app's preload exposes with `contextBridge` runs with the
object it is on as `this`, as in Electron, so the page's call no longer throws.
