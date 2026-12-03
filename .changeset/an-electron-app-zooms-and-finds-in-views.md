---
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/engine": patch
"domicile": patch
---

An Electron app's `webContents.setZoomLevel` and `setZoomFactor` zoom its page,
`WebContentsView.setBackgroundColor` colors its page's background, and a
frame's `origin` is the one the engine committed, `file://` for a file.
