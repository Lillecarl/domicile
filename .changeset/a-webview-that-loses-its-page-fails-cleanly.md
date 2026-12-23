---
"@domicile-desktop/engine": patch
"domicile": patch
---

A `<webview>` that is moved, removed or given a new page while a menu, setting or question about its old page is open throws or rejects with `InvalidStateError` instead of ending the desktop or never answering, and keeps its page through `moveBefore()`.
