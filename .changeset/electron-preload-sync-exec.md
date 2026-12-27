---
"@domicile-desktop/engine": patch
"domicile": patch
---

An Electron preload's `webFrame.executeJavaScript` runs its script at once, as Electron does, so what the preload awaits runs before the page's own scripts. Vesktop needs that to load Vencord.
