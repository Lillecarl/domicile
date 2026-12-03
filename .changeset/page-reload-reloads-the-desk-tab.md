---
"@domicile-desktop/engine": patch
"domicile": patch
---

`Page.reload` from `chrome.debugger` on a desk tab reloads the tab. Chrome's
reloads a guest's embedder, which for a desk tab is the shell.
