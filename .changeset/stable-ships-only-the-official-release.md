---
"@domicile-desktop/test-security": patch
---

The security gate holds `distro/nix/engine.nix` and `platform/core/engine/engine-pin.nix`, which pick and unpack the engine `stable` ships. `stable` and the packages also check that `engine-official.nix` is exactly the pin of engine-release.yml's release for the tree's own series, so an unsigned change to the pin can no longer ship another tarball.
