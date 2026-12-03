---
"@domicile-desktop/engine": patch
"domicile": patch
---

`chrome.debugger` stays attached to a desk tab as the tab navigates. Chrome
checks the attach again for the new page before it is the tab's primary one,
and that check walked up into the shell and detached the debugger.
