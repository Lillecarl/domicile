---
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/engine": patch
"domicile": patch
---

The Electron socket's window and navigation lines come from one schema in app-host-electron: its request types and event parsers, and the engine's reader and writer of the same lines, are generated from it rather than each side keeping its own copy. A request with a missing field is refused with the path of what is missing.
