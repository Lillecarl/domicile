---
"@domicile-desktop/engine": patch
"domicile": patch
---

An Electron window with Node.js in its page no longer crashes as its code runs `eval()` or `new Function()` inside a `node:vm` context, and WebAssembly compiles there too.
