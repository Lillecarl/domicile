---
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

An Electron app's `DownloadItem.getFilename()` gives the download's own name, as Electron's does, not its save path's, so Claude's downloads keep their names.
