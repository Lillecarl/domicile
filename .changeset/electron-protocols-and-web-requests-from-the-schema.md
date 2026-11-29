---
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/engine": patch
"domicile": patch
---

An Electron app's protocol handlers and `session.webRequest` listeners go both ways as lines the wire's schema names: the engine reads and writes them with the generated reader and writer, and electron-host's types and parsers for them are generated too. A protocol answer the schema refuses still fails the page's request it names.
