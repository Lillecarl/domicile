---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

The runtime sandbox counts every `Worker` as `eval`, its own package's files too: a worker runs outside the sandbox.
