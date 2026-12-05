---
"@domicile-desktop/launch": patch
"@domicile-desktop/compositor": patch
"@domicile-desktop/xdg": patch
"@domicile-desktop/control": patch
"@domicile-desktop/log": patch
"@domicile-desktop/app-host": patch
---

Every environment variable the desktop reads is now read by its name, so the security gate can see each one.
