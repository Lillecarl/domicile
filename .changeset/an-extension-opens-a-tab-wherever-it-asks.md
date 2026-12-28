---
"@domicile-desktop/engine": patch
"domicile": patch
---

`tabs.create` opens a tab when an extension passes `index`, `openerTabId`, `pinned` or `splitWithTabId`, which the shell decides, and a blank one when it passes no `url`. `tabs.update` ignores `pinned`, `openerTabId` and `autoDiscardable` the same way.
