---
"@domicile-desktop/manganese-window-management": patch
"@domicile-desktop/sdk": patch
---

An Electron view's `webContents.focus()` no longer raises its window, so Claude
Desktop stops taking the window back from a tab the user just picked.
