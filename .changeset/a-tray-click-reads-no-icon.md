---
"@domicile-desktop/app-host-electron": patch
---

A click on an Electron app's tray icon reaches the app at once: the tray converts the app's icon once per image, when the desktop reads it, instead of on every click and read.
