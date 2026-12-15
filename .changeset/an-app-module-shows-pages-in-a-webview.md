---
"@domicile-desktop/engine": patch
"domicile": patch
---

An app module may show pages in a `<webview>`, as the shell does, in storage of its own, but never use `<app>` or `canvas.embedExternalSurface()`, which stay the shell's. A site in a `<webview>`, the shell's or an app's, can't nest a `<webview>`. Guards say so.
