---
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/engine": patch
"domicile": patch
---

An Electron app's `render-process-gone` gives Electron's reason (`killed`, `oom`, `clean-exit` and the rest) and the exit code, not always `crashed` and 0, and `app` hears it too. The engine logs each page process that ends.
