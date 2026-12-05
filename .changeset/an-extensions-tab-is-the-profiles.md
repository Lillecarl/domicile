---
"@domicile-desktop/engine": patch
"domicile": patch
---

A tab an extension opens with `tabs.create` opens in its profile's own storage, not the focused app's partition, so its content scripts run there.
