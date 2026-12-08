---
"@domicile-desktop/engine": patch
"domicile": patch
---

An Electron app hears when its page takes or loses the keyboard, so `BrowserWindow.isFocused()` holds, `focus` and `blur` fire, and Claude Desktop no longer takes its tab back after the user picks another.
