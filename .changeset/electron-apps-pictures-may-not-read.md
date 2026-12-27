---
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

An Electron app's `nativeImage` is empty for a picture that isn't a PNG or a JPEG, as Electron's is, instead of throwing. Antares, which passes the address of a file as a `data:` URL for its icon, opens.
