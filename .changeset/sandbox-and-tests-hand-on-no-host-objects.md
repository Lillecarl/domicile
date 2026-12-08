---
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/engine": patch
"@domicile-desktop/sandbox": patch
"@domicile-desktop/test-support": patch
---

The sandbox finds a program on the startup PATH itself, skipping relative folders, from the file's own mode and `fs.constants` as they were at start, and the console spy for tests needs no handle on `console`, so neither hands a host object on. The Electron host's hand-offs of host power to the app (the `node:module` copy with `registerHooks`, `original-fs`, `process`'s members and its uncaught-error listeners) each live in `host-hand-offs.ts` and do nothing else, the sandbox reads the host's globals in `host-globals.ts` alone, the procedural cosmetic filters read the page's window as `window`, and test support adds `onElement` for a patched element method that hands on no `this`.
