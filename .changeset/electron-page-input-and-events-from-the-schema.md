---
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/engine": patch
"@domicile-desktop/sdk": patch
"domicile": patch
---

An Electron app's page input, sound, menu-shortcut and user-agent requests, and what the engine says of its page (console messages, preload errors, cursors, held keys and mouse events, input events and the rest), go both ways as lines the wire's schema names. The engine reads and writes them with the generated reader and writer, and electron-host's types and parsers for them are generated too. The C++ wire generator gives each struct a member-by-member `==`.
