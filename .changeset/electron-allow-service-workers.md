---
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

An Electron app's own schemes can have service workers (`allowServiceWorkers`), so VS Code's webviews load. The worker's script, its updates and what it loads come from the app.
