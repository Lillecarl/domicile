---
"@domicile-desktop/engine": patch
"domicile": patch
---

A tab an extension opens with `tabs.create` is the active tab when the call answers, unless it passes `active: false`, so an extension that then asks for the window's focus, as AdGuard does, brings the new tab forward and not the old one.
