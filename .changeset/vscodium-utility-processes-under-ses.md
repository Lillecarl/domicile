---
"domicile": patch
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/sandbox": patch
---

VS Code's extension host and shared process start under Domicile's Electron: a utility process gets Electron's `net`, and SES lets a function's own `apply` and `call` be set.
