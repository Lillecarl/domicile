---
"@domicile-desktop/engine": patch
"domicile": patch
---

A shell that focuses a `<webview>` gives the keyboard back to the frame of the page that had it. The browser focused the main frame, so an editor in a frame lost its caret.
