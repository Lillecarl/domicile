---
"domicile": patch
---

An element passed between an Electron app's preload and its page through
`contextBridge` arrives as the same element, not as an empty object.
