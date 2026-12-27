---
"@domicile-desktop/launch": patch
"domicile": patch
---

The control socket is only ever there with its final permissions, also when a desktop has no runtime directory and it's in the shared temp directory.
