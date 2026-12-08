---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

The runtime sandbox refuses what a package's policy doesn't grant when `DOMICILE_SANDBOX_REFUSE=1`: the use throws, and a variable not granted reads as unset. Report mode stays the default for now.
