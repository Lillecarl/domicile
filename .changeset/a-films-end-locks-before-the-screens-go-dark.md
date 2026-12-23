---
"@domicile-desktop/compositor": patch
"domicile": patch
---

When a film or call that held off both idle timeouts ends, the lock screen is drawn before the screens go dark. A shell's `idle` also follows an app lighting or darkening the screens.
