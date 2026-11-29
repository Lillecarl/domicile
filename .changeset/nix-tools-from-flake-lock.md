---
"@domicile-desktop/test-ci-workflows": patch
"@domicile-desktop/site": patch
---

Guards and docs-media take their `nixpkgs#` tools from flake.lock, not the host's flake registry.
