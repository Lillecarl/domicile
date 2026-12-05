---
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/engine": patch
"@domicile-desktop/sdk": patch
"domicile": patch
---

An Electron app's session calls (cookies, storage, caches, the user agent, DNS and shared dictionaries) go to the engine as lines the wire's schema names, read with the generated reader, and electron-host's type for them is generated. The C++ wire generator reads and writes a tagged union flattened into a line, as a session call's `method` is.
