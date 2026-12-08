---
"domicile": minor
"@domicile-desktop/sandbox": minor
"@domicile-desktop/sdk": minor
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/builder": patch
"@domicile-desktop/test-security": patch
---

The runtime sandbox gives each file of Domicile's packages, and each dependency, its own compartment, and reports each use (environment variable, program, network, code from a string or native code) its policy doesn't grant. A policy's `dependencies` grants a dependency what it may use; the security gate reads it as a policy change.
