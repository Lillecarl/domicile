---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

The runtime sandbox refuses what a package's policy doesn't grant: the use throws, and a variable not granted reads as unset. `DOMICILE_SANDBOX_REPORT_ONLY=1` only reports instead.
