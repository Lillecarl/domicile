---
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

Two launches of an Electron app at the same moment leave one running, rather than two on the same data, and the one that stays hears of the other.
