---
"@domicile-desktop/engine": patch
"domicile": patch
---

A page's notifications close when the compositor that showed them goes, so it hears `close` and `registration.getNotifications()` no longer gives them.
