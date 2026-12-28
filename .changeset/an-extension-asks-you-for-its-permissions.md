---
"@domicile-desktop/engine": patch
"domicile": patch
---

`chrome.permissions.request` asks the user through the shell, as an `extension-permissions` prompt that names each permission, instead of failing with "Could not find an active window." Nothing but the shell's yes gives one, also for a permission Chrome gives without asking, and a locked desk gives none.
