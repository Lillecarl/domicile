---
"@domicile-desktop/engine": patch
"domicile": patch
---

Rambox opens instead of showing an empty window: an Electron preload can call `contextBridge.executeInMainWorld`.
