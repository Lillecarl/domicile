---
"@domicile-desktop/engine": patch
"domicile": patch
---

An Electron window whose preload is an ES module, such as Muffon's, gets `electron`'s names from `import { contextBridge } from "electron"`.
