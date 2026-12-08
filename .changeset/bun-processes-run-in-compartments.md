---
"domicile": minor
"@domicile-desktop/sandbox": minor
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/builder": patch
"@domicile-desktop/test-security": patch
---

The Electron app host and the builder run each package's code in its own SES compartment, with JavaScript's built-ins frozen, from a module graph compiled when the distro is built. The security gate reads `ses` and `Compartment` as `eval`.
