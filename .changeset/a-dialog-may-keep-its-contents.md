---
"@domicile-desktop/manganese-logins": patch
"@domicile-desktop/sdk-component-library": minor
"domicile": patch
---

Bitwarden's menu still opens after it fills in an app's login: the page it filled stays, hidden, until it is done. `ModalDialog` takes `keepMounted`, which keeps its contents mounted while it is closed.
