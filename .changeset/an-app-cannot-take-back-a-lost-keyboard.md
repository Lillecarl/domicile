---
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/engine": patch
"domicile": patch
---

An Electron app's `win.focus()` or `webContents.focus()` asked before it heard
it lost the keyboard is refused, so Claude Desktop stops taking its window back
from a tab the user just picked in its group.
