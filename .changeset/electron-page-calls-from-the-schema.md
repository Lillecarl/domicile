---
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/engine": patch
"@domicile-desktop/sdk": patch
"domicile": patch
---

An Electron app's page calls, and the results and DevTools events that answer them, go both ways as lines the wire's schema names: the engine reads and writes them with the generated reader and writer, and electron-host's types and parsers for them are generated too. The C++ wire generator carries a JSON object open to any key as a `base::DictValue`.
