---
"@domicile-desktop/compositor": patch
"@domicile-desktop/portal-inhibit": patch
"domicile": patch
---

The screens blank and lock again after a script that asks `org.freedesktop.ScreenSaver` to keep them on exits at once, and after xdg-desktop-portal restarts while an app keeps them on.
