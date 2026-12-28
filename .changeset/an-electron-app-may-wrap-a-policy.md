---
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

A page loads when its Electron app sets a response header written over several lines, and an app's download with a relative save path is saved in the app's working directory. Both used to wait forever.
