---
"domicile": patch
---

The Nix package's engine wrapper puts libva and libpci on the library path. Chromium `dlopen`s libva for VA-API video decode and encode, and ANGLE `dlopen`s libpci for the GPU's PCI ids, which VA-API needs to pick the render node. Without them every decode and cast encode on NixOS runs in software. Some drivers, such as crocus on Haswell, still need the encoder to take frames from shared memory.
