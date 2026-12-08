---
"@domicile-desktop/sdk-vite": patch
---

`shellBuild` writes the module in ASCII, its bundled CSS included, so the engine holds a shell's source as one-byte text: half the memory (manganese: 12.6 → 7.1 MiB).
