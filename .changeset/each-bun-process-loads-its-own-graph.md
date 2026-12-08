---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

Each sandboxed Bun process loads only its own entry's module graph (`sandbox-graphs/<entry>.json`), so an Electron app's processes no longer hold the builder's modules: about 50 MiB less for VSCodium's four processes.
