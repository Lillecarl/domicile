---
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/engine": patch
"domicile": patch
---

What an Electron app's page sends as it leaves comes from that page. `senderFrame` named the page that replaced it, so an app that checks who sent a message trusted the wrong site.
