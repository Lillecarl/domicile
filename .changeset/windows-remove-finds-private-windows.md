---
"@domicile-desktop/engine": patch
"domicile": patch
---

`chrome.windows.remove` closes a private window of an extension allowed there, and takes `WINDOW_ID_CURRENT`. `chrome.action.openPopup` with no window goes by the private page the user is in.
