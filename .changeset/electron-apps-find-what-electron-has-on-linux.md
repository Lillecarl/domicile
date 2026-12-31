---
"@domicile-desktop/app-host-electron": patch
---

Electron apps find the same APIs as on Electron's own Linux build. Some it has, such as `app.accessibilitySupportEnabled`, were missing or answered nothing, and the log said Electron lacked them. macOS and Windows calls it lacks, such as `app.hide()`, did nothing rather than not being there.
