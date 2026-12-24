---
"@domicile-desktop/engine": patch
"domicile": patch
---

An Electron app's `executeJavaScript` no longer fails when the script gives `undefined`, as one that only sets something does.
