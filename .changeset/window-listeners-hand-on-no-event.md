---
"@domicile-desktop/app-history": patch
"@domicile-desktop/engine": patch
"@domicile-desktop/manganese": patch
"@domicile-desktop/manganese-bar-module-brightness": patch
"@domicile-desktop/manganese-bar-module-google-messages": patch
"@domicile-desktop/manganese-bar-module-network": patch
"@domicile-desktop/manganese-launcher": patch
"@domicile-desktop/manganese-window-management": patch
"@domicile-desktop/sdk-react": patch
"@domicile-desktop/system-backlight": patch
"@domicile-desktop/system-network": patch
---

A window's own listeners pass on what their callbacks need rather than the event, the history app listens for keys on the document, and a timer is given a written arrow rather than a callback passed in, so the security gate can follow each.
