---
"@domicile-desktop/engine": patch
"domicile": patch
---

Edits go to a named frame rather than the focused one, so they land while a menu the shell draws has focus: an Electron app's `replaceMisspelling`, `replace` and Edit commands go to its page's last focused frame, and a `<webview>` context menu's edits to the frame it was over. A spelling suggestion chosen from an app's own context menu replaces the word, and its menu bar's Edit commands edit the page.
