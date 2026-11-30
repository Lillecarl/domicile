---
"@domicile-desktop/manganese-window-management": patch
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/sdk": patch
"domicile": patch
---

A browser window gives the keyboard back to the page or Electron view that had
it, and a view's `webContents.focus()` asks for the keyboard in that view.
