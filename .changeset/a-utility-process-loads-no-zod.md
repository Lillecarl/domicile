---
"@domicile-desktop/app-host-electron": patch
---

An Electron app's utility processes (VSCodium's extension host among them) take about 11 MiB less memory each: they check their environment by hand instead of loading zod, which the runtime sandbox makes costly.
