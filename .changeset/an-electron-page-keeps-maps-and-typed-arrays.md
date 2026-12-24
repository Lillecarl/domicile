---
"@domicile-desktop/engine": patch
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

What an Electron app's pages, preloads and main process send each other keeps its kind: a `Float32Array`, an `ArrayBuffer` or a `DataView` no longer arrives as a `Uint8Array`, and a `Map`, `Set` or `RegExp` crosses `contextBridge` instead of arriving as an empty object.
