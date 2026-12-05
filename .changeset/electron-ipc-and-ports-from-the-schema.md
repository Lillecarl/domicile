---
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/engine": patch
"@domicile-desktop/sdk": patch
"domicile": patch
---

An Electron app's IPC with its pages, its message ports and `executeJavaScript` go both ways as lines the wire's schema names: the engine reads and writes them with the generated reader and writer, and electron-host's types and parsers for them are generated too. The schema generators now write the schema `true`, any JSON value, as `unknown`.
