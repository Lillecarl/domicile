---
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

An Electron window whose preload can't be read opens without it, and `preload-error` and the page's console say why, as in Electron. `app.getPath` answers `assets`, `cache`, `userCache` and `userDesktop`.
