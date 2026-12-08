---
"domicile": patch
"@domicile-desktop/distro": patch
"@domicile-desktop/engine": patch
"@domicile-desktop/compositor": patch
"@domicile-desktop/launch": patch
"@domicile-desktop/relay": patch
"@domicile-desktop/test-security": patch
"@domicile-desktop/test-ci-workflows": patch
"@domicile-desktop/npm-claim": patch
"@domicile-desktop/site": patch
---

The flake builds `.#domicile` with the scripts the distribution packages use (`distro/binaries.sh`, `distro/build-workspace.sh`, `distro/stage.sh`), and each package's Nix recipe lives beside it. `tools/security-gate/scripts/approve.sh` runs from a checkout without Nix.
