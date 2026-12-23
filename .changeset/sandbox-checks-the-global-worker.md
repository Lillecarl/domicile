---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

The runtime sandbox checks the global `Worker` (Bun's) as `programs`, `env` and `eval`, as it already checks `node:worker_threads`' `Worker`: a worker runs outside the sandbox with every variable in its `process.env`, so a package needs those grants to start one.
