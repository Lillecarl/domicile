---
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

An Electron app's `findInPage` goes on to the next match with `findNext: false`, and starts a new search with `findNext: true` or without it, as Electron does.
