---
"@domicile-desktop/sdk-component-library": patch
"@domicile-desktop/manganese-bar-module-sharing": patch
"@domicile-desktop/manganese-portal-dialogs": patch
"@domicile-desktop/manganese": patch
---

An app that asks for something while the desktop is locked shows its name and icon, and the apps or picture it offers, once you unlock. `PortalDialogs` holds a new question back until the unlock. `useAppNames` reads again on unlock, and its desktop now needs `session`.
